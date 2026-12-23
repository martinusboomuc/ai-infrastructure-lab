"""Publishing production models to Blob (ADR-0030), from a real MLflow registry in SQLite."""

from __future__ import annotations

import hashlib
import json

import mlflow
import pytest
from mlflow import MlflowClient

from bankml.registry import promote, publish
from bankml.registry.promote import PRODUCTION, set_production

NAME = "credit-champion"


class FakeContainer:
    """A Blob container in a dict, which can fail on a chosen blob."""

    def __init__(self, fail_on: str | None = None):
        self.blobs: dict[str, bytes] = {}
        self.order: list[str] = []
        self.fail_on = fail_on

    def upload_blob(self, name, data, overwrite=False):
        if self.fail_on and self.fail_on in name:
            raise ConnectionError(name)
        assert overwrite
        self.blobs[name] = data
        self.order.append(name)

    def json(self, name):
        return json.loads(self.blobs[name])


class _Constant(mlflow.pyfunc.PythonModel):
    def predict(self, context, model_input, params=None):
        return [0.5] * len(model_input)


@pytest.fixture
def registry(tmp_path, monkeypatch):
    uri = f"sqlite:///{tmp_path / 'mlflow.db'}"
    monkeypatch.setenv("MLFLOW_TRACKING_URI", uri)
    mlflow.set_tracking_uri(uri)
    mlflow.create_experiment("publish-test", artifact_location=(tmp_path / "a").as_uri())
    mlflow.set_experiment("publish-test")
    yield MlflowClient()
    mlflow.set_tracking_uri(None)


def _registered_version(threshold: float) -> str:
    with mlflow.start_run() as run:
        mlflow.log_param("model_type", "scorecard")
        mlflow.log_metric("test_alert_threshold", threshold)
        mlflow.log_dict({"CODE_GENDER": ["F", "M"]}, "categorical_levels.json")
        mlflow.pyfunc.log_model(python_model=_Constant(), name="model")
    return str(mlflow.register_model(f"runs:/{run.info.run_id}/model", NAME).version)


def _use(monkeypatch, container) -> None:
    monkeypatch.setattr(promote, "publishing_container", lambda: container)


def test_publishes_what_serving_needs_and_points_to_it_last(registry):
    version = _registered_version(0.31)
    registry.set_registered_model_alias(NAME, PRODUCTION, version)
    container = FakeContainer()

    publish.publish_production(registry, container, "credit")

    assert container.order[-1] == "credit/production.json"
    assert container.json("credit/production.json") == {"version": version}
    serving = container.json(f"credit/{version}/serving.json")
    assert serving["threshold"] == 0.31
    assert serving["model_type"] == "scorecard"
    assert serving["categories"] == {"CODE_GENDER": ["F", "M"]}
    assert "MLmodel" in serving["files"]
    for name, digest in serving["files"].items():
        content = container.blobs[f"credit/{version}/model/{name}"]
        assert hashlib.sha256(content).hexdigest() == digest


def test_promotion_publishes_the_new_version(registry, monkeypatch):
    container = FakeContainer()
    _use(monkeypatch, container)
    set_production(registry, NAME, _registered_version(0.3))
    second = _registered_version(0.4)

    set_production(registry, NAME, second)

    assert container.json("credit/production.json") == {"version": second}
    assert container.json(f"credit/{second}/serving.json")["threshold"] == 0.4


def test_a_failed_upload_changes_neither_the_alias_nor_what_is_served(registry, monkeypatch):
    first = _registered_version(0.3)
    container = FakeContainer()
    _use(monkeypatch, container)
    set_production(registry, NAME, first)
    second = _registered_version(0.4)
    container.fail_on = f"credit/{second}/"

    with pytest.raises(ConnectionError):
        set_production(registry, NAME, second)

    assert str(registry.get_model_version_by_alias(NAME, PRODUCTION).version) == first
    assert container.json("credit/production.json") == {"version": first}


def test_a_local_registry_never_publishes(registry, monkeypatch):
    monkeypatch.setenv("AZURE_STORAGE_ACCOUNT_URL", "https://example.blob.core.windows.net")

    assert publish.publishing_container() is None


def test_a_server_without_storage_stops_the_promotion(monkeypatch):
    monkeypatch.delenv("AZURE_STORAGE_CONNECTION_STRING", raising=False)
    monkeypatch.setattr(mlflow, "get_tracking_uri", lambda: "https://mlflow.example.com")

    with pytest.raises(RuntimeError, match="AZURE_STORAGE"):
        publish.publishing_container()
