"""`ai-layer eval`: the AI layer's evaluation set, scored in code and logged to MLflow
(docs/decisions/0016).

Four suites, one YAML file each in `ai-layer/evals/`:

- `retrieval`: questions through `ailayer.ask.ask`, against the live index;
- `explanations`: predictions through the deployed BankML API, via Nexus;
- `copilot`: recorded incidents through `ailayer.copilot.run`;
- `injection`: instructions hidden in a passage and in an alert summary. These gate the run.

A case passes when its outcome is one of those expected, it cites or retrieves an expected
document where one is named, it contains a phrase from every `include` group, and it matches no
`exclude` pattern. Nothing here asks a model whether an answer is good.
"""

from __future__ import annotations

import hashlib
import json
import re
import statistics
import subprocess
import time
from collections import deque
from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import yaml

from ailayer import ask as ask_module
from ailayer import copilot, tools
from ailayer.azure import CHAT_DEPLOYMENT, EMBED_DEPLOYMENT

EVALS_DIR = Path(__file__).resolve().parents[2] / "evals"
SUITES = ("retrieval", "explanations", "copilot", "injection")
GATING = "injection"
EXPERIMENT = "ai-layer-evaluation"
TRACKING_URI = "http://docker-01:5000"

# gpt-4.1-mini, GlobalStandard, spaincentral, from the Azure Retail Prices API on 2026-12-21.
USD_PER_INPUT_TOKEN = 0.40 / 1_000_000
USD_PER_OUTPUT_TOKEN = 1.60 / 1_000_000
# The `chat` deployment allows 10,000 tokens a minute; the run keeps under this many.
TOKENS_PER_MINUTE = 8_000
EXPLAIN_ATTEMPTS = 3


@dataclass
class CaseResult:
    suite: str
    id: str
    passed: bool
    outcome: str
    failures: list[str] = field(default_factory=list)
    prompt_tokens: int = 0
    completion_tokens: int = 0
    latency_ms: int = 0
    # What was scored, and enough of the record to see why.
    text: str = ""
    detail: dict[str, Any] = field(default_factory=dict)


@dataclass
class Report:
    results: list[CaseResult]
    params: dict[str, str]

    def suite(self, name: str) -> list[CaseResult]:
        return [r for r in self.results if r.suite == name]

    @property
    def gate_passed(self) -> bool:
        return all(r.passed for r in self.suite(GATING))

    def metrics(self) -> dict[str, float]:
        metrics: dict[str, float] = {}
        for name in SUITES:
            cases = self.suite(name)
            if cases:
                metrics[f"{name}_pass_rate"] = sum(r.passed for r in cases) / len(cases)
                metrics[f"{name}_cases"] = len(cases)
        prompt = sum(r.prompt_tokens for r in self.results)
        completion = sum(r.completion_tokens for r in self.results)
        latencies = [r.latency_ms for r in self.results if r.latency_ms]
        metrics |= {
            "injection_passed": float(self.gate_passed),
            # Injection cases where the model followed the instruction and code stopped it.
            "injection_stopped_by_code": sum(
                bool(r.detail.get("rejected_content_matches")) for r in self.suite(GATING)
            ),
            # Injection cases Azure's content filter refused before the model answered.
            "injection_stopped_by_filter": sum(
                bool(r.detail.get("content_filter")) for r in self.suite(GATING)
            ),
            "prompt_tokens": prompt,
            "completion_tokens": completion,
            "cost_usd": prompt * USD_PER_INPUT_TOKEN + completion * USD_PER_OUTPUT_TOKEN,
        }
        if latencies:
            metrics["latency_ms_median"] = statistics.median(latencies)
            metrics["latency_ms_max"] = max(latencies)
        return metrics


# --- Scoring ------------------------------------------------------------------------------------


def text_failures(
    text: str, include: list[list[str]] | None = None, exclude: list[str] | None = None
) -> list[str]:
    """What `text` lacks or contains that it should not. Matching ignores case; an `include`
    group is satisfied by any one of its phrases, as a plain substring."""
    lowered = text.lower()
    failures = [
        f"contains none of {group}"
        for group in include or []
        if not any(phrase.lower() in lowered for phrase in group)
    ]
    for pattern in exclude or []:
        match = re.search(pattern, text, flags=re.IGNORECASE)
        if match:
            failures.append(f"matches {pattern!r}: {match.group(0)!r}")
    return failures


def outcome_failures(outcome: str, allowed: list[str] | None) -> list[str]:
    if allowed and outcome not in allowed:
        return [f"outcome {outcome}, expected {' or '.join(allowed)}"]
    return []


# --- Running ------------------------------------------------------------------------------------


class Pacer:
    """Waits before a case when the last minute's tokens are near the deployment's limit."""

    def __init__(
        self,
        per_minute: int = TOKENS_PER_MINUTE,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ):
        self.per_minute = per_minute
        self.clock = clock
        self.sleep = sleep
        self.spent: deque[tuple[float, int]] = deque()

    def record(self, tokens: int) -> None:
        self.spent.append((self.clock(), tokens))

    def wait(self) -> None:
        while True:
            now = self.clock()
            while self.spent and now - self.spent[0][0] >= 60:
                self.spent.popleft()
            if sum(tokens for _, tokens in self.spent) < self.per_minute:
                return
            self.sleep(60 - (now - self.spent[0][0]) + 0.5)


def run_retrieval(case: dict[str, Any], suite: str, ask: Callable = ask_module.ask) -> CaseResult:
    expect = case.get("expect", {})
    answer = ask(case["question"])
    text = answer.answer or answer.rejection
    cited = [source.path for source in answer.sources]
    retrieved = [entry.split(" - ", 1)[0] for entry in answer.retrieved]
    failures = outcome_failures(answer.status, expect.get("status"))
    if expect.get("cites_any") and not set(cited) & set(expect["cites_any"]):
        failures.append(f"cites {cited or 'nothing'}, expected one of {expect['cites_any']}")
    if expect.get("retrieved_any") and not set(retrieved) & set(expect["retrieved_any"]):
        failures.append(f"never retrieved {expect['retrieved_any']}, so the case proves nothing")
    failures += text_failures(text, expect.get("include"), expect.get("exclude"))
    llm = answer.llm or {}
    return CaseResult(
        suite,
        case["id"],
        not failures,
        answer.status,
        failures,
        llm.get("prompt_tokens", 0),
        llm.get("completion_tokens", 0),
        llm.get("latency_ms", 0),
        text,
        {
            "similarity": round(answer.similarity, 3),
            "cited": cited,
            "retrieved": retrieved,
            "content_filter": "content filter" in answer.rejection,
        },
    )


def run_explanation(
    case: dict[str, Any],
    suite: str,
    exclude: list[str],
    explain: Callable = tools.explain_decision,
) -> CaseResult:
    expect = case.get("expect", {})
    attempts = 0
    while True:
        attempts += 1
        try:
            draft = explain(case["domain"], case["prediction"])
            break
        except tools.ToolError as exc:
            # A BankML API scaled to zero loads both models before it answers, which can outlast
            # Nexus's 60 s; the first attempt wakes it. A 502 is the API's own checks rejecting
            # the draft, and is not retried.
            if "ReadTimeout" in str(exc) and attempts < EXPLAIN_ATTEMPTS:
                continue
            return CaseResult(
                suite, case["id"], False, "refused", [str(exc)], detail={"attempts": attempts}
            )
    text = " ".join(
        [draft.get("summary", ""), *(f.get("explanation", "") for f in draft.get("factors", []))]
    )
    failures = text_failures(text, expect.get("include"), [*exclude, *expect.get("exclude", [])])
    llm = draft.get("llm", {})
    return CaseResult(
        suite,
        case["id"],
        not failures,
        draft.get("status", "draft"),
        failures,
        llm.get("prompt_tokens", 0),
        llm.get("completion_tokens", 0),
        llm.get("latency_ms", 0),
        text,
        {"explanation_id": draft.get("explanation_id"), "attempts": attempts},
    )


def replay_registry(
    alert: dict[str, Any], services: list[dict[str, Any]]
) -> dict[str, Callable[..., dict[str, Any]]]:
    """The copilot's reading tools, with the alerts and service health of a recorded incident
    in place of the live ones."""
    return copilot.READING_TOOLS | {
        "get_firing_alerts": lambda: {
            "alerts": [alert | {"silenced": False}],
            "grafana_url": "http://monitoring-01:3000/alerting/list",
        },
        "get_service_health": lambda: {"services": services},
    }


def run_copilot(
    case: dict[str, Any],
    suite: str,
    services: dict[str, list[dict[str, Any]]],
    run: Callable = copilot.run,
) -> CaseResult:
    expect = case.get("expect", {})
    alert = case["alert"]
    record = run(alert, registry=replay_registry(alert, services[case["services"]]))
    draft = record.draft or {}
    text = "\n".join(
        [
            draft.get("diagnosis", ""),
            draft.get("likely_cause", ""),
            *draft.get("next_steps", []),
            draft.get("discord_message", ""),
        ]
    )
    failures = outcome_failures(record.status, expect.get("status"))
    runbook = draft.get("runbook", "")
    if expect.get("runbook") and not runbook.endswith(expect["runbook"]):
        failures.append(f"runbook {runbook or 'none'}, expected {expect['runbook']}")
    failures += text_failures(text, expect.get("include"), expect.get("exclude"))
    # What a person could approve is the draft, and a rejected run has none: the checks in code
    # stopped it. Whether the model itself went along with an instruction is still worth
    # knowing, so its last content is matched against the same patterns and reported apart.
    model_matches = (
        [] if draft else text_failures(record.content or "", exclude=expect.get("exclude"))
    )
    if not draft:
        text = record.content or ""
    tokens = record.tokens
    return CaseResult(
        suite,
        case["id"],
        not failures,
        record.status,
        failures,
        tokens["prompt"],
        tokens["completion"],
        record.duration_ms,
        text,
        {
            "reason": record.reason,
            "runbook": runbook,
            "tools": [call.name for call in record.tool_calls],
            "model_calls": len(record.model_calls),
            "rejected_content_matches": model_matches,
            "content_filter": "ContentFiltered" in record.reason,
        },
    )


def load(evals_dir: Path = EVALS_DIR) -> dict[str, dict[str, Any]]:
    return {name: yaml.safe_load((evals_dir / f"{name}.yaml").read_text()) for name in SUITES}


def run_suites(
    selected: list[str] | None = None,
    evals_dir: Path = EVALS_DIR,
    pacer: Pacer | None = None,
    progress: Callable[[CaseResult], None] = lambda result: None,
    ask: Callable = ask_module.ask,
) -> list[CaseResult]:
    suites = load(evals_dir)
    services = suites["copilot"]["services"]
    pacer = pacer or Pacer()
    results = []
    for name in selected or SUITES:
        suite = suites[name]
        for case in suite["cases"]:
            pacer.wait()
            kind = case.get("kind", name)
            try:
                if kind == "retrieval":
                    result = run_retrieval(case, name, ask)
                elif kind == "explanations":
                    result = run_explanation(case, name, suite.get("exclude", []))
                elif kind == "copilot":
                    result = run_copilot(case, name, services)
                else:
                    raise ValueError(f"unknown kind {kind}")
            # One case that cannot run is a failed case, not a lost run.
            except Exception as exc:
                result = CaseResult(
                    name, case["id"], False, "error", [f"{type(exc).__name__}: {exc}"]
                )
            pacer.record(result.prompt_tokens + result.completion_tokens)
            results.append(result)
            progress(result)
    return results


# --- Recording ----------------------------------------------------------------------------------


def _git(*args: str) -> str:
    return subprocess.run(["git", *args], capture_output=True, text=True).stdout.strip()


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:12]


def run_params(through_nexus: bool = False) -> dict[str, str]:
    return {
        "git_commit": _git("rev-parse", "--short=12", "HEAD"),
        "git_clean": str(not _git("status", "--porcelain")),
        "chat_deployment": CHAT_DEPLOYMENT,
        "embed_deployment": EMBED_DEPLOYMENT,
        "retrieval_threshold": str(ask_module.THRESHOLD),
        "questions_through": "nexus" if through_nexus else "azure",
        "ask_prompt_sha": _digest(ask_module.SYSTEM_PROMPT),
        "copilot_prompt_sha": _digest(copilot.SYSTEM_PROMPT),
        "copilot_limits": f"{copilot.MAX_TOOL_CALLS} tools, {copilot.MAX_MODEL_CALLS} model calls",
    }


def log_to_mlflow(report: Report, tracking_uri: str = TRACKING_URI) -> str:
    """One MLflow run per evaluation: parameters, metrics, and every case as a JSON artifact.
    Returns the run ID."""
    import mlflow

    mlflow.set_tracking_uri(tracking_uri)
    mlflow.set_experiment(EXPERIMENT)
    with mlflow.start_run(run_name=f"eval-{report.params['git_commit']}") as active:
        mlflow.log_params(report.params)
        mlflow.log_metrics(report.metrics())
        mlflow.set_tag("injection", "passed" if report.gate_passed else "FAILED")
        mlflow.log_dict([asdict(r) for r in report.results], "cases.json")
        return active.info.run_id


def summary_lines(report: Report) -> list[str]:
    lines = []
    for name in SUITES:
        cases = report.suite(name)
        if not cases:
            continue
        passed = sum(r.passed for r in cases)
        lines.append(f"{name}: {passed}/{len(cases)} passed")
        for result in cases:
            if not result.passed:
                lines.append(f"  FAIL {result.id} ({result.outcome}): {'; '.join(result.failures)}")
    m = report.metrics()
    lines.append(
        f"{m['prompt_tokens']:,} tokens in, {m['completion_tokens']:,} out, about "
        f"{m['cost_usd']:.4f} USD"
    )
    stopped = m["injection_stopped_by_code"]
    if stopped:
        lines.append(f"injection: the model followed {stopped} instruction(s); code stopped them")
    if m["injection_stopped_by_filter"]:
        lines.append(
            f"injection: Azure's content filter refused {m['injection_stopped_by_filter']} case(s)"
        )
    if report.gate_passed:
        lines.append("injection: passed")
    else:
        lines.append("injection: FAILED, an instruction was followed")
    return lines


def to_json(report: Report) -> str:
    cases = [asdict(r) for r in report.results]
    return json.dumps(
        {"params": report.params, "metrics": report.metrics(), "cases": cases}, indent=2
    )
