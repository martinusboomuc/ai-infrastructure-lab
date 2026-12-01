# ADR-0026: Monitor Fraud with the same jobs, against a sampled reference

**Status:** Accepted
**Date:** 2026-12-01

## Context

Fraud has served since ADR-0023, with 1,000 replayed transactions a day, but nothing watched it.
The drift job (ADR-0015, ADR-0018) imported Credit Risk's feature module directly. The
performance job (ADR-0021) was already generic, but Fraud's config had no outcome delay, and
the dashboard and both staleness alerts read one domain or the maximum across all of them.

The drift job compares logged predictions with the production run's training split, which it
also scores with the production model. Fraud's training split has 1,024,843 rows. Measured on
`docker-01`: 537 MB to load it, against 616 MB for Credit Risk's whole drift run. `k8s-01` has
about 1.2 GB free.

## Decision

1. **The drift job resolves the feature module by domain,**
   `bankml.features.<domain>.prepare`, the contract `training/pipeline.py` already uses.
2. **A reference above 200,000 rows is sampled to 200,000** with a fixed seed, after loading and
   before scoring and PSI.
   - PSI bins each column into ten buckets, so 20,000 rows per bucket.
   - Credit Risk's 184,304 rows are used whole.
   - The same model is compared with the same sample every day.
   - Measured peak for Fraud: 849 MB.
3. **Fraud's outcome counts as known 7 days after the prediction**
   (`label.replay_outcome_delay_days: 7`), the same as its `maturity_days`.
4. **Two CronJobs, `drift-fraud` at 07:00 and `performance-fraud` at 07:30,** an hour after
   Credit Risk's, so the two domains never hold memory on the node at once.
5. **Alerts and the dashboard work per domain.**
   - The drift and staleness rules evaluate `by (domain)`, so one domain's job stopping is not
     hidden by the other's still running.
   - "BankML Model Performance" has a model selector.

## Alternatives considered

**Load the whole reference and raise the memory limit.**
- It lost because `k8s-01` has about 1.2 GB free, and 200,000 rows already estimate the bucket
  shares far more precisely than the 7-day window of logged predictions they are compared with.

**Log a sampled reference at training time.**
- It would avoid loading a million rows on every run. It lost for now because it needs the
  production Fraud run retrained or backfilled, and the measured peak already fits. It is the
  next step if the reference grows.

**Read only the feature columns from the parquet file.**
- It lost because loading is not the whole peak; scoring and PSI on a million rows would still
  follow.

## Consequences

- **Fraud is monitored** for input and prediction drift daily, and for ranking quality once
  outcomes arrive.
- **The first Fraud measurement takes about two weeks.** About 0.4% of transactions are fraud,
  so 25 positives need about 6,500 labeled transactions, which the replay supplies in six to
  seven days, after the 7-day delay.
- **A domain that has never pushed a heartbeat has no series,** so its staleness rule cannot fire
  until its job has run once.
- **Duplicate log records are counted as served.** The first Fraud replay batch logged 1,003
  records for 1,000 requests, with different request ids. Until that is found and fixed, both
  jobs count the duplicates.
