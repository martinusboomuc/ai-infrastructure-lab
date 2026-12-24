"""The service catalog: the 25 services the lab runs or depends on, each with where it runs, its own
page if it has one, the README that documents it, a live status, and the alternative that lost to it
where an ADR records one. This is what makes Nexus the single entry point to the lab rather than one
more dashboard. The frontend holds none of this: it draws what this module says.

Alternatives are only filled in where an ADR in this repository records the comparison; a service
with no recorded decision has none, rather than an invented one.
"""

from __future__ import annotations

import asyncio
import os
from dataclasses import dataclass, field, replace
from urllib.parse import quote

import httpx

from app.alerts import GRAFANA_API_URL
from app.links import (
    ARGOCD_URL,
    CREDIT_DESK_URL,
    GRAFANA_URL,
    MLFLOW_URL,
    N8N_URL,
    ODOO_URL,
    PROXMOX_URL,
    QuickLink,
)
from app.links import PROMETHEUS_URL as PROMETHEUS_UI_URL
from app.prometheus import PROMETHEUS_URL
from app.tailscale import get_tailnet_status

REPO_URL = "https://github.com/martinusboomuc/ai-infrastructure-lab"
BANKML_API_URL = os.environ.get(
    "BANKML_API_URL",
    "https://bankml-credit-serving.delightfulgrass-66b6c9e3.spaincentral.azurecontainerapps.io",
)
# LAN addresses, reachable from inside the cluster. The public MLflow domain sits behind
# Cloudflare Access and answers 403 without a login, so it is probed separately as the tunnel.
_MLFLOW_HEALTH_URL = os.environ.get("MLFLOW_HEALTH_URL", "http://192.168.1.115:5000/health")
_GRAFANA_HEALTH_URL = f"{GRAFANA_API_URL}/api/health"
_MLFLOW_PUBLIC_URL = "https://mlflow.homelab-boom.com"


def _repo(path: str) -> str:
    return f"{REPO_URL}/blob/main/{path}"


_HOMELAB = "infrastructure/homelab/"
_AZURE = "infrastructure/terraform/azure/README.md"


def _portal(resource_type: str) -> str:
    """The Azure portal's list of one kind of resource, which names no subscription or resource."""
    kind = quote(resource_type, safe="")
    return f"https://portal.azure.com/#view/HubsExtension/BrowseResource/resourceType/{kind}"


@dataclass
class Decision:
    alternative: str
    reason: str
    adr: QuickLink


@dataclass
class Fact:
    label: str
    value: str


@dataclass
class Service:
    id: str
    name: str
    # Where it runs: a machine's id in topology.py, "azure", or "outside" for services other
    # companies run.
    place: str
    description: str
    readme: str
    page: str | None = None
    decision: Decision | None = None
    status: str = "unknown"  # up | down | unknown
    facts: list[Fact] = field(default_factory=list)


@dataclass
class _Check:
    """How a service's status is found. None of them: no live check, status unknown."""

    # The Prometheus scrape job whose `up` series says whether it is reachable.
    job: str | None = None
    # The Argo CD application, whose health covers every workload in it.
    app: str | None = None
    # The container on docker-01, seen by cAdvisor.
    container: str | None = None
    # A URL, and the status codes that count as healthy.
    http: str | None = None
    http_ok: frozenset[int] = field(default_factory=lambda: frozenset({200}))
    # The Tailscale API answering.
    tailscale: bool = False


_CATALOG: list[tuple[Service, _Check]] = [
    (
        Service(
            "credit-desk",
            "Credit desk",
            "k8s-01",
            "Where an analyst reads the model's estimate and decides.",
            _repo("credit-desk/README.md"),
            CREDIT_DESK_URL,
        ),
        _Check(app="credit-desk"),
    ),
    (
        Service(
            "odoo",
            "Odoo",
            "k8s-01",
            "The CRM. Credit applications start and end here.",
            _repo(f"{_HOMELAB}k3s/odoo/README.md"),
            ODOO_URL,
        ),
        _Check(app="odoo"),
    ),
    (
        Service(
            "n8n",
            "n8n",
            "k8s-01",
            "Tells the team on Discord, at 09:00, which applications are waiting.",
            _repo(f"{_HOMELAB}k3s/n8n/README.md"),
            N8N_URL,
        ),
        _Check(app="n8n"),
    ),
    (
        Service(
            "nexus",
            "Nexus",
            "k8s-01",
            "This page. It shows the whole lab and opens the rest.",
            _repo("nexus/README.md"),
        ),
        _Check(app="nexus"),
    ),
    (
        Service(
            "k3s",
            "k3s",
            "k8s-01",
            "Kubernetes on one node. The applications run inside it.",
            _repo(f"{_HOMELAB}k3s/README.md"),
            decision=Decision(
                "Multi-node kubeadm cluster",
                "Needs three or four VMs at 2 GB or more each before running a single workload, "
                "which 16 GB of RAM cannot spare.",
                QuickLink("ADR-0002", _repo("docs/decisions/0002-proxmox-vm-layout.md")),
            ),
        ),
        _Check(job="kube-state-metrics"),
    ),
    (
        Service(
            "argocd",
            "Argo CD",
            "k8s-01",
            "Keeps the cluster equal to what the repository says.",
            _repo(f"{_HOMELAB}k3s/argocd/README.md"),
            ARGOCD_URL,
        ),
        _Check(app="argocd"),
    ),
    (
        Service(
            "external-secrets",
            "External Secrets",
            "k8s-01",
            "Brings secrets from Azure Key Vault into the cluster.",
            _repo(f"{_HOMELAB}k3s/external-secrets/README.md"),
        ),
        _Check(app="external-secrets"),
    ),
    (
        Service(
            "mlflow",
            "MLflow",
            "docker-01",
            "Every experiment, and which model version is in production.",
            _repo(f"{_HOMELAB}mlflow/README.md"),
            MLFLOW_URL,
            Decision(
                "Fully managed in Azure",
                "A database that must stay reachable cannot scale to zero, which costs student "
                "credit for a service that does not need the cloud.",
                QuickLink(
                    "ADR-0013", _repo("mlops/docs/decisions/0013-self-hosted-mlflow-on-homelab.md")
                ),
            ),
        ),
        _Check(http=_MLFLOW_HEALTH_URL),
    ),
    (
        Service(
            "docker",
            "Docker",
            "docker-01",
            "Runs what stays outside the cluster.",
            _repo(f"{_HOMELAB}README.md"),
        ),
        # Docker exports no metrics of its own here. cAdvisor is a container on this engine, so
        # its scrape answering means the engine is running; a cAdvisor-only failure reads as
        # Docker down, which is the cost of not running a separate engine exporter.
        _Check(job="cadvisor"),
    ),
    (
        Service(
            "postgres",
            "PostgreSQL",
            "docker-01",
            "MLflow's database.",
            _repo(f"{_HOMELAB}mlflow/README.md"),
        ),
        _Check(container="mlflow-postgres-1"),
    ),
    (
        # No link to its page, nor to Pushgateway's: neither has a sign-in of its own yet.
        Service(
            "cadvisor",
            "cAdvisor",
            "docker-01",
            "Measures CPU and memory of each container.",
            _repo(f"{_HOMELAB}cadvisor/README.md"),
        ),
        _Check(job="cadvisor"),
    ),
    (
        Service(
            "grafana",
            "Grafana",
            "monitoring-01",
            "Dashboards, and the rules that raise alerts.",
            _repo(f"{_HOMELAB}monitoring/README.md"),
            f"{GRAFANA_URL}/d/homelab-overview/homelab-overview",
        ),
        _Check(http=_GRAFANA_HEALTH_URL),
    ),
    (
        Service(
            "prometheus",
            "Prometheus",
            "monitoring-01",
            "Collects the metrics of every machine and service.",
            _repo(f"{_HOMELAB}monitoring/README.md"),
            PROMETHEUS_UI_URL,
        ),
        _Check(job="prometheus"),
    ),
    (
        Service(
            "pushgateway",
            "Pushgateway",
            "monitoring-01",
            "Holds the results of the daily drift checks.",
            _repo(f"{_HOMELAB}monitoring/README.md"),
        ),
        _Check(job="pushgateway"),
    ),
    (
        Service(
            "proxmox",
            "Proxmox VE",
            "pve01",
            "Runs the three virtual machines on the server.",
            _repo(f"{_HOMELAB}README.md"),
            PROXMOX_URL,
            Decision(
                "One VM for everything",
                "Monitoring would share a failure domain with what it monitors, and could not "
                "report that its own VM is down.",
                QuickLink("ADR-0002", _repo("docs/decisions/0002-proxmox-vm-layout.md")),
            ),
        ),
        _Check(job="node-proxmox"),
    ),
    (
        Service(
            "bankml-api",
            "BankML API",
            "azure",
            "Estimates credit risk and explains each estimate. Sleeps when idle.",
            _repo("mlops/README.md"),
            f"{BANKML_API_URL}/docs",
            Decision(
                "Fly.io, Render or Railway",
                "The design depends on Azure Blob Storage, Key Vault and Container Apps' "
                "scale-to-zero; moving over one quota limit would strand all of it.",
                QuickLink(
                    "ADR-0011",
                    _repo("mlops/docs/decisions/0011-defer-live-azure-deployment.md"),
                ),
            ),
        ),
        _Check(job="bankml-credit-serving"),
    ),
    (
        Service(
            "foundry",
            "Foundry",
            "azure",
            "The language model that drafts explanations and diagnoses.",
            _repo("ai-layer/README.md"),
            "https://ai.azure.com",
        ),
        _Check(),
    ),
    (
        Service(
            "ai-search",
            "AI Search",
            "azure",
            "Finds the right passage of the lab's documentation.",
            _repo("ai-layer/README.md"),
            _portal("Microsoft.Search/searchServices"),
        ),
        _Check(),
    ),
    (
        Service(
            "azure-blob",
            "Blob Storage",
            "azure",
            "Data, models and the log of every prediction.",
            _repo(_AZURE),
            _portal("Microsoft.Storage/StorageAccounts"),
            Decision(
                "Artifacts on docker-01's local disk",
                "The only copy of every model would sit on non-redundant, temporary hardware.",
                QuickLink(
                    "ADR-0013", _repo("mlops/docs/decisions/0013-self-hosted-mlflow-on-homelab.md")
                ),
            ),
        ),
        _Check(),
    ),
    (
        Service(
            "key-vault",
            "Key Vault",
            "azure",
            "Where every password and key is kept.",
            _repo(_AZURE),
            _portal("Microsoft.KeyVault/vaults"),
        ),
        _Check(),
    ),
    (
        Service(
            "email",
            "Email",
            "azure",
            "Sends the letter to the applicant.",
            _repo("credit-desk/README.md"),
            _portal("Microsoft.Communication/CommunicationServices"),
        ),
        _Check(),
    ),
    (
        Service(
            "discord",
            "Discord",
            "outside",
            "Where alerts and notices arrive.",
            f"{_repo(f'{_HOMELAB}monitoring/README.md')}#homelab-infrastructure-alerts",
        ),
        _Check(),
    ),
    (
        Service(
            "github",
            "GitHub",
            "outside",
            "Code, tests, images and deployments.",
            _repo("README.md"),
            REPO_URL,
            Decision(
                "Docker Hub, for the images",
                "Free-tier pull limits are a hazard for a service that cold-starts on every "
                "scale-up, and it adds a second set of credentials.",
                QuickLink(
                    "ADR-0010",
                    _repo("mlops/docs/decisions/0010-github-container-registry-instead-of-acr.md"),
                ),
            ),
        ),
        _Check(),
    ),
    (
        Service(
            "cloudflare",
            "Cloudflare",
            "outside",
            "The tunnel that publishes MLflow with no open port.",
            f"{_repo(f'{_HOMELAB}mlflow/README.md')}"
            "#cloudflare-tunnel-setup-notes-why-the-config-looks-the-way-it-does",
            "https://dash.cloudflare.com",
            Decision(
                "Site-to-site VPN between Azure and the homelab",
                "More than the problem needs: only one endpoint has to be reached, and a tunnel "
                "client is one container.",
                QuickLink(
                    "ADR-0013", _repo("mlops/docs/decisions/0013-self-hosted-mlflow-on-homelab.md")
                ),
            ),
        ),
        # Cloudflare Access answers an anonymous request with 403. Getting that answer means the
        # tunnel is up; a tunnel that is down returns a 5xx from Cloudflare's edge instead.
        _Check(http=_MLFLOW_PUBLIC_URL, http_ok=frozenset({200, 302, 403})),
    ),
    (
        Service(
            "tailscale",
            "Tailscale",
            "outside",
            "The VPN between all the machines.",
            _repo("docs/network/network-topology.md"),
            "https://login.tailscale.com/admin/machines",
        ),
        _Check(tailscale=True),
    ),
]


async def _query(client: httpx.AsyncClient, expr: str) -> list[dict]:
    response = await client.get(f"{PROMETHEUS_URL}/api/v1/query", params={"query": expr})
    response.raise_for_status()
    return response.json()["data"]["result"]


async def _up_by_job(client: httpx.AsyncClient) -> dict[str, bool]:
    # The last scrape within 25 hours, not `up`: the BankML API is scraped daily so it can scale
    # to zero, and an instant `up` query only looks back 5 minutes.
    up: dict[str, bool] = {}
    for row in await _query(client, "last_over_time(up[25h])"):
        job = row["metric"].get("job")
        if job:
            # A job with several targets counts as up only if every target is.
            up[job] = up.get(job, True) and row["value"][1] == "1"
    return up


async def _healthy_apps(client: httpx.AsyncClient) -> dict[str, bool]:
    return {
        row["metric"]["name"]: row["metric"]["health_status"] in ("Healthy", "Progressing")
        for row in await _query(client, "argocd_app_info")
    }


async def _running_containers(client: httpx.AsyncClient) -> dict[str, bool]:
    # cAdvisor drops a container that stopped, so its last sighting is what goes stale.
    seen = await _query(client, 'time() - container_last_seen{job="cadvisor",name!=""} < bool 60')
    return {row["metric"]["name"]: row["value"][1] == "1" for row in seen}


async def _http_ok(client: httpx.AsyncClient, url: str, ok: frozenset[int]) -> bool:
    try:
        response = await client.get(url, follow_redirects=False)
    except httpx.HTTPError:
        return False
    return response.status_code in ok


async def _tailscale_ok() -> bool:
    try:
        await get_tailnet_status()
    except (httpx.HTTPError, RuntimeError, KeyError):
        return False
    return True


# The gauges BankML's performance job pushes (mlops/src/bankml/monitoring/delayed_performance.py).
_PERFORMANCE_QUERY = (
    '{__name__=~"bankml_performance_(test_roc_auc|roc_auc|n_labeled|measured)", domain="credit"}'
)
# DEFAULT_MIN_LABELED in the performance job: below it, nothing is measured yet.
_MIN_LABELED = 500


def model_facts(samples: dict[str, tuple[str, float]]) -> list[Fact]:
    """What the BankML API card says about the model it serves, from the performance gauges:
    metric name -> (model_version, value). Empty when the job has never pushed.
    """
    if "test_roc_auc" not in samples:
        return []
    version, test_roc_auc = samples["test_roc_auc"]
    facts = [Fact("Production model", f"v{version}"), Fact("Test ROC-AUC", f"{test_roc_auc:.3f}")]
    if samples.get("measured", ("", 0.0))[1] == 1 and "roc_auc" in samples:
        facts.append(Fact("Live ROC-AUC", f"{samples['roc_auc'][1]:.3f}"))
    else:
        n_labeled = int(samples.get("n_labeled", ("", 0.0))[1])
        facts.append(Fact("Live ROC-AUC", f"waiting for outcomes, {n_labeled} of {_MIN_LABELED}"))
    return facts


async def _performance_samples(client: httpx.AsyncClient) -> dict[str, tuple[str, float]]:
    response = await client.get(
        f"{PROMETHEUS_URL}/api/v1/query", params={"query": _PERFORMANCE_QUERY}
    )
    response.raise_for_status()
    return {
        row["metric"]["__name__"].removeprefix("bankml_performance_"): (
            row["metric"].get("model_version", ""),
            float(row["value"][1]),
        )
        for row in response.json()["data"]["result"]
    }


async def get_services(discord_links: list[QuickLink]) -> list[Service]:
    async with httpx.AsyncClient(timeout=5.0) as client:

        async def known(reading) -> dict[str, bool]:
            try:
                return await reading
            except (httpx.HTTPError, KeyError, ValueError):
                # Prometheus itself down: what it would have said is unknown, not down.
                return {}

        jobs, apps, containers = await asyncio.gather(
            known(_up_by_job(client)),
            known(_healthy_apps(client)),
            known(_running_containers(client)),
        )
        # A container that stopped long ago is missing from an answer that has the others.
        if containers:
            for _, check in _CATALOG:
                if check.container:
                    containers.setdefault(check.container, False)

        async def status(check: _Check) -> str:
            for name, found in (
                (check.job, jobs),
                (check.app, apps),
                (check.container, containers),
            ):
                if name:
                    return {True: "up", False: "down", None: "unknown"}[found.get(name)]
            if check.http:
                return "up" if await _http_ok(client, check.http, check.http_ok) else "down"
            if check.tailscale:
                return "up" if await _tailscale_ok() else "down"
            return "unknown"

        statuses = await asyncio.gather(*(status(check) for _, check in _CATALOG))
        try:
            bankml_facts = model_facts(await _performance_samples(client))
        except (httpx.HTTPError, KeyError, ValueError):
            bankml_facts = []

    services = []
    for (service, _), service_status in zip(_CATALOG, statuses, strict=True):
        changes: dict = {"status": service_status}
        if service.id == "discord" and discord_links:
            changes["page"] = discord_links[0].url
        if service.id == "bankml-api":
            changes["facts"] = bankml_facts
        services.append(replace(service, **changes))
    return services
