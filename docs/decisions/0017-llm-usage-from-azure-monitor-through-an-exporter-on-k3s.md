# ADR-0017: Read LLM usage from Azure Monitor through an exporter on k3s

**Status:** Accepted
**Date:** 2026-12-21

## Context

Task 7 of the AI layer roadmap ends with tokens, cost and latency in Prometheus and a Grafana
panel, "LLM usage and cost". Four kinds of caller use the Foundry deployments `chat`
(`gpt-4.1-mini`) and `embed` (`text-embedding-3-small`):

- the Nexus backend on `k8s-01`: the incident copilot and `search_docs` (ADR-0014);
- the BankML API on Azure Container Apps: decision explanations (mlops ADR-0029);
- the `ai-layer` CLI on the owner's Mac: `ask`, `index` and `eval` (ADR-0012, ADR-0016);
- the MCP server, also on the Mac (ADR-0013).

Only the first one runs where Prometheus can scrape it.

Azure Monitor already records every request to the account, whoever made it. The metrics have
one-minute grain and `ModelDeploymentName` as a dimension, and they are listed on 2026-12-21
with `az monitor metrics list-definitions`:

- `InputTokens` and `OutputTokens`;
- `TimeToResponse`;
- `AzureOpenAIRequests`, with `StatusCode`, so throttled requests (429) can be seen;
- `FoundryModelEstimatedCost`.

No metric says which caller made a request. Azure publishes each minute one to three minutes
late.

A query over a window that does not start on a bucket boundary returns one point for the whole
window. On 2026-12-21, a one-hour query from 18:04 to 19:04 UTC returned one point per
deployment, stamped 18:04. The webdevops `azure-metrics-exporter` (MIT, release 26.10.0 of
2026-10-20) emits one sample per point the query returns, with no timestamp of its own. It
skips points that are still empty, and it authenticates with workload identity
(`AZURE_AUTH=federation`).

## Decision

1. **Azure Monitor is the source of tokens, latency and request counts.** They are read from the
   Foundry account, not counted by each caller, so the Mac, the BankML API and the cluster all
   appear in the same numbers.
2. **The webdevops `azure-metrics-exporter` runs on k3s,** in its own namespace
   `azure-metrics`, deployed by Argo CD like the rest of the cluster:
   - The image is pinned to release `26.10.0` by digest.
   - It runs as a non-root user with a read-only root filesystem and no capabilities.
   - Prometheus on `monitoring-01` scrapes it through NodePort 30083, as it does
     kube-state-metrics and Argo CD.
3. **It authenticates as its own identity,** `azure-metrics-exporter`:
   - The federation and the projected token are those of ADR-0015.
   - The subject is `system:serviceaccount:azure-metrics:azure-metrics-exporter`.
   - The identity has `Monitoring Reader` on the Foundry account only. The copilot's identity
     gains nothing.
4. **Every value is a rolling total over a window that ends at scrape time:**
   - the last hour, `PT1H`, scraped every five minutes;
   - the last day, `P1D`, scraped every fifteen minutes.

   Each query returns a single point, so a sample means "tokens in the last hour" and is not
   summed over time in PromQL. Minutes that Azure has not published yet appear in later
   scrapes.
5. **Cost is computed from tokens at the ADR-0016 prices,** in the dashboard's queries:
   - `chat`: 0.40 USD per million input tokens and 1.60 USD per million output tokens;
   - `embed`: 0.02 USD per million input tokens, which is the retail price for
     text-embedding-3-small.

   `FoundryModelEstimatedCost` is scraped too and drawn beside it for comparison. Its unit is
   not documented: on 2026-12-21 it read 0.133 against 0.142 USD computed from tokens.
6. **The panel is a new dashboard, "LLM usage and cost",** provisioned from the repository like
   the others. It shows, per deployment:
   - tokens per hour;
   - cost in the last hour and the last day;
   - the average time to response;
   - requests by status code, so throttling against the 10,000 tokens-per-minute limit shows.

## Alternatives considered

**Instrument each caller** with `prometheus_client`, plus the Pushgateway for the CLI.
- Latency as the caller sees it, and a label for which feature spent the tokens.
- It lost because three of the four callers cannot be scraped. A Pushgateway series from a
  one-shot CLI run is a last value, not a count. The explanations run in the BankML API, which
  scales to zero and is scraped once a day. The numbers would be partial in a way that changes
  with where a command was run.

**Grafana's Azure Monitor data source,** queried directly from Grafana.
- Timestamps come from Azure, and any range and grain can be drawn without a new component.
- It lost because Grafana runs in Docker on `monitoring-01`, outside the cluster, so it has no
  projected token to federate with. It would need a client secret on disk, the credential that
  ADR-0015 removed. The numbers would also stay out of Prometheus, where the roadmap asks for
  them and where every other lab alert reads from.

**A small exporter of our own,** in `ai-layer`, with `azure-identity` and the metrics REST API.
- Full control over windows and labels.
- It lost because it would be code and an image to build, scan and keep current, for what one
  maintained, distroless exporter already does with the windows above.

**Azure's `FoundryModelEstimatedCost` as the cost.**
- No price to keep in the repository.
- It lost as the main figure because its unit and method are not documented and it does not
  match the retail price exactly. It is kept beside the computed cost, so a gap between them
  is visible.

## Consequences

- **Every caller is counted, but none is named.** The panel shows what each deployment spent,
  not which feature spent it. The evaluation's own token counts stay in MLflow (ADR-0016).
- **The newest minutes are missing from each sample.** The last-hour figure trails the truth by
  one to three minutes, and a burst shows up on a later scrape. This suits a usage panel. It
  would not suit an alert on per-minute throttling.
- **A third-party image runs in the cluster with read access to Azure Monitor.** Its scope is
  one account, and it is read-only. It is pinned by digest, so an upgrade is a commit, and it
  holds no secret.
- **Azure Monitor charges for metric queries.** There are about 40 queries an hour across the
  four scrape jobs, so about 29,000 a month. At the retail price of 0.01 USD per thousand that
  is under 0.30 USD a month, and nothing if they fall inside the free monthly allowance of
  standard API calls.
- **The prices in the dashboard will go stale with the ones in the evaluation.** Both are dated
  here and in ADR-0016. `FoundryModelEstimatedCost` drawn beside them shows when they drift.
