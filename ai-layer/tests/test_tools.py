"""The shared tools (docs/decisions/0013). Nexus is replaced by a fake transport."""

from __future__ import annotations

import asyncio

import httpx
import pytest
from azure.identity import CredentialUnavailableError

from ailayer import mcp_server, tools
from ailayer.ask import Answer, Source


class FakeNexus:
    def __init__(self, routes: dict[tuple[str, str], tuple[int, dict]]):
        self.routes = routes
        self.calls: list[tuple[str, str, dict | None]] = []
        self.headers: dict[str, str] = {}

    def __call__(self, method, url, json=None, timeout=None, headers=None):
        path = url.removeprefix(tools.NEXUS_URL)
        self.calls.append((method, path, json))
        self.headers = headers
        status, body = self.routes[(method, path)]
        return httpx.Response(status, json=body)


@pytest.fixture(autouse=True)
def signed_in(monkeypatch):
    monkeypatch.setattr(tools, "token", lambda: "a-token")


def test_each_call_carries_the_persons_token(monkeypatch):
    nexus = FakeNexus({("GET", "/api/services"): (200, {"services": []})})
    monkeypatch.setattr(tools.httpx, "request", nexus)

    tools.get_service_health()

    assert nexus.headers == {"Authorization": "Bearer a-token"}


def test_a_token_is_never_sent_without_https(monkeypatch):
    monkeypatch.setattr(tools, "NEXUS_URL", "http://k8s-01")

    assert tools._az_login_token() is None


def test_without_az_login_the_error_says_what_to_do(monkeypatch):
    class SignedOut:
        def get_token(self, scope):
            raise CredentialUnavailableError("Please run 'az login'")

    monkeypatch.setattr(tools, "NEXUS_URL", "https://nexus.invalid")
    monkeypatch.setattr(tools, "AzureCliCredential", SignedOut)

    with pytest.raises(tools.ToolError, match="az login"):
        tools._az_login_token()


def test_firing_alerts_carry_their_runbook(monkeypatch):
    alert = {
        "name": "Homelab target down",
        "severity": "critical",
        "target": "k8s-01",
        "summary": "node-k8s-01 on k8s-01 has been unreachable",
        "starts_at": "2026-12-21T10:00:00Z",
        "silenced": False,
        "runbook_url": "https://github.com/x/blob/main/docs/runbooks/alerts/homelab-target-down.md",
        "folder": "Homelab",
    }
    nexus = FakeNexus(
        {("GET", "/api/alerts"): (200, {"configured": True, "alerts": [alert], "grafana_url": "g"})}
    )
    monkeypatch.setattr(tools.httpx, "request", nexus)

    (result,) = tools.get_firing_alerts()["alerts"]

    assert result["runbook_url"].endswith("homelab-target-down.md")
    assert "folder" not in result


def test_an_unconfigured_grafana_is_an_error_not_an_empty_list(monkeypatch):
    nexus = FakeNexus({("GET", "/api/alerts"): (200, {"configured": False, "alerts": []})})
    monkeypatch.setattr(tools.httpx, "request", nexus)

    with pytest.raises(tools.ToolError, match="no Grafana token"):
        tools.get_firing_alerts()


def test_an_unreachable_nexus_says_so(monkeypatch):
    def unreachable(*args, **kwargs):
        raise httpx.ConnectError("no route")

    monkeypatch.setattr(tools.httpx, "request", unreachable)

    with pytest.raises(tools.ToolError, match="Tailscale"):
        tools.get_service_health()


def test_predict_and_explain_go_through_nexus_with_no_credential(monkeypatch):
    prediction = {"request_id": "r", "model_version": "3", "decision": "flag", "reason_codes": []}
    nexus = FakeNexus(
        {
            ("POST", "/api/bankml/predict/credit"): (200, prediction),
            ("POST", "/api/bankml/explain/credit"): (200, {"status": "draft"}),
        }
    )
    monkeypatch.setattr(tools.httpx, "request", nexus)

    result = tools.predict("credit", {"applicant_id": 1})
    tools.explain_decision("credit", result)

    assert [call[1] for call in nexus.calls] == [
        "/api/bankml/predict/credit",
        "/api/bankml/explain/credit",
    ]
    assert nexus.calls[1][2] == prediction


def test_a_question_through_nexus_comes_back_as_the_same_answer(monkeypatch):
    source = Source("S1", "ADR-0005", "Decision", "docs/a.md", "u", "Accepted", "adr", "Text")
    answer = Answer("Where?", "answered", "In Azure [S1].", 0.8, sources=[source])
    nexus = FakeNexus({("POST", "/api/ask"): (200, answer.to_dict() | {"left": 49})})
    monkeypatch.setattr(tools.httpx, "request", nexus)

    assert tools.ask_nexus("Where?") == answer
    assert nexus.calls == [("POST", "/api/ask", {"question": "Where?"})]


def test_a_failed_explanation_passes_on_the_api_detail(monkeypatch):
    nexus = FakeNexus(
        {
            ("POST", "/api/bankml/explain/fraud"): (
                502,
                {"detail": "the explanation model did not answer"},
            )
        }
    )
    monkeypatch.setattr(tools.httpx, "request", nexus)

    with pytest.raises(tools.ToolError, match="502: the explanation model did not answer"):
        tools.explain_decision("fraud", {})


def test_model_metrics_keep_the_newest_three_versions(monkeypatch):
    versions = [{"version": str(i), "created_ms": i} for i in range(1, 6)]
    model = {"domain": "credit", "versions": versions}
    other = {"domain": "fraud", "versions": []}
    nexus = FakeNexus({("GET", "/api/bankml/models"): (200, {"models": [model, other]})})
    monkeypatch.setattr(tools.httpx, "request", nexus)

    (credit,) = tools.get_model_metrics("credit")["models"]

    assert [v["version"] for v in credit["versions"]] == ["5", "4", "3"]


def test_the_mcp_server_offers_the_six_tools_and_marks_the_reading_ones():
    listed = asyncio.run(mcp_server.server.list_tools())
    by_name = {tool.name: tool for tool in listed}

    assert set(by_name) == {
        "get_firing_alerts",
        "get_service_health",
        "get_model_metrics",
        "predict",
        "explain_decision",
        "search_docs",
    }
    read_only = {name for name, tool in by_name.items() if tool.annotations.read_only_hint}
    assert read_only == {
        "get_firing_alerts",
        "get_service_health",
        "get_model_metrics",
        "search_docs",
    }
