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


def test_an_api_that_is_still_starting_is_not_called_down(monkeypatch):
    _use(monkeypatch)
    with pytest.raises(check.CheckFailed, match="did not answer"):
        check.bankml_api()

    clock = iter([0.0, 240.0])
    monkeypatch.setattr(check.time, "perf_counter", lambda: next(clock))
    with pytest.raises(check.CheckFailed, match="still starting after 240 s"):
        check.bankml_api()


def test_a_promotion_the_api_does_not_serve_is_reported(monkeypatch):
    _use(monkeypatch, _api(credit="3", fraud="3"), _aliases(credit="3", fraud="3"))
    assert check.production_models() == "MLflow and the API agree"

    _use(monkeypatch, _api(credit="3", fraud="3"), _aliases(credit="4", fraud="3"))
    with pytest.raises(check.CheckFailed, match="credit: MLflow v4, API v3"):
        check.production_models()


def _visitor(answers: dict[str, httpx.Response]):
    """What the gateway answers someone without a token; by default it does what it should."""

    def get(url, timeout=None, follow_redirects=None):
        path = url.removeprefix(tools.NEXUS_URL)
        if path in answers:
            return answers[path]
        if path.startswith("/api/"):
            return httpx.Response(401)
        return httpx.Response(302, headers={"location": f"{check.SIGN_IN_PAGE}tenant/authorize"})

    return get


def test_every_application_must_refuse_a_visitor_without_a_token(monkeypatch):
    monkeypatch.setattr(check.httpx, "get", _visitor({}))
    assert check.sign_in() == "4 applications and the API refuse a visitor without one"


@pytest.mark.parametrize(
    ("path", "answer"),
    [
        ("/desk", httpx.Response(200)),
        ("/mlflow/", httpx.Response(302, headers={"location": "/mlflow/#/experiments"})),
        ("/api/services", httpx.Response(200, json={"services": []})),
    ],
)
def test_an_application_that_lets_a_visitor_in_is_named(monkeypatch, path, answer):
    monkeypatch.setattr(check.httpx, "get", _visitor({path: answer}))
    with pytest.raises(check.CheckFailed, match=f"{path} answered {answer.status_code}"):
        check.sign_in()


def _desk(applications: int, payments: int) -> FakeHttp:
    return FakeHttp(
        {
            f"{check.DESK_URL}/api/numbers": {"stages": {"New": {"count": applications}}},
            f"{check.DESK_URL}/api/numbers/payments": {"payments": {"waiting": payments}},
        }
    )


def test_the_desk_is_asked_with_the_persons_token(monkeypatch):
    desk = _desk(16, 8)
    monkeypatch.setattr(check.httpx, "get", desk)
    monkeypatch.setattr(tools, "token", lambda: "a-token")

    assert check.desk() == "16 new applications and 8 payments wait"
    assert desk.headers == {"Authorization": "Bearer a-token"}


@pytest.mark.parametrize(
    ("applications", "payments", "message"),
    [
        (0, 8, "no application is waiting"),
        (16, 0, "no payment is waiting"),
        (0, 0, "no application and no payment is waiting"),
    ],
)
def test_an_empty_queue_fails(monkeypatch, applications, payments, message):
    monkeypatch.setattr(check.httpx, "get", _desk(applications, payments))
    monkeypatch.setattr(tools, "token", lambda: "a-token")
    with pytest.raises(check.CheckFailed, match=message):
        check.desk()


def test_an_application_that_argo_cd_could_not_sync_is_named(monkeypatch):
    def cluster(sync: str, health: str) -> dict:
        result = [
            {"metric": {"name": "nexus", "sync_status": sync, "health_status": health}},
            {"metric": {"name": "odoo", "sync_status": "Synced", "health_status": "Healthy"}},
        ]
        return {f"{check.PROMETHEUS_URL}/api/v1/query": {"data": {"result": result}}}

    _use(monkeypatch, cluster("Synced", "Healthy"))
    assert check.releases() == "2 applications synced and healthy"

    for state in (("OutOfSync", "Healthy"), ("Synced", "Progressing")):
        _use(monkeypatch, cluster(*state))
        with pytest.raises(check.CheckFailed, match="not synced and healthy: nexus$"):
            check.releases()


def _pages(monkeypatch, models: list[dict], examples: dict[str, list]) -> None:
    monkeypatch.setattr(tools, "get_topology", lambda: [])
    monkeypatch.setattr(tools, "get_inside", lambda service: {})
    monkeypatch.setattr(tools, "get_copilot_runs", lambda: [])
    monkeypatch.setattr(tools, "get_model_metrics", lambda: {"models": models})
    monkeypatch.setattr(tools, "get_examples", lambda domain: examples[domain])


def test_the_models_page_needs_a_model_and_a_case_for_both_domains(monkeypatch):
    credit = {"domain": "credit", "production_version": "3", "error": None}
    fraud = {"domain": "fraud", "production_version": "3", "error": None}
    cases = {"credit": [{}], "fraud": [{}]}

    _pages(monkeypatch, [credit, fraud], cases)
    assert "load" in check.nexus_pages()

    _pages(monkeypatch, [credit, fraud | {"error": "MLflow did not answer"}], cases)
    with pytest.raises(check.CheckFailed, match="no fraud model"):
        check.nexus_pages()

    _pages(monkeypatch, [credit, fraud], cases | {"credit": []})
    with pytest.raises(check.CheckFailed, match="no credit case to try"):
        check.nexus_pages()


def test_a_decision_is_asked_for_only_once_the_api_is_awake(monkeypatch):
    calls: list[str] = []
    monkeypatch.setattr(check, "_served_models", lambda: calls.append("awake"))
    monkeypatch.setattr(tools, "get_examples", lambda domain: [{"request": {}}])
    monkeypatch.setattr(
        tools, "predict", lambda *_: calls.append("predict") or {"decision": "flag"}
    )
    monkeypatch.setattr(tools, "explain_decision", lambda *_: {"status": "draft"})

    assert check.decision_with_explanation() == "flag, with a draft explanation"
    assert calls == ["awake", "predict"]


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
