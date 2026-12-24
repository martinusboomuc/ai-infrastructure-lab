"""The incident copilot (docs/decisions/0014): a person asks for a diagnosis of a firing alert,
`ailayer.copilot` drafts one with the lab's reading tools, and the person approves, edits or
rejects the Discord message. Only an approval sends it, once.

The loop runs in a worker thread, one run at a time: it calls the tools, which come back to this
backend over HTTP, and Foundry, which allows 10,000 tokens a minute. Each run is one JSON record
in the `copilot` Blob container, written with the pod's workload identity (docs/decisions/0015).
Without `AZURE_STORAGE_ACCOUNT_URL` runs are kept in memory only, and say so.

The Discord webhook is the optional Secret `discord-copilot-webhook`, used for nothing else and
never logged or returned. Without it an approval is recorded and nothing is sent.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from dataclasses import asdict
from datetime import UTC, datetime
from functools import cache
from typing import Any, Literal

import httpx
from ailayer import copilot

from app.alerts import get_alerts

log = logging.getLogger("nexus.copilot")

STORAGE_ACCOUNT_URL = os.environ.get("AZURE_STORAGE_ACCOUNT_URL", "")
CONTAINER = "copilot"
PREFIX = "runs/"
LISTED = 20
_ALERT_FIELDS = ("name", "severity", "target", "summary", "starts_at", "runbook_url")

# The runs of this pod's lifetime, and the one in progress. Blob holds every run; this is what
# a run in progress, or one that could not be stored, is read from.
_runs: dict[str, dict[str, Any]] = {}
_running: str | None = None
_tasks: set[asyncio.Task] = set()
_review_lock = asyncio.Lock()


class CopilotError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _webhook() -> str:
    return os.environ.get("DISCORD_COPILOT_WEBHOOK_URL", "")


@cache
def _container():
    from azure.identity import DefaultAzureCredential
    from azure.storage.blob import ContainerClient

    return ContainerClient(STORAGE_ACCOUNT_URL, CONTAINER, credential=DefaultAzureCredential())


def _blob_name(run_id: str) -> str:
    return f"{PREFIX}{run_id}.json"


def _store(record: dict[str, Any], etag: str | None = None) -> str | None:
    """Writes the record; with `etag`, only if nobody changed it since it was read. Returns the
    new ETag, or None when no storage is configured."""
    if not STORAGE_ACCOUNT_URL:
        return None
    from azure.core import MatchConditions

    blob = _container().get_blob_client(_blob_name(record["id"]))
    body = json.dumps(record, indent=1).encode()
    if etag:
        result = blob.upload_blob(
            body, overwrite=True, etag=etag, match_condition=MatchConditions.IfNotModified
        )
    else:
        result = blob.upload_blob(body, overwrite=False)
    return result["etag"]


def _load(run_id: str) -> tuple[dict[str, Any], str | None]:
    if STORAGE_ACCOUNT_URL:
        from azure.core.exceptions import ResourceNotFoundError

        try:
            download = _container().get_blob_client(_blob_name(run_id)).download_blob()
            return json.loads(download.readall()), download.properties.etag
        except ResourceNotFoundError:
            pass
    if run_id in _runs:
        return _runs[run_id], None
    raise CopilotError(404, f"no copilot run {run_id}")


def _summary(record: dict[str, Any]) -> dict[str, Any]:
    review = record.get("review") or {}
    return {
        "id": record["id"],
        "started_at": record.get("started_at"),
        "alert": record.get("alert", {}).get("name"),
        "target": record.get("alert", {}).get("target"),
        "status": record.get("status"),
        "review": review.get("decision"),
        "sent": review.get("sent"),
    }


def _list_stored() -> list[str]:
    if not STORAGE_ACCOUNT_URL:
        return []
    names = sorted(b.name for b in _container().list_blobs(name_starts_with=PREFIX))
    return [n.removeprefix(PREFIX).removesuffix(".json") for n in names[-LISTED:]]


async def list_runs() -> dict[str, Any]:
    error = None
    try:
        stored = await asyncio.to_thread(_list_stored)
    # Azure unreachable or refusing the identity: say so, and list what is in memory.
    except Exception as exc:  # noqa: BLE001
        stored, error = [], type(exc).__name__
    ids = sorted(set(stored) | set(_runs), reverse=True)[:LISTED]
    summaries = []
    for run_id in ids:
        try:
            record = _runs.get(run_id) or (await asyncio.to_thread(_load, run_id))[0]
        # One unreadable record does not hide the others.
        except Exception as exc:  # noqa: BLE001
            log.warning("run %s not listed: %s", run_id, type(exc).__name__)
            continue
        summaries.append(_summary(record))
    return {
        "runs": summaries,
        "running": _running,
        "stored": bool(STORAGE_ACCOUNT_URL),
        "discord": bool(_webhook()),
        "error": error,
    }


async def get_run(run_id: str) -> dict[str, Any]:
    if run_id in _runs and _runs[run_id].get("status") == "running":
        return _runs[run_id]
    record, _ = await asyncio.to_thread(_load, run_id)
    return record


def _key(alert: dict[str, Any]) -> tuple[str, str, str]:
    return (alert.get("name", ""), alert.get("target", ""), alert.get("starts_at", ""))


async def start_run(alert_ref: dict[str, str], started_by: str) -> dict[str, Any]:
    """Starts a run for an alert that is firing now. The alert is read again from Grafana, not
    taken from the request, so a run only ever sees what Grafana says."""
    global _running
    if _running:
        raise CopilotError(409, f"run {_running} is still in progress")
    firing = await get_alerts()
    if not firing.configured or firing.error:
        raise CopilotError(503, "Nexus cannot read Grafana's alerts")
    matches = [a for a in firing.alerts if _key(asdict(a)) == _key(alert_ref)]
    if not matches:
        raise CopilotError(404, "that alert is not firing now")
    alert = {k: getattr(matches[0], k) for k in _ALERT_FIELDS}

    run_id = copilot.new_run_id()
    started_at = datetime.now(UTC).isoformat(timespec="seconds")
    _runs[run_id] = {
        "id": run_id,
        "started_at": started_at,
        "started_by": started_by,
        "alert": alert,
        "status": "running",
    }
    _running = run_id
    task = asyncio.create_task(_execute(run_id, alert, started_by))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
    return {"id": run_id, "status": "running"}


async def _execute(run_id: str, alert: dict[str, Any], started_by: str) -> None:
    global _running
    try:
        result = await asyncio.to_thread(copilot.run, alert, run_id=run_id)
        # Set before writing, so the stored copy, which is what the panel reads back, says so too.
        record = result.to_dict() | {
            "started_by": started_by,
            "review": None,
            "stored": bool(STORAGE_ACCOUNT_URL),
        }
        try:
            await asyncio.to_thread(_store, record)
        # The run still happened: keep it in memory and say it was not stored.
        except Exception as exc:  # noqa: BLE001
            record |= {"stored": False, "store_error": type(exc).__name__}
            log.warning("run %s not stored: %s", run_id, type(exc).__name__)
        _runs[run_id] = record
        log.info(
            "copilot run %s %s: %d model calls, %d tool calls, %s tokens, %d ms",
            run_id,
            record["status"],
            len(record["model_calls"]),
            len(record["tool_calls"]),
            record["tokens"],
            record["duration_ms"],
        )
    except Exception as exc:
        log.exception("copilot run %s failed", run_id)
        _runs[run_id] |= {"status": "failed", "reason": f"{type(exc).__name__}: {exc}"}
    finally:
        _running = None


async def _send(message: str) -> tuple[bool, str]:
    webhook = _webhook()
    if not webhook:
        return False, "no Discord webhook configured; nothing was sent"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                webhook,
                params={"wait": "true"},
                # Belt and braces with the mention check: Discord resolves no mention at all.
                json={"content": message, "allowed_mentions": {"parse": []}},
            )
    except httpx.HTTPError as exc:
        return False, f"Discord did not answer ({type(exc).__name__})"
    if response.status_code != 200:
        return False, f"Discord answered {response.status_code}"
    return True, "sent"


async def review(
    run_id: str, decision: Literal["approve", "reject"], message: str | None, reviewed_by: str
) -> dict[str, Any]:
    """Records a person's decision on a draft. An approval sends the message as shown, edited or
    not, after the same checks the draft passed. A run is reviewed once."""
    async with _review_lock:
        record, etag = await asyncio.to_thread(_load, run_id)
        if record.get("status") != "draft":
            raise CopilotError(409, f"run {run_id} is {record.get('status')}, not a draft")
        if record.get("review"):
            raise CopilotError(409, f"run {run_id} was already reviewed")

        drafted = record["draft"]["discord_message"]
        final = drafted if message is None else message
        if decision == "approve":
            try:
                copilot.check_message(final)
            except ValueError as exc:
                raise CopilotError(422, str(exc)) from exc

        record["review"] = {
            "decision": decision,
            "reviewed_by": reviewed_by,
            "reviewed_at": datetime.now(UTC).isoformat(timespec="seconds"),
            "message": final if decision == "approve" else None,
            "edited": decision == "approve" and final != drafted,
            "sent": False,
            "outcome": "rejected; nothing sent" if decision == "reject" else "sending",
        }
        # Stored before sending: if the pod dies mid-send, the run cannot be approved again.
        etag = await asyncio.to_thread(_store, record, etag)
        if decision == "approve":
            sent, outcome = await _send(final)
            record["review"] |= {"sent": sent, "outcome": outcome}
            await asyncio.to_thread(_store, record, etag)
        _runs[run_id] = record
        log.info("copilot run %s reviewed: %s, %s", run_id, decision, record["review"]["outcome"])
        return record
