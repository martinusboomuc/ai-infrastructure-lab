"""Nexus backend: aggregates live homelab state (Tailscale presence, Prometheus health, Grafana
alerts, the service catalog) into one API the frontend polls. No state of its own — every response
is computed fresh from the same sources Grafana already reads, so this can be redeployed or
restarted with nothing to lose.
"""

from __future__ import annotations

import logging
from dataclasses import asdict
from typing import Any, Literal

from ailayer import tools
from fastapi import APIRouter, Depends, FastAPI, HTTPException
from pydantic import BaseModel

from app import ask, copilot, inside
from app.alerts import discord_channels, get_alerts
from app.auth import COPILOT_TOKEN, Administrator, SignedIn, signed_in
from app.bankml import TestBenchError, explain, get_examples, get_models, predict, ready
from app.services import get_services
from app.topology import get_topology

# Uvicorn configures only its own loggers; without this the copilot's INFO lines (one per run and
# one per review) are dropped. Only `nexus.*` goes to INFO: the Azure SDK logs every HTTP request
# at INFO, headers included.
logging.basicConfig(format="%(levelname)s:     %(name)s: %(message)s")
logging.getLogger("nexus").setLevel(logging.INFO)

app = FastAPI(title="Nexus")
# Everything under /api needs a signed-in person with a role (docs/decisions/0022). What only an
# administrator may do says so in its own signature.
api = APIRouter(prefix="/api", dependencies=[Depends(signed_in)])

# The copilot's tools read this same API, from inside the pod.
tools.token = lambda: COPILOT_TOKEN


@api.get("/me")
def me(person: SignedIn):
    return {"name": person.name, "roles": sorted(person.roles)}


@api.get("/topology")
async def topology():
    nodes = await get_topology()
    return {"nodes": [asdict(n) for n in nodes]}


@api.get("/services")
async def services():
    return {"services": [asdict(s) for s in await get_services(discord_channels())]}


@api.get("/inside/docker")
async def inside_docker():
    try:
        return {"containers": [asdict(c) for c in await inside.get_containers()]}
    except inside.UNREADABLE as exc:
        raise HTTPException(502, "Prometheus did not answer") from exc


@api.get("/inside/k3s")
async def inside_k3s():
    try:
        return asdict(await inside.get_cluster())
    except inside.UNREADABLE as exc:
        raise HTTPException(502, "Prometheus did not answer") from exc


@api.get("/inside/postgres")
async def inside_postgres():
    try:
        return asdict(await inside.get_database())
    except inside.UNREADABLE as exc:
        raise HTTPException(502, "Prometheus did not answer") from exc


@api.get("/alerts")
async def alerts():
    return asdict(await get_alerts())


@api.get("/bankml/models")
async def bankml_models():
    return {"models": [asdict(m) for m in await get_models()]}


@api.get("/bankml/examples/{domain}")
async def bankml_examples(domain: str):
    try:
        return await get_examples(domain)
    except TestBenchError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@api.get("/bankml/ready")
async def bankml_ready():
    return {"ready": await ready()}


@api.post("/bankml/predict/{domain}")
async def bankml_predict(domain: str, request: dict[str, Any]):
    try:
        return await predict(domain, request)
    except TestBenchError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@api.post("/bankml/explain/{domain}")
async def bankml_explain(domain: str, prediction: dict[str, Any]):
    try:
        return await explain(domain, prediction)
    except TestBenchError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


class Question(BaseModel):
    question: str


@api.post("/ask")
async def ask_the_lab(asked: Question, person: SignedIn):
    try:
        return await ask.answer(asked.question, person.id)
    except ask.AskError as exc:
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


@api.get("/copilot/runs")
async def copilot_runs():
    return await copilot.list_runs()


@api.post("/copilot/runs", status_code=202)
async def copilot_start(alert: AlertRef, person: Administrator):
    try:
        return await copilot.start_run(alert.model_dump(), person.name)
    except copilot.CopilotError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@api.get("/copilot/runs/{run_id}")
async def copilot_run(run_id: str):
    try:
        return await copilot.get_run(run_id)
    except copilot.CopilotError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@api.post("/copilot/runs/{run_id}/review")
async def copilot_review(run_id: str, review: Review, person: Administrator):
    try:
        return await copilot.review(run_id, review.decision, review.message, person.name)
    except copilot.CopilotError as exc:
        raise HTTPException(exc.status, exc.detail) from exc


@app.get("/health")
async def health():
    return {"status": "ok"}


app.include_router(api)
