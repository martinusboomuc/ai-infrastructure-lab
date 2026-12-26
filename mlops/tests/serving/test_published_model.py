"""Loading a production model from Blob (ADR-0030): published from a real MLflow registry in
SQLite, then read back with MLflow out of reach.
"""

from __future__ import annotations

import mlflow
import numpy as np
import pandas as pd
import pytest
from azure.core.exceptions import ResourceNotFoundError
from mlflow import MlflowClient

import bankml.serving.app as app_module
from bankml.registry.publish import publish_production
from bankml.registry.pyfunc_model import ProbabilityModel
from bankml.serving import published_model
from tests.fixtures.blob import FakeContainer

NAME = "credit-champion"
CATEGORIES = {"CODE_GENDER": ["F", "M"]}


class _Model:
    def predict_proba(self, X):
        return np.tile([0.8, 0.2], (len(X), 1))


@pytest.fixture
def container(tmp_path, monkeypatch):
    """A container holding credit v1. After it, MLflow points to a server that does not exist."""
    # Publishing needs a registry, which the API's own packages cannot hold (ADR-0031).
    # `test_real_models.py` loads a model with those packages alone.
    pytest.importorskip("sqlalchemy")
    uri = f"sqlite:///{tmp_path / 'mlflow.db'}"
    monkeypatch.setenv("MLFLOW_TRACKING_URI", uri)
    mlflow.set_tracking_uri(uri)
    mlflow.create_experiment("serving-test", artifact_location=(tmp_path / "a").as_uri())
    mlflow.set_experiment("serving-test")
    with mlflow.start_run() as run:
        mlflow.log_param("model_type", "scorecard")
        mlflow.log_metric("test_alert_threshold", 0.31)
        mlflow.log_dict(CATEGORIES, "categorical_levels.json")
        mlflow.pyfunc.log_model(python_model=ProbabilityModel(_Model()), name="model")
    version = mlflow.register_model(f"runs:/{run.info.run_id}/model", NAME).version
    MlflowClient().set_registered_model_alias(NAME, "production", version)
    container = FakeContainer()
    publish_production(MlflowClient(), container, "credit")

    monkeypatch.setenv("MLFLOW_TRACKING_URI", "http://127.0.0.1:9")
    mlflow.set_tracking_uri("http://127.0.0.1:9")
    monkeypatch.setattr(published_model, "container_client", lambda name: container)
    yield container
    mlflow.set_tracking_uri(None)


def test_loads_what_was_published_without_mlflow(container):
    loaded = app_module.load_production_model("credit")

    assert loaded.model_version == "1"
    assert loaded.model_type == "scorecard"
    assert loaded.threshold == 0.31
    assert loaded.categories == CATEGORIES
    assert loaded.model.predict_proba(pd.DataFrame({"a": [1]}))[0, 1] == 0.2


def test_a_changed_file_is_never_loaded(container, monkeypatch):
    name = next(n for n in container.blobs if n.endswith("python_model.pkl"))
    container.blobs[name] += b"x"
    monkeypatch.setattr(
        published_model.mlflow.pyfunc, "load_model", lambda *a, **k: pytest.fail("loaded")
    )

    with pytest.raises(RuntimeError, match="python_model.pkl does not match"):
        app_module.load_production_model("credit")


def test_a_domain_never_published_does_not_stop_the_api(container):
    with pytest.raises(ResourceNotFoundError):
        app_module.load_production_model("fraud")

    app_module.load_models()

    assert set(app_module.models) == {"credit"}


def test_no_storage_configured_says_what_to_set(monkeypatch):
    monkeypatch.delenv("AZURE_STORAGE_CONNECTION_STRING", raising=False)

    with pytest.raises(RuntimeError, match="AZURE_STORAGE_ACCOUNT_URL"):
        published_model.load_published_model("credit")
