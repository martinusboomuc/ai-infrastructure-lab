# Runbook: BankML drift detected

**Alert:** `bankml-drift-detected`, severity warning, in
`infrastructure/homelab/monitoring/grafana/provisioning/alerting/drift.yaml`.
**Fires when:** the last drift run for a domain reported input or prediction drift, for 5
minutes. One alert per domain (`credit` or `fraud`).
**Fired** twice by 2026-12-21.

## What it means

The daily drift CronJob (`drift-credit` at 06:00, `drift-fraud` at 07:00, in
`mlops/deploy/k8s`) compares the last 7 days of logged predictions with the production model's
training reference (mlops ADR-0015, ADR-0018):

- each feature's PSI against a threshold of 0.2 (`DEFAULT_PSI_THRESHOLD` in
  `mlops/src/bankml/monitoring/drift.py`; below 0.1 stable, 0.1 to 0.2 moderate, above 0.2
  significant);
- the data set counts as drifted when at least half the compared features exceed it;
- the same check on the model's scores is prediction drift.

Drift says the inputs changed, not that the model got worse. Whether it got worse is the
performance job's question (`bankml-performance-degraded`). Test traffic from the Nexus test bench
is excluded from the comparison (mlops ADR-0025).

## First checks

1. Open the run in MLflow: experiment `bankml-<domain>-monitoring` at <http://docker-01:5000>.
   It logs PSI per feature, and which features crossed the threshold.
2. Note how many features drifted and which ones. Two or three of 26 is a different situation
   from all the history aggregates at once.
3. Check what the window contained. This lab's traffic is the daily replay (mlops ADR-0016), so a
   new replay file or a change in the replay request builder changes the population. A shift that
   starts on the day a new request file was uploaded is the replay, not the world.

## Deciding what to do

- **Explained by a known change** (a new replay file, a test with injected drift): record it and
  let the alert clear on the next run once the window has moved on.
- **Unexplained, few features:** check those features' pipeline for a code change in the window
  (`git log -- mlops/src/bankml/features/<domain>/`). A changed aggregation shifts its column
  without the population changing.
- **Unexplained, broad, and the performance job also shows a drop:** retrain. Training runs on
  `docker-01` (mlops ADR-0014).

From the Mac:

```bash
ssh docker-01
```

On `docker-01`:

```bash
cd ~/ai-infrastructure-lab/mlops
set -a && . ./.env && set +a
~/.local/bin/uv run python -m bankml.orchestration.flow --flow drift-check-and-retrain --domain credit
```

The flow re-checks drift and trains only if it still finds it. Drift decides whether to train,
never whether to promote: the new model goes through the same promotion gate as any other, and
stays a `candidate` if it is not better (mlops ADR-0019).

## Resolved when

The next daily run for the domain reports no drift, and the alert returns to Normal. A retrained
and promoted model changes the reference, so the following run compares against it.
