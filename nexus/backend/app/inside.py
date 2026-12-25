"""What runs inside Docker and k3s, which have no page of their own. Read from Prometheus only:
Nexus holds no access to either, so nothing here can change them.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass

import httpx

from app.prometheus import query

UNREADABLE = (httpx.HTTPError, KeyError, ValueError)


@dataclass
class Container:
    name: str
    title: str
    text: str
    # None when cAdvisor itself does not answer, so nothing is known.
    running: bool | None
    memory_bytes: float | None = None
    # In cores: 0.5 is half of one core.
    cpu_cores: float | None = None
    started_at: float | None = None


# The containers the Compose files start. One that stopped is missing from cAdvisor's answer and
# still has to be on the page.
_CONTAINERS = {
    "mlflow-mlflow-1": ("MLflow", "Training runs and model versions."),
    "mlflow-postgres-1": ("PostgreSQL", "MLflow's database."),
    "mlflow-cloudflared-1": ("Cloudflare tunnel", "Publishes MLflow behind a sign-in."),
    "cadvisor-cadvisor-1": ("cAdvisor", "Measures the other containers."),
}


@dataclass
class App:
    name: str
    title: str
    text: str
    health: str
    # Whether the cluster equals what the repository says.
    synced: bool
    pods: int


# In the order the page lists them: what people use first, then what keeps it running.
_APPS = {
    "credit-desk": ("Credit desk", "Where an analyst decides."),
    "odoo": ("Odoo", "The CRM and its database."),
    "n8n": ("n8n", "The 09:00 message to the team."),
    "nexus": ("Nexus", "This page and its API."),
    "bankml": ("BankML jobs", "The daily jobs listed below. They run and end."),
    "argocd": ("Argo CD", "Keeps the cluster equal to the repository."),
    "homelab": ("Application list", "Tells Argo CD which applications exist."),
    "external-secrets": ("External Secrets", "Brings secrets from Azure Key Vault."),
    "sign-in": ("Sign-in", "Asks who you are before a page opens."),
    "traefik": ("Traefik", "Receives HTTPS and sends it to the right application."),
    "internal-tools": (
        "Tool addresses",
        "The addresses of MLflow and Prometheus, behind the sign-in.",
    ),
    "kube-state-metrics": ("Cluster measurements", "Tells Prometheus what runs in the cluster."),
    "azure-metrics-exporter": (
        "Azure measurements",
        "Tells Prometheus how the language model is used.",
    ),
}


@dataclass
class Job:
    name: str
    title: str
    text: str
    state: str  # succeeded | failed | running | paused | waiting
    last_run: float | None
    next_run: float | None


_JOBS = {
    "replay-credit": (
        "Test traffic, credit",
        "Sends the model 200 loan applications it never saw in training.",
    ),
    "replay-fraud": (
        "Test traffic, fraud",
        "Sends the model 1,000 card payments it never saw in training.",
    ),
    "drift-credit": ("Drift check, credit", "Compares what arrives with the training data."),
    "drift-fraud": ("Drift check, fraud", "Compares what arrives with the training data."),
    "performance-credit": (
        "Performance check, credit",
        "Compares the predictions with what really happened.",
    ),
    "performance-fraud": (
        "Performance check, fraud",
        "Compares the predictions with what really happened.",
    ),
}


@dataclass
class Volume:
    name: str
    title: str
    # What was set aside for it. How much is in use is not measured.
    size_bytes: float


_VOLUMES = {
    "data-odoo-db-0": "Odoo's database",
    "odoo-data": "Odoo's files",
    "n8n-data": "n8n's workflows and their history",
}


@dataclass
class Cluster:
    version: str | None
    system: str | None
    pods: int
    apps: list[App]
    jobs: list[Job]
    volumes: list[Volume]


def _by(label: str, rows: list[dict]) -> dict[str, float]:
    return {row["metric"][label]: float(row["value"][1]) for row in rows}


def _known_first(names, known: dict) -> list[str]:
    order = list(known)
    return sorted(names, key=lambda n: (order.index(n) if n in known else len(order), n))


async def get_containers() -> list[Container]:
    async with httpx.AsyncClient() as client:
        seen, memory, cpu, started = await asyncio.gather(
            query(
                client,
                'max by (name) (time() - container_last_seen{job="cadvisor",name!=""}) < bool 60',
            ),
            query(
                client,
                'max by (name) (container_memory_working_set_bytes{job="cadvisor",name!=""})',
            ),
            query(
                client,
                "sum by (name)"
                ' (rate(container_cpu_usage_seconds_total{job="cadvisor",name!=""}[5m]))',
            ),
            query(client, 'max by (name) (container_start_time_seconds{job="cadvisor",name!=""})'),
        )
    running, memories, cpus, starts = (_by("name", rows) for rows in (seen, memory, cpu, started))
    containers = []
    for name in _known_first({*_CONTAINERS, *running}, _CONTAINERS):
        title, text = _CONTAINERS.get(name, (name, ""))
        if running.get(name) == 1:
            measured = (memories.get(name), cpus.get(name), starts.get(name))
            containers.append(Container(name, title, text, True, *measured))
        else:
            containers.append(Container(name, title, text, False if running else None))
    return containers


def _apps(info: list[dict], running: list[tuple[str, str]]) -> list[App]:
    found = {row["metric"]["name"]: row["metric"] for row in info}
    spaces = [app["dest_namespace"] for app in found.values()]

    def pods(name: str) -> int:
        space = found[name]["dest_namespace"]
        # Where applications share a namespace, a pod belongs to the one it is named after.
        prefix = f"{name}-" if spaces.count(space) > 1 or space == "kube-system" else ""
        return sum(1 for where, pod in running if where == space and pod.startswith(prefix))

    return [
        App(
            name,
            *_APPS.get(name, (name, "")),
            health=found[name]["health_status"],
            synced=found[name]["sync_status"] == "Synced",
            pods=pods(name),
        )
        for name in _known_first(found, _APPS)
    ]


def _job_state(active: float, paused: float, last: float | None, success: float | None) -> str:
    if active:
        return "running"
    if last is None:
        return "paused" if paused else "waiting"
    if success is None or success < last:
        return "failed"
    return "paused" if paused else "succeeded"


async def get_cluster() -> Cluster:
    async with httpx.AsyncClient() as client:
        node, info, phases, last, success, following, active, paused, claims = await asyncio.gather(
            query(client, "kube_node_info"),
            query(client, "argocd_app_info"),
            query(client, 'kube_pod_status_phase{phase="Running"} == 1'),
            query(client, "kube_cronjob_status_last_schedule_time"),
            query(client, "kube_cronjob_status_last_successful_time"),
            query(client, "kube_cronjob_next_schedule_time"),
            query(client, "kube_cronjob_status_active"),
            query(client, "kube_cronjob_spec_suspend"),
            query(client, "kube_persistentvolumeclaim_resource_requests_storage_bytes"),
        )
    running = [(row["metric"]["namespace"], row["metric"]["pod"]) for row in phases]
    lasts, successes, nexts, actives, pauses = (
        _by("cronjob", rows) for rows in (last, success, following, active, paused)
    )
    sizes = _by("persistentvolumeclaim", claims)
    return Cluster(
        version=node[0]["metric"]["kubelet_version"] if node else None,
        system=node[0]["metric"]["os_image"] if node else None,
        pods=len(running),
        apps=_apps(info, running),
        jobs=[
            Job(
                name,
                *_JOBS.get(name, (name, "")),
                state=_job_state(
                    actives.get(name, 0), pauses.get(name, 0), lasts.get(name), successes.get(name)
                ),
                last_run=lasts.get(name),
                next_run=nexts.get(name),
            )
            # The order they run in, whichever comes next.
            for name in sorted(pauses, key=lambda n: (nexts.get(n, 0) % 86400, n))
        ],
        volumes=[
            Volume(name, _VOLUMES.get(name, name), sizes[name])
            for name in _known_first(sizes, _VOLUMES)
        ],
    )
