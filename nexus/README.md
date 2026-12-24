# Nexus

> A live, visual command center for the homelab — infrastructure topology today, MLflow model and
> feature browsing next, a local-LLM copilot last.

Grafana already answers "is anything broken." Nexus answers a different question: "what does my
system actually look like, and what's running where" — a designed, explorable view over the same
underlying data (Tailscale presence, Prometheus health, eventually MLflow's model registry and
BankML's feature metadata), not another set of generic metric panels.

**Status:** Phase 1 (topology + presence), running on the k3s cluster on `k8s-01` and reachable
at `https://k8s-01.tailfb8c1f.ts.net/` over the tailnet, behind a sign-in. See
`infrastructure/homelab/monitoring/` for the Grafana/Prometheus stack this reads from.

## Why a separate app, not another Grafana dashboard

Grafana is built around metrics and panels. This is built around homelab *objects* — a VM, a
model, a feature — as first-class, clickable things, with room to grow into an AI-assisted
exploration tool (ask a locally-hosted LLM about a specific feature or model, grounded in that
model's real MLflow metadata) that a generic dashboarding tool has no natural place for.

## Architecture

```text
nexus/
├── backend/    FastAPI — aggregates live Tailscale presence + Prometheus health into one API
└── frontend/   React + Vite + three.js — renders it as a live globe, with pages for models, alerts and services
```

The first page is a globe (`frontend/src/globe/`, three.js) that shows where the lab runs: the
homelab in Faro, Azure in Spain Central, the personal devices on the VPN, and the four services
other companies run. Its light is the sun's real position over the homelab, or day or night by
choice. A click on the homelab or Azure goes down to it.

- **A device appears within five seconds of joining the VPN.** The page asks every 2.5 seconds.
  The backend asks Tailscale at most every 2 seconds, however many pages are open, and rests for a
  minute if Tailscale says it was asked too often.
- **The city of a device is an estimate.** Tailscale tells which of its relays a device is nearest
  to, and the backend has one city for each (`backend/app/topology.py`). The device's public
  address stays in the backend.
- **The labels are HTML over the drawing,** so they can be reached with the keyboard and read aloud.
  A browser without WebGL 2 gets the same places and links as a plain page, and a person who asks
  for less motion gets none.
- **The images are NASA's,** in the public domain
  ([sources](frontend/src/globe/textures/README.md)). The page loads nothing from outside the lab.

Behind the homelab is still the earlier 3D room (`frontend/src/world/`, react-three-fiber), until
the machines and services have their pages in the new design
([roadmap](../docs/roadmap/frontends.md)). The hypervisor is the rack and each VM is a chassis
mounted in it, with CPU, memory and disk on its front display. Every tool in the service catalog
stands on a plinth as its logo extruded into a solid, with its live status as the band of light
under it. A firing alert pulses the object it names red and lights a beacon in the room.

The BankML API's card also shows the model it serves: the production version, its test ROC-AUC,
and its live ROC-AUC on replayed applicants with known outcomes, or how many of the 500 needed
have arrived (mlops ADR-0021). The backend reads them from the gauges the performance job pushes,
and links to the "BankML Model Performance" Grafana dashboard.

The **Models** page shows each model the bank runs, Credit Risk and Fraud
Detection. For each one it shows:

- what the model decides;
- which version serves, with its test metrics;
- whether that version passed the promotion gate, or failed it and was promoted by hand with a
  written reason (mlops ADR-0024);
- its live ROC-AUC, or how far it is from being measured;
- whether its inputs drifted;
- every registered version, with its aliases and a link to it in MLflow.

The backend reads the MLflow registry over the LAN (`MLFLOW_API_URL`) and the monitoring gauges
from Prometheus. It only reads; promotion stays a command run on `docker-01`.

Below the models is a test bench (mlops ADR-0025). It offers 50 real held-out applicants or
transactions per model, each with what actually happened to it. Any field can be changed before
sending the case to the production model. The result shows the score, the threshold, the
decision and the reason codes.

- **The requests go through the backend,** with the `nexus` API key from the Secret
  `bankml-api-key`, and as `X-Traffic-Source: test`, which drift and performance monitoring skip.
- **The browser never holds a key.**
- **The examples are read through a read-only SAS URL per domain,** from the Secret
  `bankml-examples`. Both Secrets are optional: without them the bench says what is missing.

## Who may do what

Nexus answers signed-in people only
([ADR-0022](../docs/decisions/0022-sign-in-with-entra-id.md)). The gateway in front of it handles
the sign-in and passes on the person's Entra ID token. The backend verifies that token on every
request: signature, audience, issuer, expiry and role (`backend/app/auth.py`). A request that
reaches the backend some other way gets a 401.

- **Analyst and administrator:** every page, and the test bench.
- **Administrator only:** starting the copilot, and approving or rejecting its message. The run
  records the names, taken from the token and never from the request.
- **The copilot's tools** read as an analyst, with a token the backend makes for itself at every
  start. The copilot cannot approve its own message.

## The incident copilot

The **Alerts** page also holds the incident copilot
([ADR-0014](../docs/decisions/0014-incident-copilot-with-its-own-tool-loop.md)). `Diagnose` on
a firing alert starts a run:

- **It reads the alert again from Grafana,** so a run only sees what Grafana says.
- **It gathers evidence** with the lab's four reading tools from `ailayer.tools`: firing alerts,
  service health, model metrics and `search_docs`. The tools call this backend from inside the
  pod.
- **It drafts a diagnosis,** with each piece of evidence tied to the tool call it came from, the
  runbook, the next steps and a Discord message.
- **Code checks the draft** before it is shown. A draft is rejected if it cites a call the run did
  not make, names a runbook the run did not see, or has a message that is over 1,800 characters or
  mentions someone.
- **The run is bounded:** at most 6 tool calls, 8 model calls and 120 seconds, and one run at a
  time.

The message can be edited, then approved or rejected. Only an approval posts it to
`#homelab-alerts`, once, through the copilot's own webhook from the Secret
`discord-copilot-webhook`, with every Discord mention disabled. Each run is one JSON record in the
`copilot` Blob container: the alert, every model and tool call with tokens and latency, the draft,
and the review. The backend reaches Foundry, AI Search and Blob as the Entra ID identity
`nexus-copilot`, with no credential in the cluster
([ADR-0015](../docs/decisions/0015-k3s-workloads-reach-azure-with-workload-identity.md)).

What it costs and does not do:

- A copilot run costs four model calls or so on `gpt-4.1-mini`; the run records show the tokens.
- A run started or reviewed before Nexus had a sign-in does not say by whom.
- three.js adds about 220 kB gzipped, and the globe's images 0.9 MB on a phone or 2.5 MB on a large
  screen. Both load after the page shows its text.
- An alert is matched to an object by finding the object's id or name in the alert's target and
  name. An alert that matches nothing is still listed and still lights the beacon.
- Logos come from the `simple-icons` package and remain their owners' trademarks. Tools with no
  mark there (cAdvisor, Azure Blob Storage, the BankML API) get a small modelled object instead.

Apart from the copilot's runs, which are stored in Blob as they finish, the backend holds no
state of its own. Every other response is computed fresh from the same sources Grafana already
reads (the exact same PromQL, so a number here never disagrees with what Grafana shows), so it can
be restarted or redeployed with nothing to lose. A run in progress during a restart is lost and
must be started again.

## Running locally (dev servers, hot reload)

```bash
cd backend && uv sync && uv run uvicorn app.main:app --port 8000
cd frontend && npm install && npm run dev
```

To work on the frontend against the deployed backend instead of a local one:

```bash
cd frontend && NEXUS_API_TARGET=https://k8s-01.tailfb8c1f.ts.net \
  NEXUS_TOKEN="$(az account get-access-token --scope 751a7189-f0e4-4759-bde8-fa5bb70eee51/.default --query accessToken -o tsv)" \
  npm run dev
```

The token is yours, from `az login`, with your role in the lab, and lasts about an hour. A local
backend needs one too, and `SIGN_IN_CLIENT_ID` and `SIGN_IN_TENANT_ID` as set in
`deploy/k8s/kustomization.yaml`. Without them it refuses every request.

The frontend's own code only ever calls a relative `/api/...` path — Vite's dev server proxies
that to the backend on `:8000` (`vite.config.ts`), the same way nginx does in production
(`frontend/nginx.conf`). No IP address or hostname is ever baked into the frontend at all, in
either environment — found the hard way once already: an earlier version baked in a specific
address at build time, which worked from the LAN and silently failed once the page was loaded
from anywhere else.

The backend reads tailnet presence from the Tailscale API, so it needs a read-only OAuth client
in the environment (`TS_OAUTH_CLIENT_ID`, `TS_OAUTH_CLIENT_SECRET`). For the full stack on one
host, put both in `nexus/.env` (git-ignored) and run `docker compose up -d --build`; the
frontend is then on `:8081`.

## Deploying

Nexus runs on k3s, from the Kustomize manifests in `deploy/k8s/`. The reasoning is in
[ADR-0003](../docs/decisions/0003-nexus-on-k3s.md).

1. A push to `main` that touches `backend/`, `frontend/` or `ai-layer/` builds both images and pushes them to
   GHCR, tagged with the commit's first 12 SHA characters (`.github/workflows/nexus-images.yml`).
2. A release is a commit that sets those tags in `deploy/k8s/kustomization.yaml`.
3. Argo CD's `nexus` Application applies it within about three minutes of the push
   ([ADR-0007](../docs/decisions/0007-argocd-gitops-on-k3s.md)). Its sync and health are at
   `http://k8s-01/argocd`. Nothing is applied by hand.

The backend's five Secrets are created from Key Vault `boomlab-k3s-kv` by the External Secrets
Operator, as `deploy/k8s/external-secrets.yaml` describes
([ADR-0019](../docs/decisions/0019-k3s-secrets-from-key-vault-with-external-secrets.md)). Three of
them hold values created in another system's console:

- **`tailscale-oauth`:** an OAuth client from the Tailscale admin console (Settings, Trust
  credentials) with only the `devices:core:read` scope.
- **`grafana-token`:** a token of a Grafana service account with the Viewer role (Administration,
  Users and access, Service accounts). The alerts view reads active alerts with it.
- **`discord-copilot-webhook`:** a webhook of the copilot's own, separate from Grafana's, so
  revoking one leaves the other working. In Discord, `#homelab-alerts`, Edit Channel,
  Integrations, Webhooks, New Webhook, named `Nexus copilot`.

How to store or change a value is in
[the credentials runbook](../docs/runbooks/credentials-and-k8s-01-rebuild.md).

The Discord channel links in the same view are set in `deploy/k8s/kustomization.yaml`
(`DISCORD_HOMELAB_CHANNEL_URL`, `DISCORD_BANKML_CHANNEL_URL`). A channel URL only opens the
channel for members of the server, so it is not a secret. The webhook URLs Grafana posts to are,
and Nexus never reads them; the copilot's webhook is the only one it holds.

Inside the cluster the backend is a ClusterIP Service with no external exposure. nginx
reverse-proxies `/api/` to it. Traefik routes HTTPS to nginx after the sign-in, and only redirects
port 80 there.

## Roadmap

1. **Topology + presence** (done) — live node graph: the Proxmox host, its three VMs, and
   personal devices (MacBook, iPhone) shown only while actually connected to the tailnet.
2. **Deployment** (done) — containerized, first on `docker-01` under Compose, now on k3s with
   images built by CI (ADR-0003). Not yet reachable at its own subdomain through the existing
   Cloudflare Tunnel.
3. **Quick-launch per node** (done) — click a node, get a detail panel with its live status,
   health, and direct links out to the real tool it represents: Grafana's dashboard and a
   Prometheus query scoped to that node's `role` for every monitored host, plus the Proxmox web
   UI on `pve01` and MLflow on `docker-01`. The Discord alert channels are deliberately not
   linked — the webhook URL is a credential and isn't in this repository (see
   `infrastructure/homelab/monitoring/README.md`), and no separate, safely-linkable channel URL
   is documented anywhere else.
4. **Service catalog and alerts** (done) — a Services view with every tool the lab runs or
   depends on, grouped by layer, each with a live status, links out to it, and the alternative it
   was chosen over where an ADR records one. An Alerts view lists what Grafana is currently
   firing and links to the Discord channels those alerts land in. Not yet: GitHub Actions run
   status, which needs a GitHub token.
5. **MLflow and feature browsing** — select a registered model, see its real metrics, model card,
   and the features it was trained on, grounded in the same data the training pipeline itself
   produces (`features.parquet`, Evidently drift reports, SHAP reason codes).
6. **Local LLM copilot** — deliberately last. A real NVIDIA GTX 1650 Super (4GB VRAM) sits unused
   on the Proxmox host, enough for a real local model (a 7-8B model at 4-bit quantization, or
   smaller comfortably) once GPU passthrough is set up — a separate hardware decision, not a
   software one, which is why it's sequenced after everything the chat feature would need to be
   useful already exists.
