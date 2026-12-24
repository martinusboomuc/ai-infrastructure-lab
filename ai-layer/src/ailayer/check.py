"""`ai-layer check`: the state of everything the demo uses, one line each.

Each check is independent, so a stopped homelab shows up as several failures next to the Azure
services that still answer, not as one error that hides the rest. By default nothing is written
and no model is called. `--end-to-end` also asks for a decision with its explanation and an answer
from the documentation, which stores one test prediction and one draft and costs well under a cent.
"""

from __future__ import annotations

import asyncio
import os
import shutil
import sys
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import httpx

from ailayer import tools
from ailayer.ask import ask
from ailayer.azure import CHAT_DEPLOYMENT, EMBED_DEPLOYMENT, Backend

BANKML_API_URL = os.environ.get(
    "BANKML_API_URL",
    "https://bankml-credit-serving.delightfulgrass-66b6c9e3.spaincentral.azurecontainerapps.io",
)
PROMETHEUS_URL = os.environ.get("PROMETHEUS_URL", "http://monitoring-01:9090")
MLFLOW_URL = os.environ.get("MLFLOW_URL", "http://docker-01:5000")
# Next to Nexus, behind the same sign-in (docs/decisions/0022).
CREDIT_DESK_URL = f"{tools.NEXUS_URL}/desk"
ODOO_URL = os.environ.get("ODOO_URL", "http://k8s-01:30084")
N8N_URL = os.environ.get("N8N_URL", "http://k8s-01:30086")

DOMAINS = ("credit", "fraud")
MCP_TOOLS = 6
_TIMEOUT_S = 15.0
# A cold start took between 45 and 68 s on 2026-12-23.
_COLD_START_TIMEOUT_S = 150.0


class CheckFailed(RuntimeError):
    """The component answered, and what it said is not good enough for the demo."""


@dataclass
class Result:
    name: str
    ok: bool
    detail: str
    seconds: float


def _get(
    url: str, timeout: float = _TIMEOUT_S, bearer: str | None = None, **params: str
) -> httpx.Response:
    headers = {"Authorization": f"Bearer {bearer}"} if bearer else {}
    try:
        response = httpx.get(url, params=params, timeout=timeout, headers=headers)
    except httpx.HTTPError as exc:
        raise CheckFailed(f"{url} did not answer ({type(exc).__name__})") from exc
    if response.status_code != 200:
        raise CheckFailed(f"{url} answered {response.status_code}")
    return response


def homelab() -> str:
    """Every Prometheus target: the hosts, k3s, Argo CD and the exporters."""
    found = _get(f"{PROMETHEUS_URL}/api/v1/query", query="up").json()["data"]["result"]
    down = sorted(r["metric"].get("job", "?") for r in found if r["value"][1] != "1")
    if down:
        raise CheckFailed(f"targets down: {', '.join(down)}")
    if not found:
        raise CheckFailed("Prometheus has no targets")
    return f"{len(found)} Prometheus targets up"


def alerts() -> str:
    firing = [a for a in tools.get_firing_alerts()["alerts"] if not a["silenced"]]
    if firing:
        raise CheckFailed("firing: " + ", ".join(f"{a['name']} ({a['target']})" for a in firing))
    return "none firing"


def nexus() -> str:
    services = tools.get_service_health()["services"]
    down = [s["name"] for s in services if s["status"] == "down"]
    if down:
        raise CheckFailed(f"services down: {', '.join(down)}")
    return f"{sum(s['status'] == 'up' for s in services)} services up"


def credit_desk() -> str:
    """Through the gateway, so this fails when either the sign-in or the application does."""
    _get(f"{CREDIT_DESK_URL}/api/health", bearer=tools.token())
    return "answers behind the sign-in"


def _answers(url: str) -> Callable[[], str]:
    def check() -> str:
        _get(url)
        return "answers"

    return check


def bankml_api() -> str:
    """Waits out a cold start, and says how long the answer took."""
    models = _served_models()
    missing = [domain for domain in DOMAINS if domain not in models]
    if missing:
        raise CheckFailed(f"no model loaded for {', '.join(missing)}")
    return "serves " + ", ".join(f"{domain} v{models[domain]}" for domain in DOMAINS)


def _served_models() -> dict[str, str]:
    return _get(f"{BANKML_API_URL}/health", _COLD_START_TIMEOUT_S).json()["models"]


def production_models() -> str:
    """MLflow decides what is in production, and the API serves the copy in Blob (mlops ADR-0030).
    The two differ when a publish failed, or when a running replica started before the promotion.
    """
    served = _served_models()
    different = []
    for domain in DOMAINS:
        alias = _get(
            f"{MLFLOW_URL}/api/2.0/mlflow/registered-models/alias",
            name=f"{domain}-champion",
            alias="production",
        ).json()["model_version"]["version"]
        if str(alias) != served.get(domain):
            different.append(f"{domain}: MLflow v{alias}, API v{served.get(domain, '?')}")
    if different:
        raise CheckFailed("; ".join(different))
    return "MLflow and the API agree"


def ai_search(backend: Backend) -> str:
    chunks = backend.search_client.get_document_count()
    if not chunks:
        raise CheckFailed("the documentation index is empty: run `ai-layer index`")
    return f"{chunks} chunks indexed"


def foundry(backend: Backend) -> str:
    """Reachable, and this identity is allowed in. Only `--end-to-end` calls a deployment."""
    backend.list_models()
    return "reachable with Entra ID"


def mcp_server() -> str:
    """Starts the server the way Claude Code does, and asks for its tools."""
    from mcp import Client, StdioServerParameters

    script = shutil.which("ai-layer-mcp", path=str(Path(sys.executable).parent))
    if script is None:
        raise CheckFailed("ai-layer-mcp is not installed: run `uv sync`")

    async def count() -> int:
        async with Client(StdioServerParameters(command=script), read_timeout_seconds=30) as client:
            return len((await client.list_tools()).tools)

    found = asyncio.run(count())
    if found != MCP_TOOLS:
        raise CheckFailed(f"offers {found} tools, expected {MCP_TOOLS}")
    return f"offers {found} tools"


def decision_with_explanation() -> str:
    """The demo's own path, with the first recorded example: Nexus, the API, its model, Foundry."""
    examples = tools.get_examples("credit")
    prediction = tools.predict("credit", examples[0]["request"])
    draft = tools.explain_decision("credit", prediction)
    if draft.get("status") != "draft":
        raise CheckFailed(f"the explanation came back as {draft.get('status')}")
    return f"{prediction['decision']}, with a draft explanation"


def documentation_answer(backend: Backend) -> str:
    """Both Foundry deployments and AI Search, in one question the documentation covers."""
    answer = ask("Where is Terraform state kept?", backend)
    if answer.status != "answered":
        raise CheckFailed(f"{answer.status}: {answer.rejection or answer.answer}")
    return f"answered through {EMBED_DEPLOYMENT} and {CHAT_DEPLOYMENT}"


def checks(backend: Backend, end_to_end: bool = False) -> list[tuple[str, Callable[[], str]]]:
    listed: list[tuple[str, Callable[[], str]]] = [
        ("Homelab", homelab),
        ("Alerts", alerts),
        ("Nexus", nexus),
        ("Credit desk", credit_desk),
        ("Odoo", _answers(f"{ODOO_URL}/web/health")),
        ("n8n", _answers(f"{N8N_URL}/healthz/readiness")),
        ("AI Search", lambda: ai_search(backend)),
        ("Foundry", lambda: foundry(backend)),
        ("MCP server", mcp_server),
        ("BankML API", bankml_api),
        ("Production models", production_models),
    ]
    if end_to_end:
        listed += [
            ("Decision", decision_with_explanation),
            ("Documentation", lambda: documentation_answer(backend)),
        ]
    return listed


def _run(name: str, check: Callable[[], str]) -> Result:
    started = time.perf_counter()
    try:
        ok, detail = True, check()
    except (CheckFailed, tools.ToolError) as exc:
        ok, detail = False, str(exc)
    except Exception as exc:
        # Any other failure is still one line in the report, never the end of it. The first line
        # is enough: Azure's errors carry pages of troubleshooting.
        first = next(iter(str(exc).splitlines()), "")
        ok, detail = False, f"{type(exc).__name__}: {first}"[:200]
    return Result(name, ok, detail, time.perf_counter() - started)


def run(listed: list[tuple[str, Callable[[], str]]], show: Callable[[Result], None]) -> bool:
    """Run every check at once and show the results in order. True when all passed."""
    with ThreadPoolExecutor(max_workers=len(listed)) as pool:
        futures = [pool.submit(_run, name, check) for name, check in listed]
        passed = True
        for future in futures:
            result = future.result()
            show(result)
            passed = passed and result.ok
    return passed
