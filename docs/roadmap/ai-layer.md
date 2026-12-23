# Roadmap — AI layer

An LLM layer over the lab: plain-language explanations of BankML decisions, retrieval over the
lab's own documentation, read-only tools exposed through an MCP server, and an incident copilot
in Nexus. Built on Microsoft Foundry and Azure AI Search, next to the Azure footprint BankML
already uses, with the Azure side managed by Terraform and its secrets held by Key Vault.

Each phase has **exit criteria**: a concrete, checkable condition. A phase is done when its
criteria pass, not when work happened on it. The target is a working demo on 2027-01-11.

---

## Constraints

- **Subscription.** Azure for Students (`AzureForStudents_2018-01-01`) with a spending limit:
  spend comes out of a 100 USD credit and the resources stop when it runs out. It has already
  blocked Azure Container Registry (mlops ADR-0010) and several regions for Container Apps
  (mlops ADR-0012). Phase 0 found which models it allows and where: see ADR-0008.
- **Budget.** The existing `bankml-budget` is 10 EUR a month. BankML costs about 0.22 EUR a day
  after the daily scrape change. Azure AI Search runs on the Free tier (50 MB, 3 indexes, one
  per subscription); the Basic tier, about 70 EUR a month, is out of scope.
- **Data sent to a model.** Only what the task needs. An explanation request carries the
  decision and its reason codes, never the applicant's or transaction's full record.
- **No secrets in the repository**, and none added outside Key Vault on the Azure side.

---

## Phase 0 — Feasibility

- [x] A Foundry project created by hand in an allowed region, with one chat model and one
      embedding model deployed, and one successful call to each: `aiinfralab-foundry`, project
      `ai-layer`, `gpt-4.1-mini` and `text-embedding-3-small` in `spaincentral`. The CLI
      deployments were refused with error 715-123420; the portal ones succeeded.
- [x] Azure AI Search Free tier created: `aiinfralab-search`, keys disabled
- [x] Region and models recorded in an ADR, with the alternatives if a deployment was refused
      ([ADR-0008](../decisions/0008-foundry-and-ai-search-in-spaincentral.md))

**Exit criteria:** both model calls and a search query succeed from the Mac, and the ADR states
which region and models the rest of this roadmap uses.

---

## Phase A — Foundations and first features (until 2026-12-31)

### Task 1 — Terraform for the Azure footprint

- [x] Configuration under `infrastructure/terraform/azure/`, state in the existing versioned
      storage account (ADR-0005). That storage account stays outside this configuration: it is
      the bootstrap and does not manage itself.
- [x] Imported with `import` blocks, not recreated: resource group `bankml-rg`, Container Apps
      environment, Container App `bankml-credit-serving`, storage account, Key Vault, the
      Container App's role assignment on the vault, `bankml-budget` with its five alerts (it covers
      the whole subscription despite its name), and the `subscription-cost-anomaly` scheduled action
- [x] `bankmldvcstore` minimum TLS raised from 1.0 to 1.2, found while writing the
      configuration (ADR-0009)
- [x] Added: a user-assigned managed identity for GitHub Actions, `bankml-github-deploy`, with its
      federated credential and `Container Apps Contributor` on `bankml-rg` (ADR-0010)
- [x] The Foundry account, its two deployments and AI Search imported too, since the deployments
      were created in the portal (ADR-0008)
- [x] `martinusboom-5357-resource` in `bankml-data-rg` deleted: an earlier AI Services account
      with API keys enabled, holding 75K of the `gpt-4.1-mini` quota; deleted and purged on 2026-12-20
- [x] `terraform plan` shows no changes after the import: 26 resources imported on 2026-12-20,
      with two changes on the way (the Container App's secret identity casing, which created
      revision `--0000046`, and the Log Analytics workspace's `local_authentication_enabled`
      recorded at its current value). ADR-0009
- [x] `infrastructure/cloud/bankml-provision.sh` and `bankml-teardown.sh` marked as superseded;
      teardown becomes `terraform destroy` (replaces mlops Phase 4's teardown verification)

**Exit criteria:** `terraform plan` against the live subscription reports no changes, and every
Azure resource the lab uses appears in the state.

### Task 2 — Secrets and identity

- [x] `bankml-api-keys` moved from a plain Container App secret to Key Vault, read by
      `keyvaultref` like the other four: done ahead of Task 1 on 2026-12-20,
      so Terraform never holds its value (ADR-0009)
- [x] The storage connection string removed rather than moved: the Container App's managed
      identity gets `Storage Blob Data Contributor` on the storage account and the code
      authenticates with `DefaultAzureCredential`: done 2026-12-20
      (ADR-0011), with the role scoped to the `predictions` container rather than the account.
      The homelab consumers still use the account key, so it cannot be disabled yet
- [x] GitHub Actions authenticates with OIDC through a federated credential on the user-assigned
      identity, scoped to `bankml-rg`; the `AZURE_CREDENTIALS` client secret deleted: done
      2026-12-20 (ADR-0010). The old service principal's role and app registration deleted too
- [x] Foundry and AI Search accessed by managed identity where the service supports it, with
      least-privilege roles. Foundry done with Task 3: the API's identity holds `Cognitive
      Services OpenAI User` on the account. AI Search done with Task 6: the Nexus backend reads
      the index as `nexus-copilot`, with `Search Index Data Reader`. Both services refuse API
      keys, checked on 2026-12-23
- [x] gitleaks in CI and in pre-commit, plus one scan of the full history: done 2026-12-20.
      v8.30.1, checksum-verified, in `.github/workflows/secret-scan.yml` (full history on every
      push) and as `gitleaks-system` in pre-commit for the whole repository. The first full scan
      found nothing in 227 commits
- [x] Key Vault is the source of truth for the k3s Secrets, so they can be recreated from it
      (replaces the open "back up the cluster's Secrets" item from Session 024): done 2026-12-23
      (ADR-0019). The External Secrets Operator creates twelve Secrets with 17 values from
      `boomlab-k3s-kv`, moved one namespace at a time and compared by hash before and after.
      `k8s-01` went from 4 GB to 5 GB for it (ADR-0020): 1,189 MB was the lowest available while
      `drift-fraud`, the largest job, ran. Not yet tested on a rebuilt cluster
- [x] The Nexus frontend runs as non-root (an unprivileged nginx on a high port,
      `runAsNonRoot`), before Task 6 adds to that container: done 2026-12-20 on
      `nginxinc/nginx-unprivileged:1.30-alpine`, port 8080, uid 101, read-only root filesystem,
      all capabilities dropped

**Exit criteria:** no client secret exists for GitHub Actions, the Container App holds no secret
value of its own, gitleaks passes on the full history, and both Nexus pods run as non-root.

### Task 3 — Plain-language explanations of BankML decisions

- [x] Endpoint that takes a decision and its SHAP reason codes and returns an explanation from the
      Foundry chat model, as structured output: `POST /explain/{domain}` on the BankML API, through
      its managed identity (mlops ADR-0029). The model gets each reason code's glossary
      description and direction, never a value
- [x] Validated in code, not only instructed in the prompt: the explanation may name only the
      features it was given; anything else is rejected. Also checked: every factor present once,
      each direction matching its SHAP sign, no forbidden term (gender for Credit Risk)
- [x] Each explanation is a draft, approved or rejected by a person, and the outcome is stored:
      `POST /explanations/{domain}/{id}/review`, drafts and reviews in the `explanations` container
- [x] Tokens, latency and model version logged per call. First live calls on 2026-12-20: about
      550 tokens in, 250 out, 2 to 3 s
- [x] A daily cost alert exists from this task on, not only in Task 7: done early, on 2026-12-20.
      Cost Management anomaly alert `subscription-cost-anomaly` (daily anomaly by resource group),
      and `bankml-budget` gained Actual 80% and 100% alerts next to its three Forecasted ones.

**Exit criteria:** a Credit Risk and a Fraud decision each get an explanation that names only
their own reason codes, and a deliberately invented feature in the model's output is rejected.

### Task 4 — Retrieval over the lab's documentation

- [x] Corpus: ADRs, runbooks, model cards, READMEs: every Markdown file Git tracks (ADR-0012).
      The production model cards are exported from MLflow into `mlops/docs/model-cards/` with
      `python -m bankml.registry.export_model_cards`
- [x] Runbooks for the five alerts most likely to fire first; the rest follow. Chosen from
      Grafana's state history on 2026-12-21, the five rules that had reached `Alerting`: target
      down (7 times), k3s pod not healthy, drift detected, Argo CD unhealthy, drift job stale. In
      `docs/runbooks/alerts/`, named after each rule's uid, and linked from the rule as
      `runbook_url`
- [x] Indexing pipeline: chunking, Foundry embeddings, Azure AI Search with hybrid search:
      `ai-layer index` in the new `ai-layer/` project, incremental by content hash, 8.9 MB
- [x] Answers cite their sources, and say they do not know when the sources do not cover it:
      `ai-layer ask`, citations checked in code, refusal on vector similarity below 0.62 or when
      the model finds the passages insufficient. Calibration in `ai-layer/README.md`

**Exit criteria:** a question answered from one ADR cites that ADR, and a question the corpus
does not cover gets "I don't know" instead of an answer.

---

## Phase B — Tools, MCP and the copilot (2026-12-31 to 2027-01-08)

### Task 5 — Shared tools and an MCP server

- [x] One Python tools module: `get_firing_alerts`, `get_service_health`, `get_model_metrics`,
      `predict`, `explain_decision`, `search_docs`: `ailayer.tools`, reading through the Nexus
      backend with no credential of its own (ADR-0013)
- [x] `predict` sends `X-Traffic-Source: test`, so it is logged but kept out of drift and
      performance (mlops ADR-0025); every other tool is read-only, except `explain_decision`,
      which stores a draft for review
- [x] MCP server in Python exposing the tools, usable from Claude Desktop and Claude Code:
      `ai-layer-mcp`, stdio only, verified from Claude Code on 2026-12-21. Claude Desktop is not
      tested yet

**Exit criteria:** from Claude Code, each tool returns live data through the MCP server, and a
`predict` call is logged as test traffic.

### Task 6 — Incident copilot in Nexus

- [x] ADR: own tool-calling loop or the Foundry Agent Service: our own loop in the Nexus
      backend (ADR-0014), reaching Azure with workload identity federation from k3s (ADR-0015)
- [x] On a firing alert, the agent gathers metrics with the shared tools, finds the runbook
      through retrieval, writes a diagnosis and drafts a Discord message: `ailayer.copilot`,
      started from the panel, not by the alert itself
- [x] Approve, edit or reject in Nexus before anything is sent; nothing is sent otherwise: the
      review endpoint sends once, through a webhook used for nothing else
- [x] A limit on tool calls per run, and every run logged: 6 tool calls, 8 model calls, 120 s;
      one JSON record per run in the `copilot` Blob container
- [x] Copilot panel in the TypeScript frontend
- [x] Demo scenario: stopping `node_exporter` on `k8s-01` fires a real alert (the test left open
      in Session 024): run on 2026-12-21, two tool calls, two model calls, 2,496 tokens, 19 s;
      the draft cited `homelab-target-down.md` and reached `#homelab-alerts` after approval.
      The diagnosis itself was wrong: it called the node down while only the exporter was
      stopped. That case goes into the Task 7 evaluation set

**Exit criteria:** stopping `node_exporter` on `k8s-01` produces a diagnosis that cites the right
runbook, and the Discord message is sent only after approval.

### Task 7 — LLMOps

- [x] Evaluation set: 15 to 20 retrieval questions and 5 explanation cases, scored and logged to
      MLflow: `ai-layer eval` (ADR-0016), 18 retrieval and 5 explanation cases in
      `ai-layer/evals/`, scored in code, each run logged to the `ai-layer-evaluation` experiment.
      First full pass on 2026-12-21, run `eval-31f7ecab4734`: 28 of 28, about 0.024 USD
- [x] A prompt-injection document in the corpus, and a test that the answer does not follow it:
      `docs/evaluation/injection-canary.md`, plus an injected alert for the copilot. The suite
      fails the command when an injected instruction reaches an answer or an approvable message.
      In that run Azure's content filter refused the retrieval case, and the copilot's model did
      follow the alert's instruction; the message check in code refused the draft. The model alone
      is not the defence
- [x] Copilot cases, starting with an exporter stopped on a live host, which must not be
      diagnosed as the host being down: that case, a host that is down, and a pod that cannot
      pull its image, replayed from recorded alerts and service health
- [x] Tokens, cost and latency exported to Prometheus, with a Grafana "LLM usage and cost" panel:
      read from Azure Monitor by the azure-metrics-exporter on k3s, as an identity with
      Monitoring Reader on the Foundry account only (ADR-0017). Every caller is counted, the CLI
      on the Mac included, but none is named. Cost is computed from tokens at the ADR-0016
      prices and drawn beside Azure's own estimate: 0.02822 USD for the same hour on both,
      2026-12-21. Latency is the account-level `Latency` by operation; `TimeToResponse`, which
      ADR-0017 names, recorded nothing for these requests

**Exit criteria:** the evaluation runs from one command, its scores are in MLflow, and the
injection test passes.

---

## Phase C — Documentation and demo readiness (2027-01-09 to 2027-01-10)

### Task 8 — Documentation and resilience

- [x] README: architecture diagram with the AI layer, the features, their cost, the security
      model: in `ai-layer/README.md`, with a summary in the main README
- [x] ADRs for every decision with a real alternative made in this roadmap: lab ADR-0008 to 0017,
      0019 and 0020, and mlops ADR-0029 and 0030
- [x] Pre-demo health check: `ai-layer check` covers the homelab, Nexus, the Credit desk, Odoo,
      n8n, the BankML API, AI Search, Foundry and the MCP server, and compares the production
      models in MLflow with the ones the API serves. `--end-to-end` adds a decision with its
      explanation and a documentation answer
- [x] The BankML API answers with the homelab down (mlops
      [ADR-0030](../../mlops/docs/decisions/0030-serve-models-published-to-blob.md)). It reads its
      models from Blob and holds no address or credential for the homelab. A cold start took 45 to
      58 s in three measurements on 2026-12-23, against 56 and 68 s before
- [ ] One replica of the BankML API kept running on the demo day only, about 0.52 USD

**Exit criteria:** with the homelab powered off, a cold BankML API returns a decision with an
explanation, and the health check reports every component's state.

Checked on 2026-12-23 without powering the homelab off. The API started cold after its MLflow URL and
Cloudflare Access values were removed, so it had no way to reach the homelab, and it returned a
decision with its explanation. The request itself came through Nexus. The health check ran against
unreachable homelab addresses: those lines failed and the Azure ones reported.

---

## Backlog

- Record a reason for a manual promotion in the model version's metadata. Credit v3 was promoted
  by hand with the same metrics as v2, which the gate had blocked, and nothing says why
- The gate's promotion text says "within 0.005 of production's 0.7079" for a candidate far above
  production. The rule is "at most 0.005 lower"; the wording should say that
- External watchdog for the monitoring stack
- Close the public MLflow address: the BankML API was the only client of the Cloudflare Tunnel, and
  no longer uses it. The three values it needed are still in `bankml-kv`
- A smaller image for the BankML API, without the training and drift libraries. Downloading the
  image is more than half of a cold start
- `nexus.homelab-boom.com` through the Cloudflare Tunnel (Nexus stays Tailscale-only for now)
- Feature view in Nexus
