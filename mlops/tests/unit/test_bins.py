"""The logged bins have to say what the model does, so they are checked against its own scores."""

from __future__ import annotations

import json

import mlflow
import numpy as np
import pandas as pd
import pytest
from mlflow import MlflowClient

from bankml.evaluation.bins import FEATURE_BINS_FILE, scorecard_bins
from bankml.registry.log_feature_bins import log_feature_bins
from bankml.registry.pyfunc_model import ProbabilityModel
from bankml.training.scorecard import fit_scorecard


@pytest.fixture(scope="module")
def fitted():
    rng = np.random.default_rng(0)
    n = 3000
    score, amount = rng.normal(size=n), rng.gamma(2, 100, size=n)
    kind = rng.choice(["owner", "tenant", "parents"], size=n, p=[0.6, 0.3, 0.1])
    risk = -1.2 * score + 0.004 * amount + (kind == "tenant") + rng.normal(size=n)
    # Missing for the riskier ones, so that a missing value has a WoE of its own to get wrong.
    score = np.where((risk > 1.5) & (rng.random(n) < 0.5), np.nan, score)
    X = pd.DataFrame({"score": score, "amount": amount, "kind": kind})
    y = pd.Series((risk > 1.5).astype(int))
    return fit_scorecard(X, y, categorical_variables=["kind"]), X, y


def _bin_of(bins: list[dict], value) -> dict:
    for found in bins:
        if found.get("missing"):
            if pd.isna(value):
                return found
        elif "values" in found:
            if value in found["values"]:
                return found
        elif not pd.isna(value):
            above = found["from"] is None or value >= found["from"]
            if above and (found["to"] is None or value < found["to"]):
                return found
    raise AssertionError(f"no bin holds {value!r}")


def test_the_effects_add_up_to_the_models_own_score(fitted):
    model, X, _ = fitted
    features = scorecard_bins(model)["features"]
    linear = model.logistic_regression
    average = linear.intercept_[0] + linear.coef_[0] @ model.reference_woe.iloc[0].to_numpy()

    sample = X.head(300)
    assert sample["score"].isna().any()
    rebuilt = [
        average + sum(_bin_of(features[name]["bins"], row[name])["effect"] for name in features)
        for _, row in sample.iterrows()
    ]
    probability = model.predict_proba(sample)[:, 1]
    assert np.allclose(rebuilt, np.log(probability / (1 - probability)))


def test_the_bins_hold_every_training_row_once(fitted):
    model, _, y = fitted
    for feature in scorecard_bins(model)["features"].values():
        shares = [b["share"] for b in feature["bins"]]
        assert sum(shares) == pytest.approx(1)
        rates = [b["positive_rate"] for b in feature["bins"]]
        assert np.dot(shares, rates) == pytest.approx(y.mean())


def test_only_a_feature_with_missing_values_has_a_bin_for_them(fitted):
    features = scorecard_bins(fitted[0])["features"]
    assert [name for name, f in features.items() if any(b.get("missing") for b in f["bins"])] == [
        "score"
    ]


@pytest.fixture
def registry(tmp_path, monkeypatch):
    uri = f"sqlite:///{tmp_path / 'mlflow.db'}"
    monkeypatch.setenv("MLFLOW_TRACKING_URI", uri)
    mlflow.set_tracking_uri(uri)
    mlflow.create_experiment("training", artifact_location=(tmp_path / "a").as_uri())
    mlflow.set_experiment("training")
    yield MlflowClient()
    mlflow.set_tracking_uri(None)


def _register(client: MlflowClient, model, model_type: str) -> str:
    with mlflow.start_run() as run:
        info = mlflow.pyfunc.log_model(python_model=ProbabilityModel(model), name="model")
    client.create_registered_model("credit-champion")
    version = client.create_model_version(
        "credit-champion", info.model_uri, run.info.run_id, tags={"model_type": model_type}
    )
    client.set_registered_model_alias("credit-champion", "production", version.version)
    return run.info.run_id


def test_the_production_run_gets_the_file_once(registry, fitted):
    run_id = _register(registry, fitted[0], "scorecard")

    assert "wrote" in log_feature_bins("credit")
    logged = json.loads(mlflow.artifacts.load_text(f"runs:/{run_id}/{FEATURE_BINS_FILE}"))
    assert logged == scorecard_bins(fitted[0])
    assert "nothing written" in log_feature_bins("credit")


def test_a_model_without_bins_is_left_alone(registry, fitted):
    run_id = _register(registry, fitted[0], "lightgbm")
    assert "not a scorecard" in log_feature_bins("credit")
    assert FEATURE_BINS_FILE not in [f.path for f in registry.list_artifacts(run_id)]
