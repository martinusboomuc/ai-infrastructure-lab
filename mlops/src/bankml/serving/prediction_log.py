"""Persisted prediction log (Phase 4) — one JSON line per served prediction.

This is the only durable record of a served prediction and its inputs. Phase 5's drift job
(`monitoring/drift.py`) and delayed-label performance job (ROADMAP) read it back; what's written
here has to be enough to reconstruct both, which is why the full feature vector is included, not
just the score.

Two sinks, not one: a local JSON-lines file (always) and, when `AZURE_STORAGE_CONNECTION_STRING`
is set, an Azure Blob append blob too (best-effort — a logging failure must never fail a
prediction request that's already been scored). The local file alone is not durable on Azure
Container Apps: `BANKML_PREDICTION_LOG_DIR` there is a path inside the container's own
filesystem, baked into the Dockerfile, with no persistent volume mounted — every local-only
record is lost on restart, redeploy, or scale-to-zero. The Blob sink is what actually survives
that; found as a real gap while building Phase 5's drift job, which had no durable production
data to run against.
"""

from __future__ import annotations

import json
import logging
import os
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

logger = logging.getLogger("bankml.serving.prediction_log")

AZURE_CONTAINER = "predictions"
# A replayed case logged again by the same version within this long is a resend of one request,
# not a second request (ADR-0027). The replay sends each case once per pass through its file, and
# a pass takes 25 days or more.
REPLAY_RESEND_WINDOW = timedelta(minutes=10)


def prediction_log_dir(domain: str) -> Path:
    override = os.environ.get("BANKML_PREDICTION_LOG_DIR")
    root = Path(override) if override else Path(os.environ["BANKML_DATA_ROOT"]) / "predictions"
    log_dir = root / domain
    log_dir.mkdir(parents=True, exist_ok=True)
    return log_dir


def _append_to_azure_blob(record: dict, domain: str) -> None:
    """Best-effort durable copy. Swallows every failure (network, auth, anything) rather than
    raising — the local write above has already succeeded by the time this runs, and a
    monitoring sink being briefly unreachable is not a reason to fail an already-scored
    prediction request.
    """
    connection_string = os.environ.get("AZURE_STORAGE_CONNECTION_STRING")
    if not connection_string:
        return

    from azure.storage.blob import BlobClient

    blob_name = f"{domain}/{datetime.now(UTC):%Y-%m-%d}.jsonl"
    try:
        client = BlobClient.from_connection_string(
            connection_string, container_name=AZURE_CONTAINER, blob_name=blob_name
        )
        if not client.exists():
            client.create_append_blob()
        client.append_block(json.dumps(record, default=str) + "\n")
    except Exception:
        logger.exception(
            "failed to append prediction record to Azure Blob (local copy still written)"
        )


def write_prediction_record(record: dict, domain: str = "credit") -> Path:
    """Append one JSON line to today's log file for `domain` — locally always, and to Azure Blob
    too when `AZURE_STORAGE_CONNECTION_STRING` is set. Returns the local file written to.
    """
    log_dir = prediction_log_dir(domain)
    log_path = log_dir / f"{datetime.now(UTC):%Y-%m-%d}.jsonl"
    with open(log_path, "a") as f:
        f.write(json.dumps(record, default=str) + "\n")

    _append_to_azure_blob(record, domain)
    return log_path


def _on_or_after(name: str, since_day: date | None) -> bool:
    """Whether a day file (`YYYY-MM-DD.jsonl`, local or blob) can hold records from `since_day`
    on. A file whose name is not a date is always read rather than silently skipped.
    """
    if since_day is None:
        return True
    try:
        return date.fromisoformat(Path(name).stem) >= since_day
    except ValueError:
        return True


def _iter_azure_blob_records(domain: str, since_day: date | None = None) -> list[dict[str, Any]]:
    """The durable copy of the prediction log — the one that actually has real production
    traffic, since the deployed Azure app's local filesystem doesn't survive a restart. A no-op,
    not an error, when `AZURE_STORAGE_CONNECTION_STRING` isn't set.
    """
    connection_string = os.environ.get("AZURE_STORAGE_CONNECTION_STRING")
    if not connection_string:
        return []

    from azure.storage.blob import ContainerClient

    container = ContainerClient.from_connection_string(
        connection_string, container_name=AZURE_CONTAINER
    )
    if not container.exists():
        return []

    records: list[dict[str, Any]] = []
    for blob in container.list_blobs(name_starts_with=f"{domain}/"):
        if not _on_or_after(blob.name, since_day):
            continue
        content = container.download_blob(blob.name).readall().decode("utf-8")
        for line in content.splitlines():
            if line.strip():
                records.append(json.loads(line))
    return records


def read_all_records(domain: str, since: datetime | None = None) -> list[dict[str, Any]]:
    """Every logged prediction record for `domain`, from both sinks, deduped by `request_id`
    (the same record can legitimately exist in both). The one shared read path — the drift job
    and the delayed-label performance job both build on this rather than each re-implementing
    "merge local and Azure Blob," so a bug in that merge only ever needs fixing once.

    With `since`, only records served at or after it are returned, and day files from before its
    date are not read at all, so a windowed read does not grow with the age of the log.
    """
    since_day = since.astimezone(UTC).date() if since else None
    log_dir = prediction_log_dir(domain)
    by_request_id: dict[str, dict[str, Any]] = {}
    for path in sorted(log_dir.glob("*.jsonl")):
        if not _on_or_after(path.name, since_day):
            continue
        for line in path.read_text().splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            by_request_id[rec["request_id"]] = rec
    for rec in _iter_azure_blob_records(domain, since_day):
        by_request_id.setdefault(rec["request_id"], rec)
    records = list(by_request_id.values())
    if since is not None:
        records = [r for r in records if datetime.fromisoformat(r["timestamp"]) >= since]
    return records


def drop_replay_resends(
    records: list[dict[str, Any]], id_field: str, window: timedelta = REPLAY_RESEND_WINDOW
) -> list[dict[str, Any]]:
    """`records` without replayed predictions that repeat an earlier one: the same case
    (`id_field`), by the same model version, logged less than `window` after it. Each has its own
    `request_id`, so `read_all_records` keeps them.

    They come from a request scored twice, when the replay resent it after a timeout through a
    cold start (ADR-0027). Counting them would weigh one case twice in drift and performance.
    Live and test traffic are kept as they are: a repeated live request may be a real one.
    """
    kept = []
    first_seen: dict[tuple[str, str], datetime] = {}
    for rec in sorted(records, key=lambda r: datetime.fromisoformat(r["timestamp"])):
        if rec.get("traffic_source") == "replay":
            key = (str(rec.get("model_version")), str(rec.get(id_field)))
            served = datetime.fromisoformat(rec["timestamp"])
            earlier = first_seen.get(key)
            if earlier is not None and served - earlier < window:
                continue
            first_seen[key] = served
        kept.append(rec)
    return kept
