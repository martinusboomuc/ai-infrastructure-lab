# ADR-0027: The replay sends each request once, and monitoring counts a resend once

**Status:** Accepted
**Date:** 2026-12-02

## Context

ADR-0026 recorded that the first Fraud replay batch logged 1,003 records for 1,000 requests. The
whole prediction log in Azure Blob, read on 2026-12-02, showed the cause.

- **Fraud:** 3 extra records in 8,003, all on 2026-11-25. One transaction was logged twice within
  2 ms, another three times within 11 ms.
- **Credit Risk:** 4 extra records, one a day from 2026-11-27 to 2026-11-30, two copies within
  9 ms each time. A fifth repeat, on the test bench, was two clicks 8 s apart.
- Every copy has its own `request_id` and the same score.
- **On the days with a duplicate, the first prediction was logged 68 to 72 s after the CronJob
  started.** On 2026-12-01 and 2026-12-02, with no duplicate, it was logged at 58 and 59 s.

The replay waited 60 s for an answer, then sent the request again; Fraud's first batch allowed two
resends. The API scales to zero, and a cold start that loads both models can take longer than
60 s. The Container Apps ingress keeps a request queued for up to 240 s after the client has
given up. When the replica came up, it scored the original and the resend together, which is why
the copies are milliseconds apart.

Both monitoring jobs count every record. A case logged twice is weighed twice in drift and in
production ROC-AUC.

## Decision

1. **The replay waits for `/health` before sending anything,** with a 240 s timeout and up to
   three attempts. `/health` logs nothing, so waiting on it cannot duplicate a prediction. If the
   API never answers, the run fails, sends nothing and leaves the cursor where it was.
2. **A prediction request is resent only when the API certainly did not score it:**
   - the connection failed before the request was sent;
   - or the ingress answered 502 or 503.
   - A timeout, a dropped connection after sending, a 500 or a 504 is counted as failed and not
     resent.
3. **The drift and performance jobs drop replayed resends** (`drop_replay_resends`):
   - a replayed record is dropped if the same case, by the same model version, was logged less
     than 10 minutes earlier;
   - the replay sends a case once per pass through its file, and a pass takes 25 days or more,
     so a later pass is kept;
   - live and test traffic are never dropped, because a repeated live request may be a real one.

## Alternatives considered

**An idempotency key per request, kept by the API.**
- This is the general fix: the API would answer a repeated key from a store instead of scoring
  again. It lost because the API has no shared state beyond append-only blobs, and the key store
  would need a database the project does not run. The replay's cases already have a unique id,
  which is enough to find a resend after the fact.

**Raise the prediction timeout above the cold start and keep resending.**
- It lost because it only moves the edge. The next slower cold start, or a slow blob append,
  brings the duplicate back. Not resending an ambiguous request removes the cause.

**Only filter in monitoring.**
- It lost because the log is the audit trail of what the API served. It should not record
  requests the client never meant to send twice.

**Remove the existing duplicates from the blob.**
- It lost because the log is append-only and is the audit trail. The filter makes the 7 existing
  copies harmless without rewriting history.

## Consequences

- **Each replayed case counts once** in drift and in production performance, including the 7
  copies already in the log.
- **A request that times out is lost, not duplicated.** The replay tolerates up to 10% failures
  per run (ADR-0016), so a slow request shows as a failure in the job's output instead of a
  silent second record.
- **The replay can fail outright** if the API does not come up in about 12 minutes. That run sends
  nothing and the next day's run carries on from the same position.
- **A real client resending live traffic would still be counted twice.** Live traffic needs an
  idempotency key when it exists; the replay is the only client that resends today.
