# Runbook: Homelab target down

**Alert:** `homelab-target-down`, severity critical, in
`infrastructure/homelab/monitoring/grafana/provisioning/alerting/homelab.yaml`.
**Fires when:** a Prometheus scrape target's last `up` sample is 0 for 2 minutes. One alert per
target, labelled with `job` and `role`. Prometheus itself and the Pushgateway are excluded.
**Most frequent alert so far:** 7 firings by 2026-12-21.

## What it means

Prometheus on `monitoring-01` could not scrape the target. Either the host is down or
unreachable, or the exporter on it stopped. The alert does not say which; the first check does.

| `job` | Target | What runs there |
|---|---|---|
| `node-k8s-01`, `node-docker-01`, `node-monitoring-01` | each VM, port 9100 | `node_exporter`, a systemd service |
| `node-proxmox` | the Proxmox host over Tailscale, port 9100 | `node_exporter` on the host |
| `cadvisor` | `docker-01:8080` | the cAdvisor container |
| `kube-state-metrics` | `k8s-01:30080` | a k3s Deployment, NodePort 30080 |
| `argocd` | `k8s-01:30082` | Argo CD's metrics, NodePort 30082 |
| `bankml-credit-serving` | the Azure Container App | the BankML API, scraped once a day |
| `azure-openai-hour`, `-day`, `-latency`, `-requests` | `k8s-01:30083` | the azure-metrics-exporter, a k3s Deployment that reads Azure Monitor (ADR-0017) |

## First checks

1. See which targets are down and the scrape error: <http://monitoring-01:9090/targets>.
2. If several `node-*` targets on different hosts are down at once, suspect `monitoring-01` or
   the network rather than each host.
3. For a single `node-*` target, look at what else runs on that host. If it is still up, the host
   is up and the exporter is the problem: `k3s` and Nexus run on `k8s-01`; MLflow and Docker on
   `docker-01`; Prometheus and Grafana on `monitoring-01`. Only when those are down too is the
   host itself the likely cause.

## `node-*`: a VM or the Proxmox host

From the Mac, with Tailscale connected:

```bash
ssh k8s-01        # or docker-01, monitoring-01, pve01
```

On the host:

```bash
systemctl status node_exporter --no-pager
curl -s localhost:9100/metrics | head -3
```

- **Service stopped or failed:** `sudo systemctl restart node_exporter`, then
  `journalctl -u node_exporter -n 50 --no-pager` for the reason.
- **SSH fails:** the host is down or off the tailnet. Check the VM in the Proxmox UI over
  Tailscale. A VM that does not boot is covered by `docs/runbooks/credentials-and-k8s-01-rebuild.md`
  for `k8s-01`.
- **Service running and `curl` answers locally:** the problem is between Prometheus and the host.
  From `monitoring-01`, `curl -s <host-ip>:9100/metrics | head -3`. Prometheus scrapes the VMs on
  their LAN addresses (`infrastructure/homelab/monitoring/prometheus.yml`), so a changed DHCP
  address breaks the scrape while Tailscale still works.

## `cadvisor`

On `docker-01`:

```bash
docker ps --filter name=cadvisor
cd ~/ai-infrastructure-lab/infrastructure/homelab/cadvisor && docker compose up -d
```

## `kube-state-metrics` or `argocd`

On `k8s-01`:

```bash
sudo k3s kubectl -n kube-system get pods -l app.kubernetes.io/name=kube-state-metrics
sudo k3s kubectl -n argocd get pods
sudo k3s kubectl get svc -A | grep -E '30080|30082'
```

A pod that is not running also fires `homelab-k3s-pod-not-running`; follow
[that runbook](homelab-k3s-pod-not-running.md). Both are deployed by Argo CD from Git, so fix them
in Git, not with `kubectl edit`: self-heal reverts manual changes.

## `azure-openai-*`

The four jobs scrape one exporter with different parameters. All four down means the exporter
pod or its NodePort; one down while the others are up means that job's parameters or Azure's
answer to them. The scrape error on the targets page says which: a `400` is the exporter refusing
a parameter, and its log names it.

On `k8s-01`:

```bash
sudo k3s kubectl -n azure-metrics get pods
sudo k3s kubectl -n azure-metrics logs deploy/azure-metrics-exporter --since=15m | grep -E 'WARN|ERROR'
```

- **Pod running, log shows an authentication error:** the workload identity federation failed.
  Check the `AZURE_CLIENT_ID` in `infrastructure/homelab/k3s/azure-metrics-exporter/` against
  `terraform output azure_metrics_exporter_client_id`, and that the k3s issuer's discovery
  document is still published (`docs/decisions/0015`).
- **`EOF` after about 10 s, nothing in the log:** the exporter's HTTP server closed the response
  before Azure answered. `SERVER_TIMEOUT_WRITE` in the Deployment sets that limit; it must stay
  under the job's `scrape_timeout`.
- **`invalid duration`:** `cache` takes a Go duration (`5m`), while `interval` and `timespan`
  take ISO 8601 (`PT1H`).

Nothing in the lab depends on these metrics but the "LLM usage and cost" dashboard; Azure keeps
recording them, so nothing is lost while the exporter is down.

## `bankml-credit-serving`

The API is scraped once every 24 hours, so this alert can stay for up to a day after the API is
fixed, until the next scrape succeeds.

```bash
URL=https://bankml-credit-serving.delightfulgrass-66b6c9e3.spaincentral.azurecontainerapps.io
curl -s --max-time 180 -o /dev/null -w "health %{http_code}\n" $URL/health
```

- **`000` after 180 s:** the API stops at startup when it cannot load the Credit Risk model, which
  it reads from the `serving-models` Blob container (mlops ADR-0030). The Container App's console
  log names the blob or the hash that failed. To publish the production models again, run
  `python -m bankml.registry.publish` from `mlops/` on `docker-01`.
- **`200` on `/health` but the scrape fails:** the scrape authenticates with the `prometheus` API
  key in `monitoring-01`'s `secrets/bankml-api-key`. A `401` means that key was rotated without
  updating the file; see the API key section of `docs/runbooks/credentials-and-k8s-01-rebuild.md`.

## Resolved when

The target shows `UP` on <http://monitoring-01:9090/targets> and the alert returns to Normal in
Grafana within a few minutes.

## Demo and test

The Task 6 demo uses this alert. On `k8s-01`, `sudo systemctl stop node_exporter` makes
`node-k8s-01` fire after the 2-minute pending period, and `sudo systemctl start node_exporter`
resolves it.
