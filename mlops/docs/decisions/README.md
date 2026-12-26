# Architecture Decision Records

Every choice with a defensible alternative is recorded here. The value is not the decision — it
is the alternative that was rejected and the reason it lost.

Decisions are immutable once accepted. A changed mind produces a **new** ADR that supersedes the
old one; the old one stays, marked as superseded.

## Index

| # | Decision | Status |
|---|---|---|
| [0001](0001-repo-placement.md) | BankML lives inside `ai-infrastructure-lab/mlops` | Accepted |
| [0002](0002-vertical-slice-first.md) | Build one domain end-to-end before adding a second | Accepted |
| [0003](0003-pandera-over-great-expectations.md) | Pandera for data validation | Accepted |
| [0004](0004-temporal-validation.md) | Temporal splits, label maturity, and a CI leakage test | Accepted |
| [0005](0005-scorecard-champion-gbm-challenger.md) | Logistic scorecard is champion for Credit Risk | Accepted |
| [0006](0006-defer-feature-store.md) | Defer the feature store | Accepted |
| [0007](0007-synthetic-fixtures-for-leakage-test.md) | Synthetic fixtures for the CI leakage test | Accepted |
| [0008](0008-synthetic-application-date-anchor.md) | Synthetic calendar anchor for Home Credit's relative timestamps | Accepted |
| [0009](0009-serving-time-feature-construction.md) | Serving-time feature construction from request-supplied historical records | Accepted |
| [0010](0010-github-container-registry-instead-of-acr.md) | GitHub Container Registry instead of Azure Container Registry | Accepted |
| [0011](0011-defer-live-azure-deployment.md) | Defer live Azure deployment — Container Apps blocked on Azure for Students | Superseded by [0012](0012-container-apps-region-specific-not-subscription-wide.md) |
| [0012](0012-container-apps-region-specific-not-subscription-wide.md) | The Container Apps restriction was region-specific, not subscription-wide | Accepted |
| [0013](0013-self-hosted-mlflow-on-homelab.md) | Self-host the MLflow tracking server on the homelab, artifacts on Azure Blob | Accepted |
| [0014](0014-training-runs-on-docker-01.md) | BankML training runs on docker-01, not the MacBook | Accepted |
| [0015](0015-scheduled-drift-check-on-k3s.md) | Schedule the drift check as a k3s CronJob, with its reference stored on the model run | Accepted |
| [0016](0016-replay-held-out-applicants-as-traffic.md) | Replay held-out applicants through the deployed API as monitoring traffic | Accepted |
| [0017](0017-per-client-api-keys.md) | Require a per-client bearer key on the prediction and metrics endpoints | Accepted |
| [0018](0018-drift-window-and-model-version.md) | Measure drift over the last seven days, on the production model's own predictions | Accepted |
| [0019](0019-mlflow-registry-conventions.md) | MLflow conventions, evidence on every version, and promotion against production | Accepted |
| [0020](0020-slice-tolerance-on-roc-auc.md) | Measure slice tolerance on ROC-AUC, not PR-AUC | Accepted |
| [0021](0021-production-performance-on-replayed-outcomes.md) | Measure production performance on replayed outcomes, with a simulated delay | Accepted; point 4 superseded by [0022](0022-publish-known-performance-state-on-every-run.md) |
| [0022](0022-publish-known-performance-state-on-every-run.md) | Publish what is known on every performance run, not only a heartbeat | Accepted |
| [0023](0023-serve-fraud-from-the-same-api.md) | Serve Fraud from the same API, with a 30-day card history in each request | Accepted |
| [0024](0024-promote-fraud-despite-the-home-slice.md) | Promote the Fraud champion despite the `home` slice, through a recorded override | Accepted |
| [0025](0025-nexus-test-bench.md) | A test bench in Nexus that scores real held-out cases as test traffic | Accepted |
| [0026](0026-monitor-fraud-with-a-sampled-reference.md) | Monitor Fraud with the same jobs, against a sampled reference | Accepted |
| [0027](0027-replay-sends-each-request-once.md) | The replay sends each request once, and monitoring counts a resend once | Accepted |
| [0028](0028-regularise-fraud-lightgbm-leaves.md) | Regularise the Fraud LightGBM's leaves, chosen on validation | Accepted |
| [0029](0029-plain-language-explanations.md) | Plain-language explanations of a decision, drafted by a model and checked in code | Accepted |
| [0030](0030-serve-models-published-to-blob.md) | The API serves models published to Blob, not read from MLflow | Accepted |
| [0031](0031-one-image-for-the-api-and-one-for-the-jobs.md) | One image for the API and one for the daily jobs | Accepted |

## Template

```markdown
# ADR-NNNN: <title>

**Status:** Proposed | Accepted | Superseded by [ADR-NNNN](...)
**Date:** YYYY-MM-DD

## Context
What situation forces a decision. Facts and constraints, no conclusions.

## Decision
What was decided, stated in the active voice.

## Alternatives considered
Each option, and the specific reason it lost.

## Consequences
What this makes easier, what it makes harder, and what it commits us to.
```
