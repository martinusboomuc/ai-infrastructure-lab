"""The catalog: what it lists, that its READMEs exist, and what a status is read from."""

from __future__ import annotations

import asyncio
import re
from pathlib import Path

import httpx
import pytest

from app import services
from app.links import QuickLink

REPO = Path(__file__).parents[3]
CATALOG = [service for service, _ in services._CATALOG]


@pytest.fixture
def lab(monkeypatch):
    """Prometheus and the probed pages. `down` holds what fails."""
    down: set[str] = set()

    def row(value: str = "1", **metric) -> dict:
        return {"metric": metric, "value": [0, value]}

    def answer(request: httpx.Request) -> httpx.Response:
        if request.url.path != "/api/v1/query":
            return httpx.Response(503 if request.url.host in down else 200)
        if "prometheus" in down:
            return httpx.Response(503)
        query = request.url.params["query"]
        rows = []
        for _, check in services._CATALOG:
            for job in (check.job, *check.any_job):
                if job and "up[" in query:
                    rows.append(row("0" if job in down else "1", job=job))
            if check.app and query == "argocd_app_info":
                health = "Degraded" if check.app in down else "Healthy"
                rows.append(row(name=check.app, health_status=health))
        if "container_last_seen" in query:
            rows.append(row(name="cadvisor-cadvisor-1"))
            if "mlflow-postgres-1" not in down:
                rows.append(row(name="mlflow-postgres-1"))
        return httpx.Response(200, json={"data": {"result": rows}})

    client = httpx.AsyncClient
    monkeypatch.setattr(
        services.httpx,
        "AsyncClient",
        lambda **_: client(transport=httpx.MockTransport(answer)),
    )

    async def tailscale_ok():
        return "tailscale" not in down

    monkeypatch.setattr(services, "_tailscale_ok", tailscale_ok)
    return down


def statuses() -> dict[str, str]:
    return {s.id: s.status for s in asyncio.run(services.get_services([]))}


def test_the_25_services_each_run_somewhere_the_page_can_show():
    assert len({service.id for service in CATALOG}) == len(CATALOG) == 25
    places = {"k8s-01", "docker-01", "monitoring-01", "pve01", "azure", "outside"}
    assert {service.place for service in CATALOG} == places


@pytest.mark.parametrize("service", CATALOG, ids=lambda service: service.id)
def test_its_documents_are_in_the_repository(service):
    links = [service.readme, *([service.decision.adr.url] if service.decision else [])]
    for link in links:
        path, _, anchor = link.removeprefix(f"{services.REPO_URL}/blob/main/").partition("#")
        assert (REPO / path).is_file(), path
        if anchor:
            headings = re.findall(r"^#+ (.+)$", (REPO / path).read_text(), re.MULTILINE)
            slugs = {re.sub(r"[^\w\- ]", "", h).lower().replace(" ", "-") for h in headings}
            assert anchor in slugs


def test_everything_up(lab):
    found = statuses()
    assert "down" not in found.values()
    # Azure's own services and the two outside ones are not measured, and say so.
    unknown = {"foundry", "ai-search", "azure-blob", "key-vault", "email", "discord", "github"}
    assert {name for name, status in found.items() if status == "unknown"} == unknown


@pytest.mark.parametrize(
    ("failure", "service"),
    [
        ("odoo", "odoo"),
        ("mlflow-postgres-1", "postgres"),
        ("pushgateway", "pushgateway"),
        ("cadvisor", "cadvisor"),
        ("mlflow.homelab-boom.com", "cloudflare"),
        ("tailscale", "tailscale"),
    ],
)
def test_a_failure_shows_on_its_service_only(lab, failure, service):
    lab.add(failure)
    assert [name for name, status in statuses().items() if status == "down"] == [service]


def test_docker_is_down_when_nothing_on_it_answers(lab):
    lab.update({"cadvisor", "postgres"})
    assert statuses()["docker"] == "down"


def test_without_prometheus_nothing_is_called_down(lab):
    lab.add("prometheus")
    found = statuses()
    assert found["odoo"] == found["docker"] == found["postgres"] == found["k3s"] == "unknown"
    assert "down" not in found.values()


def test_discord_opens_the_channel_set_in_the_deployment(lab):
    found = asyncio.run(services.get_services([QuickLink("alerts", "https://discord.com/x")]))
    assert next(s for s in found if s.id == "discord").page == "https://discord.com/x"
