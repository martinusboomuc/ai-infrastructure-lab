# Prometheus and Grafana on monitoring-01

Docker Compose stack for the homelab's own monitoring, per
[ADR-0002](../../../docs/decisions/0002-proxmox-vm-layout.md). Runs on `monitoring-01`
(192.168.1.136).

## Current state

`node_exporter` runs as a systemd service directly on all three VMs (`k8s-01`, `docker-01`,
`monitoring-01`) and on the Proxmox host itself (`pve01`) — a static binary, not a container,
since `k8s-01` runs containerd rather than Docker and a systemd service is the one deployment
method that works identically everywhere, hypervisor included. Prometheus (on `monitoring-01`)
scrapes the three VMs over the LAN and the Proxmox host over its Tailscale address (no other
documented route to it that isn't a LAN IP a DHCP renewal could change under it), and Grafana
visualises all four through the same provisioned "Homelab Overview" dashboard: CPU, memory, disk
and network per host, plus an up/down panel. Every panel is queried by the generic `role` label
each scrape job sets, not hardcoded per host — the Proxmox host required a new scrape target in
`prometheus.yml` and nothing else; the dashboard picked it up automatically.

The Proxmox host is arguably the single most consequential machine to have visibility into —
every VM here runs on top of it — so it not being monitored was a real gap, not a deliberate
simplification, closed once it was noticed rather than left for later.

Prometheus also scrapes BankML's deployed serving app directly over the public internet
(`GET https://bankml-credit-serving.../metrics`, see `mlops/src/bankml/serving/metrics.py`).
`/metrics` needs the `prometheus` client key (mlops ADR-0017). A second provisioned dashboard,
"BankML Serving", shows whether the last scrape succeeded and how long it took, which includes
the cold start.

That job is scraped once a day, not every 15 seconds. Every scrape is a request that wakes the
Container App and keeps a replica billed until the idle cool-down ends.

| Scrape interval | Container Apps cost | Measured |
| --- | --- | --- |
| 15 seconds | about 1.60 EUR a day; it never scaled to zero | 2026-11-19 to 2026-11-24 |
| 1 hour | about 0.20 EUR a day | 2026-11-26 to 2026-11-30 |
| 24 hours | not measured yet | from 2026-12-01 |

An Azure budget alert caught the first on 2026-11-25. The cost of a daily scrape:

- **Prometheus no longer records request traffic.** One sample a day cannot give a rate, and the
  counters restart from zero every time the app scales down, so the request, latency and
  prediction panels were removed. The prediction log is the exact record of what was served,
  and the drift and performance jobs read it.
- **The target-down alert and Nexus read `last_over_time(up[25h])`,** because an instant `up`
  query looks back only 5 minutes. A failed scrape shows until the next one, a day later, and
  an outage between scrapes is not seen by Prometheus at all. The daily replay CronJobs still
  call the API, and their own failures show in their job logs.

This covers host-level metrics (all three VMs and the Proxmox host) and BankML's serving app.
Two more layers sit on the same dashboard: per-container metrics on `docker-01`
(`infrastructure/homelab/cadvisor/`, job `cadvisor`) and pod/deployment-level cluster state on
`k8s-01` (`infrastructure/homelab/k3s/`, job `kube-state-metrics`) — see each directory's own
README for what it deploys and why.

A Prometheus Pushgateway also runs here (port 9091) — `mlops`'s drift job
(`mlops/src/bankml/monitoring/drift.py`, `make drift DOMAIN=credit`) is a one-shot batch job, not
a server Prometheus can scrape directly, so it pushes its results here instead after each run.
Two Grafana alert rules (`grafana/provisioning/alerting/drift.yaml`) watch what lands: one fires
when drift crosses its configured PSI threshold, the other fires if the job hasn't pushed
anything in over 2 days (silently-stopped-running is otherwise invisible with a Pushgateway,
since it just keeps returning the last value forever). Both verified firing for real against a
real drift run, not just provisioned and assumed to work.

The performance job (`mlops/src/bankml/monitoring/delayed_performance.py`, mlops ADR-0021) pushes
here the same way. `grafana/provisioning/alerting/performance.yaml` fires when the production
model's ROC-AUC on replayed applicants with known outcomes is more than 0.05 below its test
ROC-AUC, and when the job has not pushed a heartbeat in over 2 days.

A third provisioned dashboard, "BankML Model Performance", puts the model in one place: the
production version and its test metrics, live ROC-AUC and PR-AUC against test, recall and alert
rate of the logged decisions, the count of predictions with known outcomes, drift per kind, and
the ten highest feature PSI values. Until a newly promoted version has 500 predictions with
outcomes, about ten days, its live panels are empty and the count shows the progress.

Alerts actually reach somewhere: a Discord contact point, with the default notification policy
routed to it. Grafana's generic webhook contact point sends its own fixed JSON envelope with no
way to reduce it to a plain-text body — confirmed by inspection (pointing a temporary contact
point at a URL that echoed back exactly what Grafana sent), not assumed — so a plain webhook
target like ntfy.sh would just show a raw JSON dump, not a clean message. Discord has native,
well-formatted support built into Grafana, so that's what's wired up; verified with a real test
notification landing in the channel.

The contact points and the notification tree are provisioned from
`grafana/provisioning/alerting/notifications.yaml`, like the rules and dashboards
([ADR-0006](../../../docs/decisions/0006-grafana-notifications-as-code.md)). The Discord webhook
URLs are credentials, so the file reads them from the environment, and they live only in this
host's `.env` (`DISCORD_BANKML_WEBHOOK_URL`, `DISCORD_HOMELAB_WEBHOOK_URL`; see
`.env.example`). `docker-compose.yml` uses `${VAR:?}` for both, so Compose refuses to start
Grafana when either is missing instead of provisioning an empty URL over a working one.

Each message about a firing alert starts with a link to the Alerts page in Nexus, where an
administrator can ask the incident copilot for a diagnosis. It opens only on a device on the
tailnet, and after a sign-in.

Until 2026-11-15 these were created once through Grafana's API and lived only in its database,
because a committed file seemed to need either the secret itself or a placeholder that would
overwrite it on restart. Environment interpolation removes both problems, and with it the last
thing in Grafana's database that could not be rebuilt from this repository. What is left there
is the Nexus service account token, which is recreated by hand (nexus/README.md).

Switching an existing Grafana over is not automatic. On 2026-11-15 Grafana refused to start and
restarted in a loop with `Failed to provision alerting error="contact points: cannot change
provenance from 'api' to 'file'"`: it will not let a file take over objects the API created. A
throwaway Grafana with an empty database had not shown this. The fix was to stop Grafana, copy
`grafana.db`, mark those records as file-provisioned, and start it again:

```sql
update provenance_type set provenance = 'file'
where provenance = 'api' and record_type in ('contactPoint', 'route');
```

A fresh deploy never hits this, since nothing is created through the API first.

### BankML API key

The BankML API's `/metrics` needs the `prometheus` client key
([mlops ADR-0017](../../../mlops/docs/decisions/0017-per-client-api-keys.md)). Prometheus reads it
from `secrets/bankml-api-key` on this host, which is gitignored and mounted read-only. The file
holds only the key, and Prometheus runs as `nobody`, so it is owned by uid 65534:

```bash
mkdir -p secrets && read -s KEY && printf %s "$KEY" > secrets/bankml-api-key && unset KEY
sudo chown 65534:65534 secrets/bankml-api-key && sudo chmod 400 secrets/bankml-api-key
```

### Homelab infrastructure alerts

`grafana/provisioning/alerting/homelab.yaml` — separate from `drift.yaml`, its own "Homelab"
folder, not "BankML" — covers the infrastructure this whole platform runs on, not any one
application: a target going unreachable (any `node-*`/`cadvisor`/`kube-state-metrics`/
`bankml-credit-serving` scrape failing for 2m), sustained high CPU or memory on any host (>90%
for 10m — long enough that a real but short-lived burst, like the ~80% proxmox spike seen during
Phase 6 work, doesn't page anyone), a root filesystem over 85% full, and a k3s pod stuck
`Failed`/`Unknown` for 5m. Every rule is multi-dimensional — one rule evaluates against every
host/pod at once via each series' own `role` (or `pod`/`namespace`) label, and fires one
independent, correctly-labeled alert per actual offender, not one generic "something's wrong"
notification. `noDataState: OK` throughout, deliberately: a host with no CPU/memory/disk data is
already caught by the "target down" rule — treating missing data as *also* alerting under three
more rules would triple-page for the same one underlying cause.

Routed to a **second, separate** Discord channel from BankML's drift alerts — infrastructure
noise and a specific application's model-quality signal are different audiences even when one
person is reading both, and mixing them into one channel is exactly the "everything dumped into
#general" problem worth fixing. The route is the nested policy in `notifications.yaml`: anything
in the Homelab folder goes to `discord-homelab-alerts`, and everything else falls through to the
root receiver, `discord-alerts`, which in practice is the BankML folder.

## Deploying

`node_exporter` first, on each of the three VMs **and on the Proxmox host itself**, over SSH:

```bash
curl -sL -o node_exporter.tar.gz \
  https://github.com/prometheus/node_exporter/releases/download/v1.8.2/node_exporter-1.8.2.linux-amd64.tar.gz
tar xzf node_exporter.tar.gz
sudo mv node_exporter-1.8.2.linux-amd64/node_exporter /usr/local/bin/node_exporter
sudo useradd --no-create-home --shell /usr/sbin/nologin node_exporter
sudo tee /etc/systemd/system/node_exporter.service >/dev/null <<'EOF'
[Unit]
Description=Prometheus Node Exporter
After=network.target

[Service]
User=node_exporter
Group=node_exporter
Type=simple
ExecStart=/usr/local/bin/node_exporter

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now node_exporter
rm -rf node_exporter.tar.gz node_exporter-1.8.2.linux-amd64
```

On the Proxmox host (`root@100.115.148.123`), drop every `sudo` — Proxmox doesn't provision a
separate sudo user by default, so this runs directly as `root`.

Then the stack itself, on `monitoring-01`:

```bash
git clone https://github.com/martinusboomuc/ai-infrastructure-lab.git
cd ai-infrastructure-lab/infrastructure/homelab/monitoring
cp .env.example .env
# edit .env with a real GRAFANA_ADMIN_PASSWORD

docker compose up -d
```

Check it came up:

```bash
docker compose ps
curl http://localhost:9090/-/healthy
curl http://localhost:3000/api/health
```

## Using it

- Prometheus: `http://192.168.1.136:9090` — Status > Targets should show all five jobs
  (`prometheus`, `node-k8s-01`, `node-docker-01`, `node-monitoring-01`, `bankml-credit-serving`)
  as `UP` — `bankml-credit-serving` only once the deployed Container App has been redeployed with
  the `/metrics` route.
- Grafana: `http://192.168.1.136:3000` — log in as `admin` with `GRAFANA_ADMIN_PASSWORD`. Both the
  Prometheus data source and the two dashboards ("Homelab Overview", "BankML Serving") are
  provisioned automatically, not added by hand — editing either in the UI won't persist across a
  container recreate, since both are owned by files in `grafana/provisioning/`.

## Updating

```bash
cd ai-infrastructure-lab/infrastructure/homelab/monitoring
git pull
docker compose up -d --build
```

A change to `prometheus.yml` or anything under `grafana/provisioning/` needs a restart to be
picked up:

```bash
docker compose restart prometheus grafana
```

## Tearing down

```bash
docker compose down
```

Add `-v` to also delete Prometheus's TSDB and Grafana's own database (dashboards created by hand
in the UI, if any) — not just stop the containers.

## What's still open

- The BankML scrape target is a hardcoded Azure FQDN in `prometheus.yml`, not derived from
  anything — if the Container App is ever recreated with a different auto-generated hostname
  segment, this needs a manual update.
- `node_exporter`'s IP-based scrape targets in `prometheus.yml` are DHCP leases, not static
  reservations, same caveat as `docs/architecture/homelab-architecture.md`'s VM layout table.
- **Known Grafana limitation, not ours to fix:** a "Resolved" Discord notification can show the
  raw, unrendered `{{ $labels.x }}` template instead of real values, if a Grafana restart happens
  while that specific alert is actively firing — annotations aren't persisted across a restart,
  only the raw template is, so the later resolve notification has nothing rendered to send.
  Confirmed as an open upstream bug,
  [grafana/grafana#114973](https://github.com/grafana/grafana/issues/114973), not something in
  this repo's rule config — the **Firing** notification (the one that actually matters when
  responding to a real problem) always renders correctly; only a resolve notification sent across
  a restart is affected, and restarting Grafana mid-incident is inherently rare in normal
  operation.
