"""BankML's models as the bank sees them: what is registered, what serves, how each version was
promoted, and what production monitoring says about it.

Read live from the same sources the rest of the lab uses, never copied: the MLflow registry on
docker-01 for versions, aliases and their evidence tags (mlops ADR-0019, ADR-0024), and Prometheus
for the gauges the monitoring jobs push (ADR-0021, ADR-0022). Nothing here writes to either.
"""

from __future__ import annotations

import asyncio
import json
import os
from collections import Counter
from dataclasses import dataclass, field

import httpx

from app.links import MLFLOW_URL
from app.prometheus import PROMETHEUS_URL
from app.services import BANKML_API_URL

# The registry's API over the LAN, reachable from the cluster. MLFLOW_URL is the browser's link.
MLFLOW_API_URL = os.environ.get("MLFLOW_API_URL", "http://192.168.1.115:5000")

# What each model decides, in the bank's terms. The registry names are `<domain>-champion`.
DOMAINS = {
    "credit": (
        "Credit Risk",
        (
            "Scores a loan application for the chance the applicant defaults. A flag sends the "
            "application to manual review."
        ),
    ),
    "fraud": (
        "Fraud Detection",
        (
            "Scores a card transaction for the chance it is fraud, from the card's last 30 days. "
            "A flag sends it to the fraud review queue."
        ),
    ),
}
_METRICS = ("pr_auc", "roc_auc", "recall_at_target_fpr", "expected_cost")
# The parts the data was split into, in time order (mlops/configs).
_GROUPS = ("train", "validation", "test")
_PERFORMANCE = ("measured", "n_labeled", "n_positive", "roc_auc", "test_roc_auc", "roc_auc_drop")


@dataclass
class ModelVersion:
    version: str
    aliases: list[str]
    created_ms: int
    model_type: str
    gate: str
    gate_reasons: list[str]
    promotion: str
    metrics: dict[str, float]
    description: str
    mlflow_url: str
    run_id: str


@dataclass
class Group:
    rows: int
    positive_rate: float


@dataclass
class Evidence:
    """What the training run of the production version recorded about its data and its test."""

    groups: dict[str, Group]
    # Test cases the model sends to a person at the threshold it serves with, and how many of the
    # real defaults or frauds were among them.
    reviewed: int
    caught: int
    missed: int


@dataclass
class Reasons:
    """How often each feature was among the strongest reasons, over the test cases the training
    run of the production version explained with SHAP."""

    cases: int
    # The strongest reasons recorded for each case.
    per_case: int
    counts: dict[str, int]


@dataclass
class Monitoring:
    performance: dict[str, float] = field(default_factory=dict)
    drift_detected: bool | None = None
    drift_last_run_s: float | None = None
    # How far each feature is from the training data: its PSI in the last drift check.
    feature_psi: dict[str, float] = field(default_factory=dict)


@dataclass
class Model:
    domain: str
    title: str
    purpose: str
    registered_name: str
    production_version: str | None
    versions: list[ModelVersion]
    monitoring: Monitoring
    evidence: Evidence | None = None
    reasons: Reasons | None = None
    # A scorecard's ranges per feature and what each does to the estimate, as the training run
    # logged them (mlops/src/bankml/evaluation/bins.py). None for any other kind of model.
    bins: dict[str, list[dict]] | None = None
    error: str | None = None


def _gate_reasons(raw: str) -> list[str]:
    try:
        reasons = json.loads(raw) if raw else []
    except json.JSONDecodeError:
        return [raw]
    return [str(r) for r in reasons] if isinstance(reasons, list) else [str(reasons)]


def _version(name: str, raw: dict) -> ModelVersion:
    tags = {t["key"]: t["value"] for t in raw.get("tags", [])}
    metrics = {}
    for key in _METRICS:
        try:
            metrics[key] = float(tags[f"test_{key}"])
        except (KeyError, ValueError):
            continue
    return ModelVersion(
        version=str(raw["version"]),
        aliases=sorted(raw.get("aliases", [])),
        created_ms=int(raw.get("creation_timestamp", 0)),
        model_type=tags.get("model_type", ""),
        gate=tags.get("gate", ""),
        gate_reasons=_gate_reasons(tags.get("gate_reasons", "")),
        promotion=tags.get("promotion", ""),
        metrics=metrics,
        description=raw.get("description", ""),
        mlflow_url=f"{MLFLOW_URL}/#/models/{name}/versions/{raw['version']}",
        run_id=raw.get("run_id", ""),
    )


async def _versions(client: httpx.AsyncClient, name: str) -> list[ModelVersion]:
    found, model = await asyncio.gather(
        client.get(
            f"{MLFLOW_API_URL}/api/2.0/mlflow/model-versions/search",
            params={"filter": f"name='{name}'", "max_results": 100},
        ),
        client.get(f"{MLFLOW_API_URL}/api/2.0/mlflow/registered-models/get", params={"name": name}),
    )
    found.raise_for_status()
    model.raise_for_status()
    # The version search leaves aliases out; the registered model lists them.
    aliases: dict[str, list[str]] = {}
    for alias in model.json()["registered_model"].get("aliases", []):
        aliases.setdefault(str(alias["version"]), []).append(alias["alias"])
    versions = [
        _version(name, {**raw, "aliases": aliases.get(str(raw["version"]), [])})
        for raw in found.json().get("model_versions", [])
    ]
    return sorted(versions, key=lambda v: int(v.version), reverse=True)


async def _gauges(client: httpx.AsyncClient, expr: str) -> list[dict]:
    response = await client.get(f"{PROMETHEUS_URL}/api/v1/query", params={"query": expr})
    response.raise_for_status()
    return response.json()["data"]["result"]


async def _monitoring(client: httpx.AsyncClient, domain: str, version: str) -> Monitoring:
    """The production version's own gauges only: after a promotion, the old version's values
    describe a model that no longer serves."""
    monitoring = Monitoring()
    names = "|".join(f"bankml_performance_{name}" for name in _PERFORMANCE)
    selector = f'{{__name__=~"{names}",domain="{domain}",model_version="{version}"}}'
    drift = f'bankml_drift_dataset_drift{{domain="{domain}"}}'
    drift_run = f'bankml_drift_last_run_timestamp_seconds{{domain="{domain}"}}'
    psi = f'bankml_drift_feature_psi{{domain="{domain}"}}'
    try:
        performance, drift_rows, drift_run_rows, psi_rows = await asyncio.gather(
            _gauges(client, selector),
            _gauges(client, drift),
            _gauges(client, drift_run),
            _gauges(client, psi),
        )
    except (httpx.HTTPError, KeyError):
        return monitoring
    for row in performance:
        name = row["metric"]["__name__"].removeprefix("bankml_performance_")
        monitoring.performance[name] = float(row["value"][1])
    if drift_rows:
        monitoring.drift_detected = float(drift_rows[0]["value"][1]) > 0
    if drift_run_rows:
        monitoring.drift_last_run_s = float(drift_run_rows[0]["value"][1])
    for row in psi_rows:
        monitoring.feature_psi[row["metric"]["feature"]] = float(row["value"][1])
    return monitoring


# A finished run never changes, so each is read once.
_evidence_cache: dict[str, Evidence] = {}


async def _evidence(client: httpx.AsyncClient, run_id: str) -> Evidence | None:
    if run_id in _evidence_cache:
        return _evidence_cache[run_id]
    try:
        response = await client.get(
            f"{MLFLOW_API_URL}/api/2.0/mlflow/runs/get", params={"run_id": run_id}
        )
        response.raise_for_status()
        metrics = {m["key"]: m["value"] for m in response.json()["run"]["data"]["metrics"]}
        evidence = Evidence(
            groups={
                name: Group(int(metrics[f"{name}_rows"]), float(metrics[f"{name}_positive_rate"]))
                for name in _GROUPS
            },
            reviewed=int(metrics["test_true_positive"] + metrics["test_false_positive"]),
            caught=int(metrics["test_true_positive"]),
            missed=int(metrics["test_false_negative"]),
        )
    except (httpx.HTTPError, KeyError, ValueError):
        return None
    _evidence_cache[run_id] = evidence
    return evidence


async def _artifact(client: httpx.AsyncClient, run_id: str, path: str):
    response = await client.get(
        f"{MLFLOW_API_URL}/get-artifact", params={"run_id": run_id, "path": path}
    )
    response.raise_for_status()
    return response.json()


_reasons_cache: dict[str, Reasons] = {}
_bins_cache: dict[str, dict[str, list[dict]]] = {}


async def _reasons(client: httpx.AsyncClient, run_id: str) -> Reasons | None:
    if run_id in _reasons_cache:
        return _reasons_cache[run_id]
    try:
        found = await _artifact(client, run_id, "reason_codes_sample.json")
        cases = [[c["feature"] for c in case["contributions"]] for case in found]
        reasons = Reasons(
            cases=len(cases),
            per_case=max(len(case) for case in cases),
            counts=dict(Counter(feature for case in cases for feature in case)),
        )
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        return None
    _reasons_cache[run_id] = reasons
    return reasons


async def _bins(client: httpx.AsyncClient, version: ModelVersion) -> dict[str, list[dict]] | None:
    if version.model_type != "scorecard":
        return None
    if version.run_id in _bins_cache:
        return _bins_cache[version.run_id]
    try:
        found = await _artifact(client, version.run_id, "feature_bins.json")
        bins = {name: feature["bins"] for name, feature in found["features"].items()}
    except (httpx.HTTPError, AttributeError, KeyError, TypeError, ValueError):
        return None
    _bins_cache[version.run_id] = bins
    return bins


async def _model(client: httpx.AsyncClient, domain: str) -> Model:
    title, purpose = DOMAINS[domain]
    name = f"{domain}-champion"
    try:
        versions = await _versions(client, name)
    except httpx.HTTPError as exc:
        return Model(domain, title, purpose, name, None, [], Monitoring(), error=str(exc))
    production = next((v for v in versions if "production" in v.aliases), None)
    if production is None:
        return Model(domain, title, purpose, name, None, versions, Monitoring())
    monitoring, evidence, reasons, bins = await asyncio.gather(
        _monitoring(client, domain, production.version),
        _evidence(client, production.run_id),
        _reasons(client, production.run_id),
        _bins(client, production),
    )
    return Model(
        domain,
        title,
        purpose,
        name,
        production.version,
        versions,
        monitoring,
        evidence=evidence,
        reasons=reasons,
        bins=bins,
    )


async def get_models() -> list[Model]:
    async with httpx.AsyncClient(timeout=5.0) as client:
        return list(await asyncio.gather(*(_model(client, domain) for domain in DOMAINS)))


# The test bench (mlops ADR-0025). The examples are real held-out requests with their outcome,
# published to the private `replay` container on docker-01. Each domain's file is read through its
# own read-only SAS URL, so Nexus holds no account key and can read nothing else.
# The `nexus` client key (mlops ADR-0017). Never sent to the browser.
_API_KEY = os.environ.get("BANKML_API_KEY", "")
_PREDICT_TIMEOUT_S = 120.0
# One look at whether the API is awake. The page asks again until it is.
_READY_TIMEOUT_S = 8.0
# One model call, after the API is already warm from the prediction it explains.
_EXPLAIN_TIMEOUT_S = 60.0
_EXAMPLES_TTL_S = 3600.0
_examples_cache: dict[str, tuple[float, dict]] = {}


class TestBenchError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _reason(exc: httpx.HTTPError) -> str:
    """A timeout has no text of its own. Other errors may carry a URL, and one of the URLs read here
    is signed, so only their kind is given."""
    if isinstance(exc, httpx.TimeoutException):
        return "it took too long"
    if isinstance(exc, httpx.HTTPStatusError):
        return f"HTTP {exc.response.status_code}"
    return type(exc).__name__


def _examples_url(domain: str) -> str:
    return os.environ.get(f"BANKML_EXAMPLES_URL_{domain.upper()}", "")


def _whole(digits: str) -> int | str:
    """A browser rounds whole numbers above 2**53, and a card number is longer. The BankML API
    accepts one written as text."""
    value = int(digits)
    return digits if abs(value) > 2**53 else value


async def get_examples(domain: str) -> dict:
    """`{domain, id_field, examples: [{id, outcome, request}]}`, cached for an hour."""
    if domain not in DOMAINS:
        raise TestBenchError(404, f"unknown domain {domain!r}")
    url = _examples_url(domain)
    if not url:
        raise TestBenchError(503, f"no examples configured for {domain}")
    cached = _examples_cache.get(domain)
    now = asyncio.get_running_loop().time()
    if cached and now - cached[0] < _EXAMPLES_TTL_S:
        return cached[1]
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            response = await client.get(url)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise TestBenchError(
                502, f"could not read the {domain} examples ({_reason(exc)})"
            ) from exc
    examples = json.loads(response.text, parse_int=_whole)
    _examples_cache[domain] = (now, examples)
    return examples


async def ready() -> bool:
    """Whether the BankML API is awake. It scales to zero, and any request starts it: a request
    given up on here still does. Starting takes from under one minute to over two, most of it
    pulling the image, so the page waits on this and only then sends a case."""
    async with httpx.AsyncClient(timeout=_READY_TIMEOUT_S) as client:
        try:
            return (await client.get(f"{BANKML_API_URL}/health")).status_code == 200
        except httpx.HTTPError:
            return False


async def predict(domain: str, request: dict) -> dict:
    """Send one request to the production model as test traffic, which drift and performance
    skip. The API's own validation decides what is acceptable; its 422 detail is passed on."""
    if domain not in DOMAINS:
        raise TestBenchError(404, f"unknown domain {domain!r}")
    if not _API_KEY:
        raise TestBenchError(503, "no BankML API key configured")
    async with httpx.AsyncClient(timeout=_PREDICT_TIMEOUT_S) as client:
        try:
            response = await client.post(
                f"{BANKML_API_URL}/predict/{domain}",
                json=request,
                headers={"Authorization": f"Bearer {_API_KEY}", "X-Traffic-Source": "test"},
            )
        except httpx.HTTPError as exc:
            raise TestBenchError(502, f"the BankML API did not answer ({_reason(exc)})") from exc
    if response.status_code != 200:
        try:
            detail = response.json().get("detail", response.text)
        except ValueError:
            detail = response.text
        raise TestBenchError(response.status_code, str(detail))
    return response.json()


async def explain(domain: str, prediction: dict) -> dict:
    """A plain-language draft for a prediction this API returned (mlops ADR-0029). The BankML API
    decides what it accepts; its 422, 502 and 503 details are passed on. Reviewing the draft is
    not proxied: that is a person's action."""
    if domain not in DOMAINS:
        raise TestBenchError(404, f"unknown domain {domain!r}")
    if not _API_KEY:
        raise TestBenchError(503, "no BankML API key configured")
    async with httpx.AsyncClient(timeout=_EXPLAIN_TIMEOUT_S) as client:
        try:
            response = await client.post(
                f"{BANKML_API_URL}/explain/{domain}",
                json=prediction,
                headers={"Authorization": f"Bearer {_API_KEY}"},
            )
        except httpx.HTTPError as exc:
            raise TestBenchError(502, f"the BankML API did not answer ({_reason(exc)})") from exc
    if response.status_code != 200:
        try:
            detail = response.json().get("detail", response.text)
        except ValueError:
            detail = response.text
        raise TestBenchError(response.status_code, str(detail))
    return response.json()
