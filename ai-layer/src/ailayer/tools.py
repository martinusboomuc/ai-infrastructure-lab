"""The lab's tools, shared by the MCP server and the incident copilot (docs/decisions/0013).

Five of them read through the Nexus backend on `k8s-01`, over the tailnet, so this module holds
no Grafana token and no BankML API key: Nexus already holds scoped ones. Nexus answers signed-in
people only (ADR-0022), so each call carries a token of whoever ran `az login`. `search_docs`
answers from the lab's documentation in this process, with the caller's Entra ID identity
(ADR-0012).

No tool sends a message, changes configuration or approves anything. `predict` is always test
traffic, which drift and performance skip, and `explain_decision` returns a draft for a person to
review.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from typing import Any, Literal

import httpx
from azure.core.exceptions import ClientAuthenticationError
from azure.identity import AzureCliCredential

from ailayer.ask import Answer, Source, ask

NEXUS_URL = os.environ.get("NEXUS_URL", "https://k8s-01.tailfb8c1f.ts.net")
# The lab's sign-in, which Nexus asks a token of (docs/decisions/0022). An identifier, not a secret.
SIGN_IN_CLIENT_ID = "751a7189-f0e4-4759-bde8-fa5bb70eee51"
Domain = Literal["credit", "fraud"]
# A cold BankML API loads both models before it answers; Nexus waits up to 120 s for it.
_PREDICT_TIMEOUT_S = 150.0
_READ_TIMEOUT_S = 15.0
MODEL_VERSIONS = 3


class ToolError(RuntimeError):
    """A tool could not get its answer. The message says from where, and why."""


def _az_login_token() -> str | None:
    """The token of whoever is signed in with `az login`, with the role they have in the lab. Only
    ever sent over HTTPS."""
    if not NEXUS_URL.startswith("https://"):
        return None
    try:
        return AzureCliCredential().get_token(f"{SIGN_IN_CLIENT_ID}/.default").token
    except ClientAuthenticationError as exc:
        raise ToolError("No token for Nexus. Run `az login` first.") from exc


# Nexus replaces this for the copilot, which runs inside it.
token: Callable[[], str | None] = _az_login_token


def _nexus(method: str, path: str, timeout: float, body: dict | None = None) -> Any:
    url = f"{NEXUS_URL}{path}"
    bearer = token()
    headers = {"Authorization": f"Bearer {bearer}"} if bearer else {}
    try:
        response = httpx.request(method, url, json=body, timeout=timeout, headers=headers)
    except httpx.HTTPError as exc:
        raise ToolError(
            f"Nexus did not answer at {url} ({type(exc).__name__}). Is Tailscale connected "
            "and k8s-01 up?"
        ) from exc
    if response.status_code != 200:
        try:
            detail = response.json().get("detail", response.text)
        except ValueError:
            detail = response.text
        raise ToolError(f"{method} {path} answered {response.status_code}: {detail}")
    return response.json()


def get_firing_alerts() -> dict[str, Any]:
    """The Grafana alerts firing now, newest first, each with its runbook link if it has one."""
    raw = _nexus("GET", "/api/alerts", _READ_TIMEOUT_S)
    if not raw.get("configured"):
        raise ToolError("Nexus has no Grafana token configured")
    if raw.get("error"):
        raise ToolError(f"Nexus could not read Grafana: {raw['error']}")
    return {
        "alerts": [
            {
                key: alert.get(key)
                for key in ("name", "severity", "target", "summary", "starts_at", "silenced")
            }
            | {"runbook_url": alert.get("runbook_url") or None}
            for alert in raw.get("alerts", [])
        ],
        "grafana_url": raw.get("grafana_url"),
    }


def get_service_health() -> dict[str, Any]:
    """Every service in the lab's catalog with its live health (`up`, `down` or `unknown`) and
    facts such as uptime, from Prometheus through Nexus."""
    services = _nexus("GET", "/api/services", _READ_TIMEOUT_S)["services"]
    return {
        "services": [
            # The place is the machine a service runs on, which is what tells a stopped exporter
            # from a host that is down.
            {
                key: service.get(key)
                for key in ("id", "name", "place", "description", "status", "facts")
            }
            for service in services
        ]
    }


def get_model_metrics(domain: Domain | None = None) -> dict[str, Any]:
    """The BankML models' registered versions, gate results and monitoring state."""
    models = _nexus("GET", "/api/bankml/models", _READ_TIMEOUT_S)["models"]
    if domain is not None:
        models = [m for m in models if m.get("domain") == domain]
    for model in models:
        # The newest three versions are enough to compare production with its challengers.
        versions = sorted(model.get("versions", []), key=lambda v: -v.get("created_ms", 0))
        model["versions"] = versions[:MODEL_VERSIONS]
    return {"models": models}


def get_examples(domain: Domain) -> list[dict[str, Any]]:
    """Recorded requests for a domain, each ready for `predict`. Not offered over MCP."""
    return _nexus("GET", f"/api/bankml/examples/{domain}", _READ_TIMEOUT_S)["examples"]


def get_topology() -> list[dict[str, Any]]:
    """The machines and devices on the globe. Not offered over MCP, like the next two: they are for
    `ailayer.check`."""
    return _nexus("GET", "/api/topology", _READ_TIMEOUT_S)["nodes"]


def get_inside(service: Literal["docker", "k3s", "postgres"]) -> dict[str, Any]:
    """What Nexus shows inside a service that has no page of its own."""
    return _nexus("GET", f"/api/inside/{service}", _READ_TIMEOUT_S)


def get_copilot_runs() -> list[dict[str, Any]]:
    """The incident copilot's stored runs, newest first."""
    return _nexus("GET", "/api/copilot/runs", _READ_TIMEOUT_S)["runs"]


def predict(domain: Domain, request: dict[str, Any]) -> dict[str, Any]:
    """Score one request with the production model as test traffic. The response carries the
    decision, score, threshold and reason codes, and is what `explain_decision` takes."""
    return _nexus("POST", f"/api/bankml/predict/{domain}", _PREDICT_TIMEOUT_S, request)


def explain_decision(domain: Domain, prediction: dict[str, Any]) -> dict[str, Any]:
    """A plain-language draft of why a prediction came out as it did (mlops ADR-0029). The draft
    names only the prediction's own reason codes; a person approves or rejects it in Nexus."""
    return _nexus("POST", f"/api/bankml/explain/{domain}", _READ_TIMEOUT_S * 4, prediction)


def ask_nexus(question: str) -> Answer:
    """The same answer as `ailayer.ask.ask`, through the page's own endpoint (ADR-0027). For the
    evaluation, not offered over MCP. It counts towards the caller's questions of the day."""
    raw = _nexus("POST", "/api/ask", _READ_TIMEOUT_S * 8, {"question": question})
    raw.pop("left")
    return Answer(**raw | {"sources": [Source(**source) for source in raw["sources"]]})


def search_docs(question: str) -> dict[str, Any]:
    """An answer from the lab's own documentation with the passages it cites, or "I don't
    know" when the documentation does not cover the question."""
    answer = ask(question)
    return {
        "status": answer.status,
        "answer": answer.answer or answer.rejection,
        "sources": [
            {"title": s.title, "section": s.section, "url": s.url, "status": s.status or None}
            for s in answer.sources
        ],
    }
