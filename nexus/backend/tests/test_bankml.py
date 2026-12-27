"""What the Models page says about the version in production, and when MLflow cannot say it."""

from __future__ import annotations

import asyncio

import httpx
import pytest

from app import bankml

RUN = {
    "train_rows": 700.0,
    "train_positive_rate": 0.08,
    "validation_rows": 200.0,
    "validation_positive_rate": 0.07,
    "test_rows": 100.0,
    "test_positive_rate": 0.06,
    "test_true_positive": 4.0,
    "test_false_positive": 6.0,
    "test_false_negative": 2.0,
}


BIN = {"from": None, "to": 30.0, "share": 1.0, "positive_rate": 0.08, "woe": 0.0, "effect": 0.0}


@pytest.fixture
def mlflow(monkeypatch):
    """A registry with two versions, the older one in production. A test changes the run."""
    state = {
        "metrics": dict(RUN),
        "aliases": [{"alias": "production", "version": "1"}],
        "asked": 0,
        "explained": [["INCOME", "AGE"], ["AGE", "LOAN"]],
        "psi": {"AGE": "0.24", "LOAN": "0.01"},
        "kind": "scorecard",
        "bins": {"features": {"AGE": {"iv": 0.1, "bins": [BIN]}}},
    }

    def answer(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("model-versions/search"):
            tags = [{"key": "model_type", "value": state["kind"]}]
            versions = [{"version": v, "run_id": f"run-{v}", "tags": tags} for v in ("1", "2")]
            return httpx.Response(200, json={"model_versions": versions})
        if path.endswith("registered-models/get"):
            return httpx.Response(200, json={"registered_model": {"aliases": state["aliases"]}})
        if path.endswith("runs/get"):
            state["asked"] += 1
            assert request.url.params["run_id"] == "run-1"
            if state["metrics"] is None:
                return httpx.Response(500)
            metrics = [{"key": k, "value": v} for k, v in state["metrics"].items()]
            return httpx.Response(200, json={"run": {"data": {"metrics": metrics}}})
        if path.endswith("get-artifact"):
            assert request.url.params["run_id"] == "run-1"
            if request.url.params["path"] == "feature_bins.json":
                assert state["kind"] == "scorecard"
                bins = state["bins"]
                return httpx.Response(404) if bins is None else httpx.Response(200, json=bins)
            if state["explained"] is None:
                return httpx.Response(404)
            cases = [
                {"contributions": [{"feature": f, "shap_value": 0.1} for f in case]}
                for case in state["explained"]
            ]
            return httpx.Response(200, json=cases)
        if "feature_psi" in request.url.params["query"]:
            assert 'domain="credit"' in request.url.params["query"]
            rows = [{"metric": {"feature": f}, "value": [0, v]} for f, v in state["psi"].items()]
            return httpx.Response(200, json={"data": {"result": rows}})
        return httpx.Response(200, json={"data": {"result": []}})

    client = httpx.AsyncClient
    monkeypatch.setattr(
        bankml.httpx,
        "AsyncClient",
        lambda **_: client(transport=httpx.MockTransport(answer)),
    )
    monkeypatch.setattr(bankml, "DOMAINS", {"credit": bankml.DOMAINS["credit"]})
    monkeypatch.setattr(bankml, "_evidence_cache", {})
    monkeypatch.setattr(bankml, "_reasons_cache", {})
    monkeypatch.setattr(bankml, "_bins_cache", {})
    return state


def model() -> bankml.Model:
    return asyncio.run(bankml.get_models())[0]


def test_the_numbers_are_those_of_the_run_in_production(mlflow):
    evidence = model().evidence
    assert {name: group.rows for name, group in evidence.groups.items()} == {
        "train": 700,
        "validation": 200,
        "test": 100,
    }
    assert evidence.groups["test"].positive_rate == 0.06
    assert (evidence.reviewed, evidence.caught, evidence.missed) == (10, 4, 2)


def test_a_run_is_read_once(mlflow):
    assert model().evidence == model().evidence
    assert mlflow["asked"] == 1


@pytest.mark.parametrize("metrics", [None, {"train_rows": 700.0}])
def test_a_run_that_does_not_say_leaves_the_rest_of_the_page(mlflow, metrics):
    mlflow["metrics"] = metrics
    found = model()
    assert found.evidence is None
    assert found.error is None and found.production_version == "1"


def test_the_reasons_are_counted_over_the_explained_cases(mlflow):
    found = model()
    assert found.reasons == bankml.Reasons(2, 2, {"INCOME": 1, "AGE": 2, "LOAN": 1})
    assert found.monitoring.feature_psi == {"AGE": 0.24, "LOAN": 0.01}


@pytest.mark.parametrize("explained", [None, []])
def test_a_run_without_reasons_leaves_the_rest_of_the_page(mlflow, explained):
    mlflow["explained"] = explained
    found = model()
    assert found.reasons is None
    assert found.evidence is not None and found.error is None


def test_a_scorecard_comes_with_its_ranges(mlflow):
    assert model().bins == {"AGE": [BIN]}


def test_ranges_added_to_a_run_later_are_found(mlflow):
    logged, mlflow["bins"] = mlflow["bins"], None
    found = model()
    assert found.bins is None and found.reasons is not None and found.error is None
    mlflow["bins"] = logged
    assert model().bins == {"AGE": [BIN]}


def test_another_kind_of_model_is_not_asked_for_ranges(mlflow):
    mlflow["kind"] = "lightgbm"
    assert model().bins is None


def test_nothing_in_production(mlflow):
    mlflow["aliases"] = []
    found = model()
    assert found.production_version is None and found.evidence is None
    assert [v.version for v in found.versions] == ["2", "1"]


def test_a_card_number_reaches_the_browser_whole(monkeypatch):
    raw = '{"examples": [{"outcome": 1, "request": {"card_id": 4587657402165341815}}]}'
    transport = httpx.MockTransport(lambda _: httpx.Response(200, text=raw))
    client = httpx.AsyncClient
    monkeypatch.setattr(bankml.httpx, "AsyncClient", lambda **_: client(transport=transport))
    monkeypatch.setattr(bankml, "_examples_cache", {})
    monkeypatch.setenv("BANKML_EXAMPLES_URL_FRAUD", "https://example.test/fraud.json")
    example = asyncio.run(bankml.get_examples("fraud"))["examples"][0]
    assert example == {"outcome": 1, "request": {"card_id": "4587657402165341815"}}


CLIENT = httpx.AsyncClient


def bankml_answers(monkeypatch, answer) -> None:
    monkeypatch.setattr(
        bankml.httpx, "AsyncClient", lambda **_: CLIENT(transport=httpx.MockTransport(answer))
    )
    monkeypatch.setattr(bankml, "_API_KEY", "a-key")


def test_a_sleeping_api_is_not_ready_and_an_awake_one_is(monkeypatch):
    def asleep(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("", request=request)

    bankml_answers(monkeypatch, asleep)
    assert asyncio.run(bankml.ready()) is False
    bankml_answers(monkeypatch, lambda _: httpx.Response(503))
    assert asyncio.run(bankml.ready()) is False
    bankml_answers(monkeypatch, lambda _: httpx.Response(200, json={"status": "ok"}))
    assert asyncio.run(bankml.ready()) is True


def test_a_case_goes_to_the_model_as_test_traffic(monkeypatch):
    sent = []

    def answer(request: httpx.Request) -> httpx.Response:
        sent.append((request.url.path, request.headers["X-Traffic-Source"]))
        return httpx.Response(200, json={"decision": "pass"})

    bankml_answers(monkeypatch, answer)
    assert asyncio.run(bankml.predict("credit", {})) == {"decision": "pass"}
    assert sent == [("/predict/credit", "test")]


def test_a_prediction_that_takes_too_long_says_so(monkeypatch):
    def slow(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("", request=request)

    bankml_answers(monkeypatch, slow)
    with pytest.raises(bankml.TestBenchError, match="it took too long"):
        asyncio.run(bankml.predict("fraud", {}))


def test_the_signed_address_of_the_examples_is_never_in_an_error(monkeypatch):
    monkeypatch.setenv("BANKML_EXAMPLES_URL_CREDIT", "https://blob.example/credit?sig=private")
    monkeypatch.setattr(bankml, "_examples_cache", {})
    bankml_answers(monkeypatch, lambda _: httpx.Response(403))
    with pytest.raises(bankml.TestBenchError) as refused:
        asyncio.run(bankml.get_examples("credit"))
    assert "HTTP 403" in refused.value.detail
    assert "private" not in refused.value.detail
