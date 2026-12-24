"""The state report (`ai-layer check`). No network: HTTP and Azure are replaced."""

from __future__ import annotations

import httpx
import pytest

from ailayer import check, tools


class FakeHttp:
    """Answers by the start of the URL; anything else is unreachable."""

    def __init__(self, routes: dict[str, dict]):
        self.routes = routes

    def __call__(self, url, params=None, timeout=None, headers=None):
        self.headers = headers
        key = f"{url}?{params['name']}" if params and "name" in params else url
        if key not in self.routes:
            raise httpx.ConnectTimeout("no route")
        return httpx.Response(200, json=self.routes[key])


HEALTH = f"{check.BANKML_API_URL}/health"
ALIAS = f"{check.MLFLOW_URL}/api/2.0/mlflow/registered-models/alias"


def _api(**models: str) -> dict:
    return {HEALTH: {"status": "ok", "models": models}}


def _aliases(**versions: str) -> dict:
    return {
        f"{ALIAS}?{domain}-champion": {"model_version": {"version": version}}
        for domain, version in versions.items()
    }


def _use(monkeypatch, *routes: dict) -> None:
    merged = {key: value for route in routes for key, value in route.items()}
    monkeypatch.setattr(check.httpx, "get", FakeHttp(merged))


def test_the_api_must_serve_both_domains(monkeypatch):
    _use(monkeypatch, _api(credit="3", fraud="3"))
    assert check.bankml_api() == "serves credit v3, fraud v3"

    _use(monkeypatch, _api(credit="3"))
    with pytest.raises(check.CheckFailed, match="no model loaded for fraud"):
        check.bankml_api()


def test_a_promotion_the_api_does_not_serve_is_reported(monkeypatch):
    _use(monkeypatch, _api(credit="3", fraud="3"), _aliases(credit="3", fraud="3"))
    assert check.production_models() == "MLflow and the API agree"

    _use(monkeypatch, _api(credit="3", fraud="3"), _aliases(credit="4", fraud="3"))
    with pytest.raises(check.CheckFailed, match="credit: MLflow v4, API v3"):
        check.production_models()


def test_the_credit_desk_is_asked_with_the_persons_token(monkeypatch):
    desk = FakeHttp({f"{check.CREDIT_DESK_URL}/api/health": {"status": "ok"}})
    monkeypatch.setattr(check.httpx, "get", desk)
    monkeypatch.setattr(tools, "token", lambda: "a-token")

    assert check.credit_desk() == "answers behind the sign-in"
    assert desk.headers == {"Authorization": "Bearer a-token"}


def test_a_target_that_is_down_is_named(monkeypatch):
    def targets(value: str) -> dict:
        result = [
            {"metric": {"job": "node-k8s-01"}, "value": [0, value]},
            {"metric": {"job": "cadvisor"}, "value": [0, "1"]},
        ]
        return {f"{check.PROMETHEUS_URL}/api/v1/query": {"data": {"result": result}}}

    _use(monkeypatch, targets("1"))
    assert check.homelab() == "2 Prometheus targets up"

    _use(monkeypatch, targets("0"))
    with pytest.raises(check.CheckFailed, match="targets down: node-k8s-01"):
        check.homelab()


def test_a_silenced_alert_does_not_fail_the_report(monkeypatch):
    alert = {"name": "Drift", "target": "credit", "silenced": True}
    monkeypatch.setattr(tools, "get_firing_alerts", lambda: {"alerts": [alert]})
    assert check.alerts() == "none firing"

    alert["silenced"] = False
    with pytest.raises(check.CheckFailed, match=r"Drift \(credit\)"):
        check.alerts()


def test_with_the_homelab_off_the_azure_checks_still_report(monkeypatch):
    _use(monkeypatch, _api(credit="3", fraud="3"))

    def unreachable(*args, **kwargs):
        raise httpx.ConnectTimeout("no route")

    monkeypatch.setattr(tools.httpx, "request", unreachable)
    monkeypatch.setattr(tools, "token", lambda: "a-token")
    backend = type(
        "Azure",
        (),
        {
            "search_client": type("Search", (), {"get_document_count": lambda self: 425})(),
            "list_models": lambda self: None,
        },
    )()
    results: list[check.Result] = []

    passed = check.run(check.checks(backend), results.append)

    state = {result.name: result.ok for result in results}
    assert not passed
    assert {name for name, ok in state.items() if ok} == {
        "AI Search",
        "Foundry",
        "MCP server",
        "BankML API",
    }


def test_an_unexpected_error_is_one_line_of_the_report():
    def broken() -> str:
        raise ValueError("first line\nsecond line")

    results: list[check.Result] = []

    assert not check.run([("Broken", broken), ("Fine", lambda: "ok")], results.append)
    assert [(r.name, r.ok, r.detail) for r in results] == [
        ("Broken", False, "ValueError: first line"),
        ("Fine", True, "ok"),
    ]
