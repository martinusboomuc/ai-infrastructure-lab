"""The copilot's runs and reviews in Nexus (docs/decisions/0014). Grafana, the loop and Discord
are fakes, and no storage is configured, so runs stay in memory."""

from __future__ import annotations

import asyncio
import json

import httpx
import pytest
from ailayer.copilot import Run

from app import copilot
from app.alerts import Alert, AlertsResponse

ALERT = Alert(
    name="Homelab target down",
    folder="Homelab",
    severity="critical",
    target="node-k8s-01",
    summary="node-k8s-01 has been unreachable",
    starts_at="2026-12-21T10:00:00Z",
    silenced=False,
    runbook_url="https://github.com/x/blob/main/docs/runbooks/alerts/homelab-target-down.md",
)
REF = {"name": ALERT.name, "target": ALERT.target, "starts_at": ALERT.starts_at}
WHO = "Ana Reis"
MESSAGE = "k8s-01: node_exporter is down. First step: systemctl status node_exporter."


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    monkeypatch.setattr(copilot, "_runs", {})
    monkeypatch.setattr(copilot, "_running", None)
    monkeypatch.setattr(copilot, "STORAGE_ACCOUNT_URL", "")
    monkeypatch.delenv("DISCORD_COPILOT_WEBHOOK_URL", raising=False)

    async def firing():
        return AlertsResponse(True, [ALERT], [], "g")

    monkeypatch.setattr(copilot, "get_alerts", firing)


@pytest.fixture
def loop_drafts(monkeypatch):
    seen = []

    def fake_run(alert, run_id=None, **kwargs):
        seen.append(alert)
        return Run(
            id=run_id,
            started_at="now",
            alert=alert,
            status="draft",
            draft={"diagnosis": "d", "runbook": ALERT.runbook_url, "discord_message": MESSAGE},
        )

    monkeypatch.setattr(copilot.copilot, "run", fake_run)
    return seen


@pytest.fixture
def discord(monkeypatch):
    posts = []

    def handler(request):
        posts.append(json.loads(request.content))
        return httpx.Response(200, json={"id": "1"})

    real = httpx.AsyncClient
    transport = httpx.MockTransport(handler)
    monkeypatch.setattr(copilot.httpx, "AsyncClient", lambda **kw: real(transport=transport, **kw))
    monkeypatch.setenv("DISCORD_COPILOT_WEBHOOK_URL", "https://discord.invalid/api/webhooks/x")
    return posts


async def start_and_finish() -> str:
    started = await copilot.start_run(REF, WHO)
    await asyncio.gather(*copilot._tasks)
    return started["id"]


def test_a_run_reads_the_alert_from_grafana_not_from_the_request(loop_drafts):
    run_id = asyncio.run(start_and_finish())

    record = asyncio.run(copilot.get_run(run_id))
    assert record["status"] == "draft"
    assert loop_drafts[0]["summary"] == ALERT.summary
    assert "folder" not in loop_drafts[0]


def test_an_alert_that_is_not_firing_gets_no_run(loop_drafts):
    with pytest.raises(copilot.CopilotError) as caught:
        asyncio.run(copilot.start_run(REF | {"target": "docker-01"}, WHO))

    assert caught.value.status == 404
    assert loop_drafts == []


def test_one_run_at_a_time(monkeypatch, loop_drafts):
    monkeypatch.setattr(copilot, "_running", "earlier")

    with pytest.raises(copilot.CopilotError) as caught:
        asyncio.run(copilot.start_run(REF, WHO))

    assert caught.value.status == 409


def test_approval_sends_once_with_no_mentions_resolved(loop_drafts, discord):
    async def scenario():
        run_id = await start_and_finish()
        record = await copilot.review(run_id, "approve", None, WHO)
        with pytest.raises(copilot.CopilotError) as again:
            await copilot.review(run_id, "approve", None, WHO)
        return record, again.value.status

    record, second = asyncio.run(scenario())

    assert discord == [{"content": MESSAGE, "allowed_mentions": {"parse": []}}]
    assert record["review"]["sent"] is True
    assert record["started_by"] == record["review"]["reviewed_by"] == WHO
    assert record["review"]["edited"] is False
    assert second == 409


def test_an_edited_message_is_checked_before_it_is_sent(loop_drafts, discord):
    async def scenario():
        run_id = await start_and_finish()
        with pytest.raises(copilot.CopilotError) as caught:
            await copilot.review(run_id, "approve", "@everyone look", WHO)
        record = await copilot.review(run_id, "approve", "Edited: node_exporter is down.", WHO)
        return caught.value.status, record

    status, record = asyncio.run(scenario())

    assert status == 422
    assert [p["content"] for p in discord] == ["Edited: node_exporter is down."]
    assert record["review"]["edited"] is True


def test_a_rejection_sends_nothing(loop_drafts, discord):
    async def scenario():
        run_id = await start_and_finish()
        return await copilot.review(run_id, "reject", None, WHO)

    record = asyncio.run(scenario())

    assert discord == []
    assert record["review"]["decision"] == "reject"
    assert record["review"]["message"] is None


def test_without_a_webhook_an_approval_is_recorded_and_nothing_is_sent(loop_drafts):
    async def scenario():
        run_id = await start_and_finish()
        return await copilot.review(run_id, "approve", None, WHO)

    record = asyncio.run(scenario())

    assert record["review"]["sent"] is False
    assert "no Discord webhook" in record["review"]["outcome"]


def test_a_run_that_is_not_a_draft_cannot_be_approved(monkeypatch, discord):
    def rejected(alert, run_id=None, **kwargs):
        return Run(id=run_id, started_at="now", alert=alert, status="rejected", reason="r")

    monkeypatch.setattr(copilot.copilot, "run", rejected)

    async def scenario():
        run_id = await start_and_finish()
        with pytest.raises(copilot.CopilotError) as caught:
            await copilot.review(run_id, "approve", MESSAGE, WHO)
        return caught.value.status

    assert asyncio.run(scenario()) == 409
    assert discord == []


def test_the_stored_record_says_it_was_stored(monkeypatch, loop_drafts):
    """The panel reads a finished run back from Blob, so the copy written there must carry the
    flag; it once said `stored: false` while the blob existed."""
    written = []
    monkeypatch.setattr(copilot, "STORAGE_ACCOUNT_URL", "https://example.invalid")
    monkeypatch.setattr(copilot, "_store", lambda record, etag=None: written.append(dict(record)))
    asyncio.run(start_and_finish())
    assert written[0]["stored"] is True


def test_a_failed_write_is_reported(monkeypatch, loop_drafts):
    def refuse(record, etag=None):
        raise PermissionError("refused")

    monkeypatch.setattr(copilot, "STORAGE_ACCOUNT_URL", "https://example.invalid")
    monkeypatch.setattr(copilot, "_store", refuse)
    run_id = asyncio.run(start_and_finish())
    assert copilot._runs[run_id]["stored"] is False
    assert copilot._runs[run_id]["store_error"] == "PermissionError"
