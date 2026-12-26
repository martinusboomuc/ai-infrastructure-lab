"""A real scorecard and a real LightGBM model, saved as training saves them, published as promotion
publishes them, and asked through the API.

CI runs this twice (ADR-0031): with everything installed, as where models are trained, and then with
only the packages of the API's image. `BANKML_TEST_MODELS` names a folder that keeps the models
between the two, so the second run opens what the first one saved. A model can need a package only
because it was there when the model was saved.
"""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

import mlflow.pyfunc
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

import bankml.serving.app as app_module
from bankml.features.credit import prepare as credit_prepare
from bankml.features.fraud import prepare as fraud_prepare
from bankml.registry.publish import pointer_name, registered_model_name, version_prefix
from bankml.registry.pyfunc_model import ProbabilityModel
from bankml.serving import published_model
from bankml.training.gbm import fit_lightgbm
from bankml.training.scorecard import fit_scorecard
from tests.fixtures.blob import FakeContainer
from tests.serving.test_app import _fraud_payload, _valid_applicant

KEY = "r" * 40
AUTH = {"Authorization": f"Bearer {KEY}"}
CATEGORIES = {
    "credit": {
        "NAME_EDUCATION_TYPE": ["Higher education", "Secondary"],
        "NAME_FAMILY_STATUS": ["Married", "Single"],
        "NAME_HOUSING_TYPE": ["House / apartment", "Rented"],
    },
    "fraud": {"category": ["grocery_pos", "misc_net"]},
}


def _request_rows() -> dict[str, pd.DataFrame]:
    """The columns each model gets, from the API's own feature code for one valid request."""
    applicant = app_module.CreditPredictionRequest(applicant_id=1, applicant=_valid_applicant())
    dates = pd.Series({1: pd.Timestamp("2018-01-01")})
    dates.index.name = "SK_ID_CURR"
    credit = app_module.assemble_features(app_module._build_raw_tables(applicant), dates)
    payment = app_module.FraudPredictionRequest(**_fraud_payload())
    fraud = app_module.fraud_pipeline.assemble_features(app_module._build_fraud_frame(payment))
    return {
        "credit": credit[credit_prepare.feature_columns(credit)],
        "fraud": fraud[fraud_prepare.feature_columns(fraud)].tail(1),
    }


def _training_data(row: pd.DataFrame, categories: dict[str, list]):
    """400 invented cases with the columns and types of `row`. The first number decides."""
    rng = np.random.default_rng(0)
    X = pd.DataFrame(index=range(400))
    for column in row.columns:
        if column in categories:
            X[column] = pd.Categorical(
                rng.choice(categories[column], 400), categories=categories[column]
            )
        else:
            middle = pd.to_numeric(row[column], errors="coerce").fillna(0.0).iloc[0]
            X[column] = middle + rng.normal(size=400) * (abs(middle) + 1)
    first = X[next(c for c in row.columns if c not in categories)]
    return X, (first > first.median()).astype(int)


def _save(folder: Path, domain: str, row: pd.DataFrame) -> None:
    X, y = _training_data(row, CATEGORIES[domain])
    if domain == "credit":
        model = fit_scorecard(X, y, categorical_variables=list(CATEGORIES[domain]))
    else:
        model = fit_lightgbm(X, y)
    mlflow.pyfunc.save_model(folder, python_model=ProbabilityModel(model))


def _publish(container: FakeContainer, folder: Path, domain: str) -> None:
    """What `bankml.registry.publish` writes, without the registry it reads from."""
    prefix = version_prefix(domain, "1")
    files = {p.relative_to(folder).as_posix(): p for p in folder.rglob("*") if p.is_file()}
    for relative, path in files.items():
        container.upload_blob(f"{prefix}/model/{relative}", path.read_bytes(), overwrite=True)
    serving = {
        "model_name": registered_model_name(domain),
        "model_version": "1",
        "model_type": {"credit": "scorecard", "fraud": "lightgbm"}[domain],
        "threshold": 0.5,
        "categories": CATEGORIES[domain],
        "files": {r: hashlib.sha256(p.read_bytes()).hexdigest() for r, p in files.items()},
    }
    pointer = json.dumps({"version": "1"}).encode()
    container.upload_blob(f"{prefix}/serving.json", json.dumps(serving).encode(), overwrite=True)
    container.upload_blob(pointer_name(domain), pointer, overwrite=True)


@pytest.fixture
def client(monkeypatch, tmp_path):
    models = Path(os.environ.get("BANKML_TEST_MODELS", tmp_path / "models"))
    container = FakeContainer()
    for domain, row in _request_rows().items():
        if not (models / domain).exists():
            _save(models / domain, domain, row)
        _publish(container, models / domain, domain)

    monkeypatch.setattr(published_model, "container_client", lambda name: container)
    monkeypatch.setenv("BANKML_PREDICTION_LOG_DIR", str(tmp_path / "log"))
    monkeypatch.setenv("BANKML_API_KEYS", f"replay:{KEY}")
    with TestClient(app_module.app) as test_client:
        yield test_client


def test_both_kinds_of_model_load_score_and_explain(client):
    assert client.get("/health").json()["models"] == {"credit": "1", "fraud": "1"}

    credit = {"applicant_id": 1, "applicant": _valid_applicant()}
    for domain, body in (("credit", credit), ("fraud", _fraud_payload())):
        response = client.post(f"/predict/{domain}", json=body, headers=AUTH)

        assert response.status_code == 200, response.text
        answer = response.json()
        assert 0 <= answer["score"] <= 1
        assert len(answer["reason_codes"]) == 5
        assert any(reason["shap_value"] for reason in answer["reason_codes"])
