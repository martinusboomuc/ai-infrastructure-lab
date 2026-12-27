# Nexus

> One page for the whole lab: where it runs, what runs on it, whether it is up, and the way into
> each service.

![The globe: the homelab in Portugal, Azure in Spain, a laptop connected over the VPN, and the outside services the lab uses](../docs/images/nexus-globe.webp)

Grafana already answers "is anything broken." Nexus answers a different question: "what does my
system actually look like, and what's running where". It reads the same sources: Tailscale for
presence, Prometheus for health, MLflow for the models.

**Status:** running on the k3s cluster on `k8s-01` and reachable at
`https://k8s-01.tailfb8c1f.ts.net/` over the tailnet, behind a sign-in. What comes
next is in the [roadmap](../docs/roadmap/frontends.md).

## Why a separate app, not another Grafana dashboard

Grafana is built around metrics and panels. Nexus is built around the lab's objects: a machine, a
service, a model. It is also where a person acts, by testing a model or reviewing the copilot's
message, which a dashboard has no place for.

## Architecture

```text
nexus/
├── backend/    FastAPI — aggregates live Tailscale presence + Prometheus health into one API
└── frontend/   React + Vite + three.js: the globe, and pages for decisions, models, alerts and
                the services
```

The first page is a globe (`frontend/src/globe/`, three.js) that shows where the lab runs: the
homelab in Faro, Azure in Spain Central, the personal devices on the VPN, and the four services
other companies run. Its light is the sun's real position over the homelab, or day or night by
choice. Every page has the same stars behind it at any hour: in space, day is the sun on the Earth
and not a blue sky. A click on the homelab or Azure goes down to it.

- **A device appears within five seconds of joining the VPN.** The page asks every 2.5 seconds.
  The backend asks Tailscale at most every 2 seconds, however many pages are open, and rests for a
  minute if Tailscale says it was asked too often.
- **The city of a device is an estimate.** Tailscale tells which of its relays a device is nearest
  to, and the backend has one city for each (`backend/app/topology.py`). A phone on mobile data can
  reach the internet through another country, so while the laptop is connected the phone is shown
  where the laptop is. The device's public address stays in the backend.
- **The labels are HTML over the drawing,** so they can be reached with the keyboard and read aloud.
  Opening a page moves the keyboard to its heading, and Escape goes back up.
- **Nothing depends on 3D.** A browser without WebGL 2 gets the same places and links as plain
  pages. When a phone takes the graphics away from a page in the background, the page draws again on
  return. A person whose system asks for less motion gets none.
- **The images are NASA's,** in the public domain
  ([sources](frontend/src/globe/textures/README.md)). The page loads nothing from outside the lab.

The homelab opens as a rack (`frontend/src/pages/HomelabPage.tsx`): the physical server with its
three machines, each with its live CPU and memory on the front. A machine slides out and shows the
services it runs. Azure has a page of the same kind.

![The homelab as a rack with three machines, and the shares of memory and disk below it](../docs/images/nexus-homelab.webp)

Under the rack is how the server is divided: the 16 GB of RAM, the SSD and the hard disk, with the
share of each machine and how much of it is in use. The use comes from Prometheus. The shares are in
`frontend/src/hardware.ts`, and a test compares them with the homelab's Terraform.

The page of `docker-01` also lists the training data kept there: each file, its size, and the tables
the models train on. The sizes are in `frontend/src/datasets.ts`, and a test compares them with the
ones DVC recorded.

The **Services** page lists the 25 services the lab runs or depends on, by where they run. They come
from one catalog, `backend/app/services.py`. For each service it has the page, the README, a live
status, and the alternative it was chosen over where an ADR records one.

- **A click on a service opens a card** that says what it is, with its README and, when it has one,
  its own page.
- **Docker, PostgreSQL and k3s have no page of their own, so Nexus has a look inside each**
  (`backend/app/inside.py`): the containers with their RAM and CPU, what takes the space in MLflow's
  database, and the cluster's applications, daily jobs and storage. It is read from Prometheus, so
  Nexus needs no access to any of them and can change nothing in them.
- **cAdvisor and Pushgateway have a page, but the catalog does not link it,** because neither has a
  sign-in.
- **A status is measured or it is "not measured".** It comes from Prometheus, from Argo CD's health
  of the application, or from asking the service itself. Foundry, AI Search, Blob Storage, Key
  Vault, email, GitHub and Discord have no check.
- **The objects are drawn on one canvas behind the page** (`frontend/src/stage/`). The page lays out
  empty boxes and the canvas draws a model over each box on screen. The text and the links are HTML,
  so without WebGL 2 the page loses the objects and nothing else.

The catalog also carries facts about the model the BankML API serves, for the copilot: the
production version, its test ROC-AUC, and its live ROC-AUC on replayed applicants with known
outcomes, or how many of the 500 needed have arrived (mlops ADR-0021). The backend reads them from the gauges the performance job pushes.
The Models page shows the same gauges.

The **Decisions** page (`frontend/src/pages/DecisionsPage.tsx`) shows what happens to a loan
application and to a card payment, step by step, with the service that does each one. The sheets on
the line between two steps are the cases waiting there. The browser asks the Desk for
those numbers, with the viewer's own session, so Nexus holds no access to the CRM and never learns
whose they are
([ADR-0025](../docs/decisions/0025-nexus-reads-the-waiting-cases-from-the-credit-desk.md)). The
two paths ask separately, so one still has its numbers when the CRM or the Desk's database is down.

![The five steps of a loan application, with 16 waiting for an analyst](../docs/images/nexus-decisions.webp)

The **Models** page (`frontend/src/pages/ModelsPage.tsx`) has one side for loan applications and one
for card payments. For the model that decides each it shows:

- **How good it is, in plain words:** how often it tells a good case from a bad one, how many
  defaults or frauds are among the cases it sends to a person, and whether new cases still look like
  the ones it learned from. In production it is measured on replayed cases with a known outcome.
- **A case to try** (mlops ADR-0025), described below.
- **The data behind it:** how many rows were for training, validation and test, how many were left
  out, and why, with their dates and their share of defaults or frauds.
- **Every fact it looks at,** by a readable name, with two measurements. How often it was among the
  five strongest reasons comes from the 50 test cases the training run explained with SHAP: a small
  sample, and a count rather than an exact weight. How much it changed since training is its PSI in
  the last drift check, read as no change below 0.1 and as changed above 0.2.
- **What the values of each fact do to the estimate,** for the credit model, which is a scorecard:
  its ranges, how far each one raises or lowers the risk, and how many of those applications
  defaulted in training. The two can disagree, because the model weighs all the facts together. The
  training run logs the ranges as `feature_bins.json` (`mlops/src/bankml/evaluation/bins.py`).
- **Every version,** with its checks before release and the reason it was promoted (mlops ADR-0024).

![The credit model: how good it is in plain words, and a case to try](../docs/images/nexus-models.webp)

The numbers are those of the MLflow run that made the version in production. The backend reads the
registry and the run over the LAN (`MLFLOW_API_URL`), and the monitoring gauges from Prometheus. It
only reads; promotion stays a command run on `docker-01`. The dates and the names are in
`frontend/src/bank/words.ts`, and a test compares them with `mlops/configs`, so a model with a new
feature fails the build until the page has a name for it.

The form offers 50 held-out applications or payments per model. Its fields have the words and units
of the bank (`frontend/src/bank/form.ts`): an age in years, where the data counts days, and a
distance from home, where it has coordinates. What is not changed is sent exactly as recorded. The
answer shows the score against the limit for a review, what moved it and in which direction, and how
the case really ended.

The BankML API scales to zero, and starting it usually takes one to three minutes, most of it Azure
pulling the image. It has taken seven. So opening the page already wakes it (`/api/bankml/ready`),
and a case is sent only when it answers.

- **The requests go through the backend,** with the `nexus` API key from the Secret
  `bankml-api-key`, and as `X-Traffic-Source: test`, which drift and performance monitoring skip.
- **The browser never holds a key.**
- **The examples are read through a read-only SAS URL per domain,** from the Secret
  `bankml-examples`. Both Secrets are optional: without them the page says what is missing.

The **Ask** page (`frontend/src/pages/AskPage.tsx`) answers a question from the lab's documentation
([ADR-0027](../docs/decisions/0027-questions-about-the-lab-in-nexus.md)). `backend/app/ask.py` calls
`ailayer.ask`, which finds the sections, asks the language model and checks what it cites.

![An answer with a source number after each statement, and the sections it rests on](../docs/images/nexus-ask.webp)

- **Each answer shows the sections it rests on,** with their text and a link to the document. A
  decision that another one replaced is marked.
- **The page names the technique, RAG, and shows its four steps** before the first question.
- **What the documentation does not cover is not answered,** and an answer that fails its checks is
  not shown.
- **A person has 50 questions a day,** of up to 300 characters. The counts are in memory, so a
  restart sets them to zero.
- **The question goes to the model in Azure and is not stored or logged by Nexus.** The page asks
  people to leave out personal data; nothing in code can check that they do.

## Who may do what

Nexus answers signed-in people only
([ADR-0022](../docs/decisions/0022-sign-in-with-entra-id.md)). The gateway in front of it handles
the sign-in and passes on the person's Entra ID token. The backend verifies that token on every
request: signature, audience, issuer, expiry and role (`backend/app/auth.py`). A request that
reaches the backend some other way gets a 401.

- **Any of the three roles** (analyst, fraud analyst, administrator): every page, trying a case, and
  asking about the lab.
- **Administrator only:** starting the copilot, and approving or rejecting its message. The run
  records the names, taken from the token and never from the request.
- **The copilot's tools** read as an analyst, with a token the backend makes for itself at every
  start. The copilot cannot approve its own message.

## The incident copilot

The **Alerts** page (`frontend/src/pages/AlertsPage.tsx`) says what Grafana finds wrong now, and
holds the incident copilot
([ADR-0014](../docs/decisions/0014-incident-copilot-with-its-own-tool-loop.md)). `Ask for a
diagnosis` on a firing alert, which only an administrator sees, starts a run:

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

The page shows what the run read, what gave no answer and why, and who decided about the message.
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
- Logos come from the `simple-icons` package and remain their owners' trademarks. Services with no
  mark there, such as cAdvisor, the Azure services and the BankML API, get a small modelled object
  instead (`frontend/src/models/`).

Apart from the copilot's runs, which are stored in Blob as they finish, and the count of today's
questions, the backend holds no state of its own. Every other response is computed fresh from the same sources Grafana already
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

A pull request that touches Nexus runs the tests, and builds and starts both images
(`.github/workflows/nexus-ci.yml`). After the merge:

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

What comes next is in the [frontends roadmap](../docs/roadmap/frontends.md).
