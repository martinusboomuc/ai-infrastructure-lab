"""The lab's tools, shared by the MCP server and the incident copilot (docs/decisions/0013).

Five of them read through the Nexus backend on `k8s-01`, over the tailnet, so this module holds
no Grafana token and no BankML API key: Nexus already holds scoped ones. `search_docs` answers
from the lab's documentation in this process, with the caller's Entra ID identity (ADR-0012).

No tool sends a message, changes configuration or approves anything. `predict` is always test
traffic, which drift and performance skip, and `explain_decision` returns a draft for a person to
review.
"""

from __future__ import annotations

import os
from typing import Any, Literal

import httpx

from ailayer.ask import ask

NEXUS_URL = os.environ.get("NEXUS_URL", "http://k8s-01")
Domain = Literal["credit", "fraud"]
# A cold BankML API loads both models before it answers; Nexus waits up to 120 s for it.
_PREDICT_TIMEOUT_S = 150.0
_READ_TIMEOUT_S = 15.0
MODEL_VERSIONS = 3


class ToolError(RuntimeError):
    """A tool could not get its answer. The message says from where, and why."""


def _nexus(method: str, path: str, timeout: float, body: dict | None = None) -> Any:
    url = f"{NEXUS_URL}{path}"
    try:
        response = httpx.request(method, url, json=body, timeout=timeout)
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
            # The description says where a service runs ("on k8s-01"), which is what tells a
            # stopped exporter from a host that is down.
            {
                key: service.get(key)
                for key in ("id", "name", "layer", "description", "status", "facts")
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


def predict(domain: Domain, request: dict[str, Any]) -> dict[str, Any]:
    """Score one request with the production model as test traffic. The response carries the
    decision, score, threshold and reason codes, and is what `explain_decision` takes."""
    return _nexus("POST", f"/api/bankml/predict/{domain}", _PREDICT_TIMEOUT_S, request)


def explain_decision(domain: Domain, prediction: dict[str, Any]) -> dict[str, Any]:
    """A plain-language draft of why a prediction came out as it did (mlops ADR-0029). The draft
    names only the prediction's own reason codes; a person approves or rejects it in Nexus."""
    return _nexus("POST", f"/api/bankml/explain/{domain}", _READ_TIMEOUT_S * 4, prediction)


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
