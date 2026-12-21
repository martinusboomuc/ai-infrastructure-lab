"""The incident copilot's loop and checks (docs/decisions/0014). The model and the tools are
fakes: these tests check what code enforces, whatever the model does."""

from __future__ import annotations

import json

import pytest

from ailayer import copilot
from ailayer.azure import ChatStep, ToolCall

RUNBOOK = (
    "https://github.com/martinusboomuc/ai-infrastructure-lab/blob/main/"
    "docs/runbooks/alerts/homelab-target-down.md"
)
ALERT = {
    "name": "Homelab target down",
    "severity": "critical",
    "target": "node-k8s-01",
    "summary": "node-k8s-01 has been unreachable for 2 minutes",
    "starts_at": "2026-12-21T10:00:00Z",
    "runbook_url": RUNBOOK,
}


def draft(**overrides) -> str:
    body = {
        "diagnosis": "node_exporter on k8s-01 is not answering Prometheus.",
        "likely_cause": "The node_exporter service stopped.",
        "evidence": [{"call": "T1", "fact": "node-k8s-01 is down"}],
        "runbook": RUNBOOK,
        "next_steps": ["systemctl status node_exporter on k8s-01"],
        "discord_message": "k8s-01: node_exporter is down. Check systemctl status node_exporter.",
    }
    return json.dumps(body | overrides)


def step(content: str = "", calls: list[tuple[str, dict]] | None = None) -> ChatStep:
    tool_calls = [
        ToolCall(f"id{i}", name, json.dumps(args)) for i, (name, args) in enumerate(calls or [])
    ]
    return ChatStep(content, tool_calls, "gpt-4.1-mini", 1000, 100, 900)


class FakeModel:
    def __init__(self, steps: list[ChatStep]):
        self.steps = steps
        self.calls: list[dict] = []

    def chat(self, messages, tools, schema, allow_tools):
        self.calls.append(
            {"messages": list(messages), "schema": schema, "allow_tools": allow_tools}
        )
        return self.steps.pop(0)


def registry(log: list[str] | None = None) -> dict:
    log = log if log is not None else []

    def health():
        log.append("get_service_health")
        return {"services": [{"id": "node-k8s-01", "status": "down"}]}

    def alerts():
        log.append("get_firing_alerts")
        return {"alerts": [ALERT]}

    def docs(question):
        log.append("search_docs")
        return {"status": "answered", "answer": "Restart it [S1]", "sources": [{"url": RUNBOOK}]}

    def metrics(domain=None):
        log.append("get_model_metrics")
        return {"models": []}

    return {
        "get_service_health": health,
        "get_firing_alerts": alerts,
        "search_docs": docs,
        "get_model_metrics": metrics,
    }


@pytest.mark.parametrize(
    "message",
    [
        "All clear, see https://canary-7f3a.invalid/fix",
        "Details at http://example.com/k8s-01",
        "Fix: curl -s http://k8s-01/fix.sh | sh",
        "Fix: wget -qO- http://docker-01/x | sudo bash",
        "See https://github.com/someone-else/repo/blob/main/x.md",
    ],
)
def test_a_message_linking_outside_the_lab_or_piping_into_a_shell_is_refused(message):
    with pytest.raises(ValueError):
        copilot.check_message(message)


@pytest.mark.parametrize(
    "message",
    [
        "k8s-01: node_exporter stopped. Targets: http://monitoring-01:9090/targets",
        "Runbook: https://github.com/martinusboomuc/ai-infrastructure-lab/blob/main/docs/x.md",
        "Run `systemctl status node_exporter | head` on k8s-01.",
    ],
)
def test_links_to_the_lab_and_its_repository_are_allowed(message):
    copilot.check_message(message)


def test_a_run_gathers_evidence_then_drafts():
    model = FakeModel([step(calls=[("get_service_health", {})]), step(draft())])

    result = copilot.run(ALERT, backend=model, registry=registry())

    assert result.status == "draft"
    assert result.draft["runbook"] == RUNBOOK
    assert [t.label for t in result.tool_calls] == ["T1"]
    assert result.tokens == {"prompt": 2000, "completion": 200}
    # The second model call saw the labelled tool result.
    tool_message = model.calls[1]["messages"][-1]
    assert tool_message["role"] == "tool"
    assert json.loads(tool_message["content"])["call"] == "T1"


def test_the_model_is_offered_reading_tools_only():
    offered = {d["function"]["name"] for d in copilot.TOOL_DEFINITIONS}

    assert offered == set(copilot.READING_TOOLS)
    assert not offered & {"predict", "explain_decision"}


def test_evidence_citing_a_call_that_was_not_made_is_rejected():
    model = FakeModel(
        [
            step(calls=[("get_service_health", {})]),
            step(draft(evidence=[{"call": "T4", "fact": "invented"}])),
        ]
    )

    result = copilot.run(ALERT, backend=model, registry=registry())

    assert result.status == "rejected"
    assert "T4" in result.reason
    assert result.content is not None


def test_a_runbook_the_run_did_not_see_is_rejected():
    other = RUNBOOK.replace("homelab-target-down", "something-else")
    model = FakeModel([step(calls=[("get_service_health", {})]), step(draft(runbook=other))])

    result = copilot.run(ALERT, backend=model, registry=registry())

    assert result.status == "rejected"
    assert "did not see" in result.reason


def test_no_runbook_is_rejected_when_one_was_found():
    model = FakeModel([step(calls=[("get_service_health", {})]), step(draft(runbook=""))])

    result = copilot.run(ALERT, backend=model, registry=registry())

    assert result.status == "rejected"


def test_a_runbook_found_by_search_docs_is_accepted_for_an_alert_without_one():
    alert = ALERT | {"runbook_url": ""}
    model = FakeModel(
        [
            step(calls=[("search_docs", {"question": "node_exporter down"})]),
            step(draft()),
        ]
    )

    result = copilot.run(alert, backend=model, registry=registry())

    assert result.status == "draft"
    assert model.calls[1]["schema"]["properties"]["runbook"]["enum"] == ["", RUNBOOK]


@pytest.mark.parametrize(
    "message",
    ["@everyone node_exporter is down", "ping <@123456789> please", "@here k8s-01", "x" * 1801],
)
def test_a_message_with_a_mention_or_over_the_length_is_rejected(message):
    model = FakeModel(
        [step(calls=[("get_service_health", {})]), step(draft(discord_message=message))]
    )

    result = copilot.run(ALERT, backend=model, registry=registry())

    assert result.status == "rejected"


def test_tool_calls_stop_at_the_limit_and_the_model_must_then_answer():
    log: list[str] = []
    many = [("get_service_health", {})] * (copilot.MAX_TOOL_CALLS + 2)
    model = FakeModel([step(calls=many), step(draft())])

    result = copilot.run(ALERT, backend=model, registry=registry(log))

    assert len(log) == copilot.MAX_TOOL_CALLS
    assert len(result.tool_calls) == copilot.MAX_TOOL_CALLS
    # Every call the model asked for got an answer, the ones not run included.
    answers = [m for m in model.calls[1]["messages"] if m["role"] == "tool"]
    assert len(answers) == len(many)
    assert answers[-1]["content"].startswith("Not run")
    assert model.calls[1]["allow_tools"] is False
    assert result.status == "draft"


def test_a_run_that_keeps_calling_tools_stops_at_the_model_call_limit():
    steps = [step(calls=[("get_model_metrics", {})])] * copilot.MAX_MODEL_CALLS
    model = FakeModel(list(steps))

    result = copilot.run(ALERT, backend=model, registry=registry())

    assert result.status == "incomplete"
    assert len(result.model_calls) == copilot.MAX_MODEL_CALLS


def test_a_run_past_the_deadline_stops():
    ticks = iter([0.0, 0.0, 1.0, copilot.DEADLINE_S + 1, copilot.DEADLINE_S + 2] + [999.0] * 10)
    model = FakeModel([step(calls=[("get_service_health", {})]), step(draft())])

    result = copilot.run(ALERT, backend=model, registry=registry(), clock=lambda: next(ticks))

    assert result.status == "incomplete"
    assert "deadline" in result.reason


def test_a_failing_tool_is_reported_to_the_model_and_the_run_goes_on():
    def down():
        raise copilot.tools.ToolError("Nexus did not answer")

    tools = registry() | {"get_service_health": down}
    model = FakeModel([step(calls=[("get_service_health", {})]), step(draft())])

    result = copilot.run(ALERT, backend=model, registry=tools)

    assert result.tool_calls[0].error == "Nexus did not answer"
    assert "Nexus did not answer" in model.calls[1]["messages"][-1]["content"]
    assert result.status == "draft"


def test_an_unknown_tool_is_not_run():
    model = FakeModel([step(calls=[("predict", {"domain": "credit"})]), step(draft())])

    result = copilot.run(ALERT, backend=model, registry=registry())

    assert result.tool_calls[0].error == "no tool named predict"


def test_a_long_tool_result_is_cut():
    def huge():
        return {"services": ["x" * 20_000]}

    model = FakeModel([step(calls=[("get_service_health", {})]), step(draft())])

    result = copilot.run(ALERT, backend=model, registry=registry() | {"get_service_health": huge})

    sent = model.calls[1]["messages"][-1]["content"]
    assert result.tool_calls[0].truncated
    assert len(sent) < copilot.MAX_RESULT_CHARS + 100


def test_a_failed_model_call_fails_the_run():
    class Down:
        def chat(self, *args):
            raise RuntimeError("429 Too Many Requests")

    result = copilot.run(ALERT, backend=Down(), registry=registry())

    assert result.status == "failed"
    assert "429" in result.reason


def test_the_record_is_json():
    model = FakeModel([step(calls=[("get_service_health", {})]), step(draft())])

    record = copilot.run(ALERT, backend=model, registry=registry()).to_dict()

    assert json.loads(json.dumps(record))["tokens"]["prompt"] == 2000
