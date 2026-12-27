# Roadmap

Each phase has **exit criteria** — a concrete, checkable condition. A phase is not done because
work happened on it; it is done when the criteria pass. No dates, because estimating a side
project is fiction; the order is what matters.

---

## Phase 0 — Foundations *(done)*

Repository scaffolding and the tooling that every later phase depends on.

- [x] `uv` project, Python 3.12, locked dependencies
- [x] `ruff` + `pre-commit`, `pytest`, `Makefile` with `make setup | lint | test | train | serve`
- [x] GitHub Actions: lint and test on every PR
- [x] `src/bankml` package skeleton, `configs/` layout
- [x] Azure subscription with a **budget alert configured before any resource exists**

**Exit criteria:** `make setup && make lint && make test` passes from a clean clone, and the same
checks pass in CI.

---

## Phase 1 — Documentation and decisions *(done, ahead of Phase 0)*

- [x] README as product spec, with an honest status table
- [x] ARCHITECTURE.md
- [x] ROADMAP.md, CONTRIBUTING.md
- [x] Initial ADRs
- [x] Dataset catalogue with licensing caveats
- [x] Working conventions (`CLAUDE.md`), environment config, local setup guide
- [x] Domain config schema drafted for Credit Risk

**Exit criteria:** a reader can tell, from the repository alone, what is built, what is planned,
and why each contested technical choice was made.

---

## Phase 2 — Data platform (Credit Risk) *(done)*

Home Credit only. This is where the hardest thinking happens.

- [x] Ingestion of all 7 Home Credit tables into `raw/`
- [x] DVC configured against a private Azure Blob remote
- [x] Pandera contracts for every table, enforced at the `raw → validated` boundary
- [x] Temporal split configuration with an explicit gap window
- [x] Label maturity window applied and documented
- [x] Feature pipeline with as-of-timestamp aggregations
- [x] **Leakage test in CI**: features built against the full table and against the
      timestamp-truncated table are identical

**Exit criteria:** `make features DOMAIN=credit` reproduces a byte-identical feature set from a
clean clone at a given DVC revision, and the leakage test is green in CI.

---

## Phase 3 — Modelling and registry (Credit Risk) *(done)*

- [x] WoE binning + logistic scorecard (champion) via `optbinning`
- [x] LightGBM challenger
- [x] Cost-sensitive evaluation: PR-AUC, recall @ fixed FPR, alert volume, expected cost
- [x] Slice metrics with configured tolerances
- [x] SHAP reason codes for both models
- [x] MLflow tracking: params, metrics, artifacts, DVC data version, git SHA
- [x] MLflow Model Registry with a promotion gate that can actually block
- [x] Model card generated automatically at promotion

**Exit criteria:** a model can only reach `Production` in the registry by passing the gate, and a
deliberately degraded model is demonstrably rejected by it.

**Correction, 2026-11-16** ([ADR-0019](docs/decisions/0019-mlflow-registry-conventions.md)):
- The version actually in production, `credit-champion` v1, did not meet this criterion. It is
  the LightGBM challenger, registered by hand on 2026-09-21, and it never passed the gate.
- Since ADR-0019:
  - every training run logs evaluation figures, its data inputs and its provenance;
  - every gated champion is registered with that evidence, as `candidate`;
  - a candidate replaces production only when it is not worse on test PR-AUC.
- The slice check that blocked the scorecard compared PR-AUC across groups with different
  default rates. Since [ADR-0020](docs/decisions/0020-slice-tolerance-on-roc-auc.md) it compares
  ROC-AUC, and the scorecard passes.
- On 2026-11-16 the scorecard, `credit-champion` v3, was promoted to production by hand. Its
  test PR-AUC is 0.2236 against v1's 0.2418; it was chosen for its reason codes, as ADR-0005
  intends. v1 is kept as `previous-production`. Serving it found that its reason codes were
  all zero for a single applicant; they are now measured against the training population.

---

## Phase 4 — Serving and deployment (Credit Risk)

- [x] FastAPI service importing the *same* feature module used in training
- [x] Request validation against the training Pandera contract
- [x] Structured logging with request IDs; prediction log persisted
- [x] Dockerfile; image published to GitHub Container Registry (ADR-0010)
- [x] Deployed to Azure Container Apps, scale-to-zero — **running**, in `spaincentral` (ADR-0012); Key Vault secrets wired up, self-hosted MLflow reachable through the Cloudflare Tunnel (ADR-0013)
- [x] CI/CD fully working: build+push, then deploy — `AZURE_CREDENTIALS`/`RESOURCE_GROUP`/`CONTAINER_APP_NAME` are set as GitHub secrets (a service principal scoped only to `bankml-rg`, not the whole subscription), so a merge to `main` touching `mlops/` now rolls out a real Container Apps revision on its own
- [x] Prefect introduced for the end-to-end flow
- [x] Live endpoint serves real scored decisions with reason codes and a model version
- [ ] `infrastructure/cloud/bankml-teardown.sh` verified to leave zero billable resources

**Exit criteria:** a live endpoint returns a scored decision with reason codes and a model
version, and a training-vs-serving parity test confirms identical features for the same input.
**Both halves are now met.** The parity half: `tests/parity/test_training_serving_parity.py` is
green (see [ADR-0009](docs/decisions/0009-serving-time-feature-construction.md)), and a
locally-run `uv run uvicorn bankml.serving.app:app` against a real, gate-tested
`credit-champion@production` model returned a real scored decision with reason codes for both a
real applicant with history and one with none. The live half: provisioning against this
project's real Azure subscription (Azure for Students) hit Azure Container Registry blocked
outright ([ADR-0010](docs/decisions/0010-github-container-registry-instead-of-acr.md)), then
what looked like a subscription-wide Container Apps quota of zero across three regions — turned
out to be region-specific after all, like ACR; `spaincentral` works
([ADR-0012](docs/decisions/0012-container-apps-region-specific-not-subscription-wide.md),
superseding [ADR-0011](docs/decisions/0011-defer-live-azure-deployment.md)). The Container App
running there originally crash-looped because `MLFLOW_TRACKING_URI=sqlite:///mlflow.db` resolved
to a path inside the container's own filesystem, not the repository owner's laptop, so it opened
a fresh, empty registry and correctly reported `credit-champion` not found. That's resolved: a
self-hosted MLflow tracking server now runs on the homelab's `docker-01`
([ADR-0002](../../docs/decisions/0002-proxmox-vm-layout.md)), reachable through a Cloudflare
Tunnel gated by Access ([ADR-0013](docs/decisions/0013-self-hosted-mlflow-on-homelab.md)), and
the deployed Container App's requests authenticate through it correctly
(`src/bankml/tracking_auth.py`'s MLflow request header provider, wired via Key Vault secrets in
`infrastructure/cloud/bankml-provision.sh`). A `credit-champion` model is registered and promoted
against that server, and the last blocker — `OSError: libgomp.so.1: cannot open shared object
file`, LightGBM's compiled extension needing a system library absent from the `python:3.12-slim`
base image, invisible until a real model was actually loaded rather than just imported — is
fixed by installing `libgomp1` in the Dockerfile. The deployed endpoint now returns genuine
scored decisions:

```json
{"request_id":"2aa70773-3dd7-4297-8c0b-a68969a586b3","model_version":"1",
 "score":0.03648135154305376,"decision":"pass","threshold":0.178139549605622,
 "reason_codes":[{"feature":"EXT_SOURCE_3","shap_value":-0.34710569936954694}, ...]}
```

`mlops-deploy.yml`'s deploy job is now real: `AZURE_CREDENTIALS`/`RESOURCE_GROUP`/`CONTAINER_APP_NAME`
are set as GitHub secrets, so a merge to `main` touching `mlops/` builds, pushes and rolls out a
new Container Apps revision with no manual step. `infrastructure/cloud/bankml-provision.sh` and a
direct `az containerapp update --image ...` still work for one-off rollouts outside the normal
merge flow.

---

## Phase 5 — Monitoring and retraining (Credit Risk) *(done)*

- [x] Prometheus metrics exposed (`GET /metrics`, `src/bankml/serving/metrics.py`); Grafana
      dashboard for latency, throughput and errors, scraping the live Azure endpoint from
      Prometheus on the homelab's `monitoring-01`
      ([infrastructure/homelab/monitoring/README.md](../infrastructure/homelab/monitoring/README.md)).
      Request count (by path, method and status code), request latency and predictions (by
      domain and decision) confirmed working against both a real local run and the live Azure
      endpoint — the `bankml-credit-serving` Prometheus target reads `up` with real traffic
      flowing through it.
- [x] Evidently jobs: input drift, prediction drift, per-feature PSI (`src/bankml/monitoring/drift.py`,
      `make drift DOMAIN=credit`). Compares the training population (`SPLIT="train"`) against
      logged production requests (`serving/prediction_log.py`) using per-feature PSI; prediction
      drift compares the deployed model's score on its own training population against what it
      has actually predicted for real requests. Logs to its own `<domain>-monitoring` MLflow
      experiment. Tested against synthetic fixtures with deliberately shifted distributions
      (`tests/monitoring/test_drift.py`) — the exact exit criterion below — and against real data:
      a real (tiny, 2-row) local prediction log correctly produced real, very large PSI values,
      including three real edge cases found doing so (an all-null relational-aggregate column, a
      string column Evidently's small-sample inference misread as free text, and a boolean column
      that crashed Evidently's own numeric-stats path) — all now handled explicitly, not by luck.
      The ephemeral-prediction-log gap this surfaced is now fixed too: `write_prediction_record`
      writes to a local file (unchanged) and, when `AZURE_STORAGE_CONNECTION_STRING` is set, also
      appends to a durable Azure Blob append blob in the same storage account DVC and MLflow's
      artifacts already use (`bankml-data-rg/bankmldvcstore/predictions`) — best-effort, so a
      blob-write failure never fails an already-scored prediction request. `drift.py`'s own
      `load_current_from_prediction_log` reads and merges both sinks (deduped by `request_id`).
      Wired into the deployed Container App's Key Vault secrets and env vars
      (`infrastructure/cloud/bankml-provision.sh`), verified end to end with a real local run: a
      real prediction request produced a real record in the real Blob container.
- [x] Drift alerting with configured thresholds — `make drift` pushes metrics
      (`bankml_drift_dataset_drift`, per-feature `bankml_drift_feature_psi`) to a Prometheus
      Pushgateway on `monitoring-01`; two Grafana alert rules
      (`infrastructure/homelab/monitoring/grafana/provisioning/alerting/drift.yaml`), one for
      drift itself, one for the drift job having gone stale (nothing pages anyone if the job
      just stops running silently). Verified firing for real: ran the job against real logged
      predictions, watched the alert go `Pending` then `Firing` in Grafana after the configured
      grace period. Alerts reach a real Discord channel via a native Grafana contact point —
      Grafana's generic webhook was tried first and confirmed (by inspection, not assumption) to
      send a fixed JSON envelope no plain-text service like ntfy could render cleanly, so
      Discord's dedicated, well-formatted integration was used instead. Verified with a real
      test notification and the already-firing drift alert both landing in the channel.
- [x] Delayed-label performance job that runs once labels mature —
      `src/bankml/monitoring/delayed_performance.py`, `make delayed-performance DOMAIN=credit`.
      Filters the (durable, both-sinks) prediction log to requests old enough that
      `configs/credit.yaml`'s own `label.maturity_days` (540) has elapsed since they were
      served, matches `applicant_id` against the domain's processed feature set's real
      `TARGET` column for ground truth (this project's data is static — there is no live
      outcome-reporting pipeline, so a served applicant with a synthetic ID has no checkable
      outcome, correctly reported as `no_labeled_matured_predictions` rather than fabricated),
      then compares the *actual logged decision* (not a re-derived threshold) against what
      really happened: a real confusion matrix, precision/recall/accuracy, and PR-AUC/ROC-AUC
      when both classes are present. Tested against synthetic fixtures
      (`tests/monitoring/test_delayed_performance.py`, 8 tests) and verified against real data
      twice — once honestly returning `no_matured_predictions` against the real (very recent)
      prediction log, and once by injecting a real historical applicant ID (`SK_ID_CURR=100002`,
      a genuine defaulter) as an artificially-aged record and confirming it was correctly scored
      as a true positive against the real ground truth.
      **Replaced 2026-11-16** ([ADR-0021](docs/decisions/0021-production-performance-on-replayed-outcomes.md)):
      with a 540-day maturity the job never measured anything. It now reads an outcome feed for
      the replayed applicants from the `replay` blob container, treats a replayed prediction's
      outcome as known 7 days after it was served, and measures only the production version's
      predictions. It runs daily on k3s (`performance-credit`, 06:30), logs to
      `bankml-credit-monitoring`, and pushes gauges that a Grafana rule alerts on when live
      ROC-AUC falls more than 0.05 below test. First measurement, v1 on 1,201 replayed
      predictions with the delay set to 0 by hand: ROC-AUC 0.782 against 0.762 on test.
      Shown in the Grafana dashboard "BankML Model Performance" and on the BankML API card in
      Nexus. Every run pushes the production version, its test metrics and the outcome count,
      so both show the progress before the first measurement.
- [x] Retraining triggered by drift, routed through the Phase 3 gate — by drift, not yet a
      schedule (no cron/scheduler wired up; `make retrain-on-drift DOMAIN=credit` is run by hand
      or would need one). `bankml.orchestration.flow.drift_check_and_retrain`: runs the same
      drift job `make drift` does, and if either input or prediction drift crossed threshold,
      retrains through `train_and_evaluate_task` — the same gated path `bankml_pipeline` already
      used, evaluate-then-promote-or-not, never a direct promotion. Deliberately retrains against
      the existing feature set rather than rebuilding features from raw data first: this
      project's data is static (ARCHITECTURE.md's known simplifications — no live ingestion), so
      a full rebuild would just reproduce byte-identical features at real cost — found rebuilding
      unnecessarily OOM-killed a real run on `docker-01`'s 4GB (it loads every relational table,
      several with millions of rows, at once), where training against the existing features
      alone uses well under 1GB. Verified end to end for real, not mocked: a real drift-positive
      run retrained the model, the champion scorecard genuinely failed the gate on the same
      historical `NAME_EDUCATION_TYPE` slice-tolerance pattern documented since Session 005, and
      was correctly **not** promoted — proving the gate decides on its own merits, not drift.

- [x] Drift checked on a schedule: a daily CronJob on the homelab's k3s cluster
      (`deploy/k8s/`, [ADR-0015](docs/decisions/0015-scheduled-drift-check-on-k3s.md)), reading
      its reference population from the production model's own MLflow run. Requires 500 logged
      predictions before computing PSI, and pushes a heartbeat either way. Retraining stays a
      deliberate run on `docker-01`. Added 2026-11-14, after both drift alerts had fired
      unattended since 2026-09-23 because nothing ran the job.

- [x] Traffic to monitor: a daily CronJob replays 200 held-out test-split applicants through the
      deployed API ([ADR-0016](docs/decisions/0016-replay-held-out-applicants-as-traffic.md)),
      an hour before the drift check. Requests are built once on `docker-01` from the raw files
      and kept in Azure Blob, never in Git. Every replayed prediction is logged with
      `traffic_source: replay`. Added 2026-11-15, because the API had served 2 predictions and
      the drift check could only ever report `no_data`. First measured run, on
      602 logged predictions: no drift, highest PSI 0.146 (`CREDIT_CARD_AMT_BALANCE_MEAN`) against
      a 0.2 threshold.
      **Fixed 2026-12-02** ([ADR-0027](docs/decisions/0027-replay-sends-each-request-once.md)):
      the replay resent requests that timed out during a cold start, and the ingress delivered
      both, so 7 cases were logged twice. It now waits for `/health` first and never resends an
      ambiguous request; drift and performance count a resend once.

- [x] Authenticated API: `/predict/credit` and `/metrics` require a per-client bearer key
      ([ADR-0017](docs/decisions/0017-per-client-api-keys.md)); every logged prediction records
      which client made it. Added 2026-11-15, because anyone with the URL could write into the
      log the drift job treats as production traffic.

- [x] Drift over a rolling window: the last seven days, and only predictions made by the current
      production version ([ADR-0018](docs/decisions/0018-drift-window-and-model-version.md)),
      instead of every record ever logged. Old day files are not read at all. Added 2026-11-15,
      because daily replay traffic would have diluted any recent shift below the threshold.

**Exit criteria — met:** injecting synthetic drift into the input stream raises an alert
(Prometheus → Grafana → Discord, see
[infrastructure/homelab/monitoring/README.md](../infrastructure/homelab/monitoring/README.md))
and triggers a retraining run, which is then blocked or promoted by the gate on its own merits
(confirmed above — blocked, this run, on real data, not a synthetic demonstration).

---

## Phase 6 — Portability proof (Fraud Detection) *(done)*

The point of the whole exercise.

- [x] Fraud domain added as a config file, a feature module, and a validation schema
- [x] Velocity, geo-distance and recency features
- [x] Threshold set from an explicit alert budget
- [x] Full lifecycle runs for fraud, all fraud-specific logic confined to the three domain
      locations

**Exit criteria:** the pull request adding Fraud Detection touches only `configs/`,
`src/bankml/features/fraud/`, and `src/bankml/validation/fraud/` — the same three domain-specific
locations Credit Risk itself actually uses (`configs/credit.yaml`, `features/credit/`,
`validation/credit/`), not the two `mlops/CLAUDE.md` currently names. These three are the
platform's real extension points: every domain plugs in through exactly them, so shared
machinery (the leakage test, the evaluation gate, the registry, serving, monitoring) never needs
per-domain wiring in the core. If the PR touches anything outside those three, the core gets
fixed and the claim is re-tested — that constraint doesn't change, only the honest count of where
"domain-specific" is allowed to live.

**Found doing this, not decided in advance:** the exit criteria's "no changes to core platform
code" turned out to have a real exception. `bankml.training.pipeline`'s model dispatch only
recognized `"scorecard"` and `"lightgbm"` — both happened to be exactly what Credit Risk's two
roles needed, so the gap was invisible until a second domain with a genuinely different model
family showed up. Fraud's challenger (`mlops/CLAUDE.md`'s modelling table: plain logistic
regression, not Credit's WoE-binned scorecard) needed a third model type the dispatch had no
branch for. Resolved by adding `training/logistic.py` and one `elif` branch each in
`training/pipeline.py` and `evaluation/explain.py` (SHAP needs its own per-model-type branch too)
— a generic extension to shared machinery, not fraud-specific hardcoding, but it is a core-file
change the exit criteria's literal wording didn't anticipate. The corrected claim: **no
fraud-specific logic outside the three domain locations**; the core's set of supported model
types grew by one, the same way it would for any future domain that needs a model family neither
existing domain does. Also found and fixed in the same pass: `training/pipeline.py` already took
a `domain` parameter but silently ignored it, always importing credit's feature module by name —
a parameter nobody's implementation respected wasn't actually domain-agnostic. Fixed with dynamic
`importlib.import_module` dispatch; verified behavior-preserving with the full test suite and a
bit-identical re-run of Credit Risk's training. `bankml.orchestration.flow` also hardcoded credit
(`credit_pipeline()`, a module-level `from bankml.features.credit import pipeline`,
`train_and_evaluate_task` calling `training_pipeline.main(domain="credit")` regardless of its
caller) — not extended in the original Phase 6 pass, since "full lifecycle" was scoped to
ingestion through registration (`bankml.training.pipeline`), not the Prefect orchestration layer.
Generalized in a follow-up pass the same day: every task and flow now takes `domain` explicitly,
the feature pipeline resolves dynamically the same way `training.pipeline` already does, and the
flow was renamed `bankml_pipeline`. Verified for real: `bankml_pipeline(domain="fraud")` run
through Prefect's own task engine (not called directly) produced the same champion/challenger
metrics and gate outcome as the direct training run above, and the existing mocked wiring tests
(`tests/orchestration/test_flow.py`, 6 tests) passed unchanged. Also found in the same pass, unrelated to
orchestration itself but surfaced by re-running `dvc repro`: `__pycache__/` wasn't in
`.dvcignore`, so a dependency directory's hash (and therefore whether a stage is considered
"changed") could churn purely from bytecode-cache presence, with no source change at all — fixed,
and in fixing it found `configs/credit.yaml`'s dependency hash in `dvc.lock` was already stale
from an earlier, uncommitted-at-the-time edit that had never been re-run through `dvc repro`
afterward. Both `dvc.lock` entries refreshed and the regenerated Credit Risk features pushed to
the DVC remote; no code or config changed, only the recorded hashes now match reality.

---

## Phase 7 — Platform surface

- [ ] Churn and Marketing wired in as CI smoke-test fixtures
- [ ] Operations dashboard: registered models, versions, drift status, deployment history
- [ ] Data catalogue generated from the Pandera contracts
- [x] Fraud Detection served in production: gated and registered as `fraud-champion`,
      `/predict/fraud`, and the replay, drift and performance jobs extended to it (ADR-0023,
      ADR-0024, ADR-0026)
- [x] Fraud retrained with regularised leaves
      ([ADR-0028](docs/decisions/0028-regularise-fraud-lightgbm-leaves.md)): v1's defaults let
      leaves reach 64,545 and cost about 0.19 validation PR-AUC (0.779 against 0.971). Retrained
      on 2026-12-02 at `d0dd168`: test PR-AUC 0.9502 against v1's 0.7079, ROC-AUC 0.9990, recall
      at 1% alerts 0.9851. It passed the gate and was promoted automatically as `fraud-champion`
      v2. A second run on 2026-12-20, from the same commit and data, registered v3 with identical
      metrics and promoted it over v2; v3 serves.
- [x] Model test bench in Nexus: pick a held-out applicant or edit the fields, send it to the
      production model through the Nexus backend (the API key stays server-side), and show the
      score, decision and reason codes
- [x] Feature view per model in Nexus: every feature, how often it is among the five strongest
      reasons in the 50 test cases the training run explained, and its drift PSI
- [x] The scorecard's bins in the feature view, with the effect of each on the estimate. They
      existed only inside the saved model, so the training run now logs them with their WoE and
      the feature's IV, and `python -m bankml.registry.log_feature_bins` adds them to the run of
      the model in production
- [ ] Comparing feature sets, as logged MLflow experiments that Nexus displays and not as training
      started from the browser
- [ ] Measure and reduce the serving image's memory (437 MB resident with one model, mostly
      libraries): load SHAP only when explanations are requested, keep training-only packages
      out of the serving image

---

## Later

Reassessed once Phase 6 is done, not before.

- Anti-Money Laundering domain (`HI-Small` variant)
- Feature store (Feast) with an online store, if a genuine online/offline skew problem exists
- Terraform for the Azure footprint
- Kubernetes as a deployment alternative
- Graph features for AML
- An assistant in Nexus that answers questions about features, models and metrics from MLflow
  and the monitoring data. Worth building only once the test bench and the feature view give it
  something to read; it adds a per-request cost.

---

## Deliberately excluded

- User management and authentication UI — a web application concern, not an MLOps one
- Deep learning on tabular data — gradient boosting is the correct tool here
- A general-purpose dashboard framework — the operations view exists to display platform state,
  nothing more
