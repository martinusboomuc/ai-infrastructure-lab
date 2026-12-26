"""`ai-layer check`: the state of everything the demo uses, one line each.

Each check is independent, so a stopped homelab shows up as several failures next to the Azure
services that still answer, not as one error that hides the rest. By default nothing is written
and no model is called. `--end-to-end` also asks for a decision with its explanation and for two
answers from the documentation, which stores one test prediction and one draft, uses one of the
day's questions in Nexus and costs well under a cent.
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
DESK_URL = f"{tools.NEXUS_URL}/desk"
ODOO_URL = os.environ.get("ODOO_URL", "http://k8s-01:30084")
N8N_URL = os.environ.get("N8N_URL", "http://k8s-01:30086")

DOMAINS = ("credit", "fraud")
MCP_TOOLS = 6
_TIMEOUT_S = 15.0
# Azure closes a request that waits longer than this. A cold start usually takes one to three
# minutes, but on 2026-12-26 Azure took 391 s only to pull the image.
_COLD_START_TIMEOUT_S = 240.0
# A failure that took this long is a start that is not finished, not an API that is down.
_STARTING_S = 60.0
SIGN_IN_PAGE = "https://login.microsoftonline.com/"
# What the gateway puts behind the sign-in (docs/decisions/0022).
PAGES_BEHIND_SIGN_IN = ("/", "/desk", "/mlflow/", "/prometheus/")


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


def sign_in() -> str:
    """Asks for each application without a token. A page has to send the visitor to Microsoft, and
    the API has to refuse, so an application that lost its protection fails here."""
    wrong = []
    for path in PAGES_BEHIND_SIGN_IN:
        response = _without_token(path)
        if not response.headers.get("location", "").startswith(SIGN_IN_PAGE):
            wrong.append(f"{path} answered {response.status_code}")
    api = _without_token("/api/services")
    if api.status_code != 401:
        wrong.append(f"/api/services answered {api.status_code}")
    if wrong:
        raise CheckFailed("without a sign-in, " + ", ".join(wrong))
    return f"{len(PAGES_BEHIND_SIGN_IN)} applications and the API refuse a visitor without one"


def _without_token(path: str) -> httpx.Response:
    url = f"{tools.NEXUS_URL}{path}"
    try:
        return httpx.get(url, timeout=_TIMEOUT_S, follow_redirects=False)
    except httpx.HTTPError as exc:
        raise CheckFailed(f"{url} did not answer ({type(exc).__name__})") from exc


def nexus_pages() -> str:
    """What the pages read, apart from the services and the alerts, which have their own lines."""
    tools.get_topology()
    for service in ("docker", "k3s", "postgres"):
        tools.get_inside(service)
    tools.get_copilot_runs()
    models = {model["domain"]: model for model in tools.get_model_metrics()["models"]}
    for domain in DOMAINS:
        model = models.get(domain, {})
        if model.get("error") or not model.get("production_version"):
            raise CheckFailed(f"the Models page has no {domain} model in production")
        if not tools.get_examples(domain):
            raise CheckFailed(f"the Models page has no {domain} case to try")
    return "the globe, the models, the cases to try and the copilot's runs load"


def desk() -> str:
    """The demo decides one case of each kind, so an empty queue is a failure. The numbers come from
    Odoo and from the desk's database, with the caller's own token."""
    bearer = tools.token()
    stages = _get(f"{DESK_URL}/api/numbers", bearer=bearer).json()["stages"]
    payments = _get(f"{DESK_URL}/api/numbers/payments", bearer=bearer).json()["payments"]
    applications, stopped = stages["New"]["count"], payments["waiting"]
    empty = [name for name, n in (("application", applications), ("payment", stopped)) if not n]
    if empty:
        raise CheckFailed(f"no {' and no '.join(empty)} is waiting for a decision")
    return f"{applications} new applications and {stopped} payments wait"


def releases() -> str:
    """Argo CD runs what `main` says, and every application in the cluster is healthy."""
    found = _get(f"{PROMETHEUS_URL}/api/v1/query", query="argocd_app_info").json()["data"]["result"]
    if not found:
        raise CheckFailed("Prometheus has no Argo CD applications")
    behind = sorted(
        app["metric"].get("name", "?")
        for app in found
        if (app["metric"].get("sync_status"), app["metric"].get("health_status"))
        != ("Synced", "Healthy")
    )
    if behind:
        raise CheckFailed(f"not synced and healthy: {', '.join(behind)}")
    return f"{len(found)} applications synced and healthy"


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
    started = time.perf_counter()
    try:
        return _get(f"{BANKML_API_URL}/health", _COLD_START_TIMEOUT_S).json()["models"]
    except CheckFailed as exc:
        waited = time.perf_counter() - started
        if waited < _STARTING_S:
            raise
        raise CheckFailed(
            f"still starting after {waited:.0f} s. Azure may be slow to pull its image: run this "
            "again in a few minutes"
        ) from exc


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
    # Nexus waits 120 s for a prediction, which is less than a slow cold start takes.
    _served_models()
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


def ask_page() -> str:
    """The Ask page's own endpoint, which reaches Azure as Nexus and not as the caller."""
    answer = tools.ask_nexus("Where is Terraform state kept?")
    if answer.status != "answered":
        raise CheckFailed(f"{answer.status}: {answer.rejection or answer.answer}")
    return f"answered with {len(answer.sources)} sources"


def checks(backend: Backend, end_to_end: bool = False) -> list[tuple[str, Callable[[], str]]]:
    listed: list[tuple[str, Callable[[], str]]] = [
        ("Homelab", homelab),
        ("Alerts", alerts),
        ("Releases", releases),
        ("Sign-in", sign_in),
        ("Nexus", nexus),
        ("Nexus pages", nexus_pages),
        ("Desk", desk),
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
            ("Ask page", ask_page),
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
