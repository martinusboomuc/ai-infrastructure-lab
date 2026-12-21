"""Nexus backend: aggregates live homelab state (Tailscale presence, Prometheus health, Grafana
alerts, the service catalog) into one API the frontend polls. No state of its own — every response
is computed fresh from the same sources Grafana already reads, so this can be redeployed or
restarted with nothing to lose.
"""

from __future__ import annotations

import logging
from dataclasses import asdict
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from app import copilot
from app.alerts import discord_channels, get_alerts
from app.bankml import TestBenchError, explain, get_examples, get_models, predict
from app.services import get_services
from app.topology import get_topology

# Uvicorn configures only its own loggers; without this the copilot's INFO lines (one per run and
# one per review) are dropped. Only `nexus.*` goes to INFO: the Azure SDK logs every HTTP request
# at INFO, headers included.
logging.basicConfig(format="%(levelname)s:     %(name)s: %(message)s")
logging.getLogger("nexus").setLevel(logging.INFO)

app = FastAPI(title="Nexus")


@app.get("/api/topology")
async def topology():
    nodes = await get_topology()
    return {"nodes": [asdict(n) for n in nodes]}


@app.get("/api/services")
async def services():
    return {"services": [asdict(s) for s in await get_services(discord_channels())]}


@app.get("/api/alerts")
async def alerts():
    return asdict(await get_alerts())


@app.get("/api/bankml/models")
async def bankml_models():
    return {"models": [asdict(m) for m in await get_models()]}


@app.get("/api/bankml/examples/{domain}")
async def bankml_examples(domain: str):
    try:
        return await get_examples(domain)
    except TestBenchError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@app.post("/api/bankml/predict/{domain}")
async def bankml_predict(domain: str, request: dict[str, Any]):
    try:
        return await predict(domain, request)
    except TestBenchError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@app.post("/api/bankml/explain/{domain}")
async def bankml_explain(domain: str, prediction: dict[str, Any]):
    try:
        return await explain(domain, prediction)
    except TestBenchError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


class AlertRef(BaseModel):
    """A firing alert, as /api/alerts lists it. Nexus reads it again from Grafana."""

    name: str
    target: str
    starts_at: str


class Review(BaseModel):
    decision: Literal["approve", "reject"]
    # The message as approved, edited or not. Left out, the draft is sent as written.
    message: str | None = None


@app.get("/api/copilot/runs")
async def copilot_runs():
    return await copilot.list_runs()


@app.post("/api/copilot/runs", status_code=202)
async def copilot_start(alert: AlertRef):
    try:
        return await copilot.start_run(alert.model_dump())
    except copilot.CopilotError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@app.get("/api/copilot/runs/{run_id}")
async def copilot_run(run_id: str):
    try:
        return await copilot.get_run(run_id)
    except copilot.CopilotError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@app.post("/api/copilot/runs/{run_id}/review")
async def copilot_review(run_id: str, review: Review):
    try:
        return await copilot.review(run_id, review.decision, review.message)
    except copilot.CopilotError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@app.get("/health")
async def health():
    return {"status": "ok"}
