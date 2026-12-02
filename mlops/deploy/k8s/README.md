# BankML on k3s

Daily CronJobs on `k8s-01`. For Credit Risk: replayed traffic at 05:00, the drift check at
06:00 and production performance at 06:30. For Fraud: replayed traffic at 05:15, the drift check
at 07:00 and production performance at 07:30. The
reasoning is in [ADR-0015](../../docs/decisions/0015-scheduled-drift-check-on-k3s.md) and
[ADR-0016](../../docs/decisions/0016-replay-held-out-applicants-as-traffic.md).

## What runs

`drift-credit`, daily at 06:00 Lisbon time, runs `python -m bankml.monitoring.drift --domain
credit` from the `bankml-serving` image. It reads:

- the logged predictions, from Azure Blob;
- the production model and its reference population, from MLflow on `docker-01`.

It pushes the result to the Pushgateway on `monitoring-01`, where the Grafana rules in
`infrastructure/homelab/monitoring/grafana/provisioning/alerting/drift.yaml` read it. With fewer
than 500 logged predictions it reports `no_data` and pushes only a heartbeat.

`replay-credit`, daily at 05:00, runs `python -m bankml.monitoring.replay --domain credit
--batch-size 200`. It posts the next 200 prepared requests to the API on Azure Container Apps
with `X-Traffic-Source: replay`, and moves the cursor in the `replay` blob container.

`replay-fraud`, daily at 05:15, runs `python -m bankml.monitoring.replay --domain fraud
--batch-size 1000` ([ADR-0023](../../docs/decisions/0023-serve-fraud-from-the-same-api.md)). A
Fraud request carries the card's last 30 days, so the file is larger, and the sender streams it.

`drift-fraud` at 07:00 and `performance-fraud` at 07:30 run the same two jobs with `--domain
fraud` ([ADR-0026](../../docs/decisions/0026-monitor-fraud-with-a-sampled-reference.md)), an hour
after Credit Risk's so the two never hold memory on the node at once. Fraud's training split has
about a million rows; the drift job compares against a fixed 200,000-row sample of it. With about
0.4% fraud, the performance job needs about two weeks of replay before it has 25 frauds with
known outcomes.

`performance-credit`, daily at 06:30, runs `python -m bankml.monitoring.delayed_performance
--domain credit` ([ADR-0021](../../docs/decisions/0021-production-performance-on-replayed-outcomes.md)).
It measures the production version on replayed predictions served between 37 and 7 days ago,
against the outcomes in `replay/credit/outcomes.csv`, logs a run to `bankml-credit-monitoring`, and
pushes `bankml_performance_*` gauges to the Pushgateway. With fewer than 500 predictions with
known outcomes, or fewer than 25 defaults, it pushes only what is already known: the production
version, its test metrics, the count so far and `bankml_performance_measured 0`. The Grafana
dashboard "BankML Model Performance" shows both.

## Building the replay requests

The requests are built from the raw Home Credit files, so this runs on `docker-01`, once, and
again only when the production model is retrained on a different split. Uploading resets the
cursor.

```bash
cd ~/ai-infrastructure-lab/mlops
set -a && . ./.env && set +a
uv run python -m bankml.features.credit.replay --output /tmp/replay/credit.jsonl.gz --upload
```

Then publish the replayed applicants' outcomes, which the performance job reads. Run it again
whenever the requests are rebuilt:

```bash
uv run python -m bankml.monitoring.outcomes --domain credit
```

Fraud's requests come from the raw Sparkov files the same way: 30,000 test-split transactions,
one 30-day window at 1,000 a day. It takes about 40 s and 1 GB of memory.

```bash
uv run python -m bankml.features.fraud.replay --output /tmp/replay/fraud.jsonl.gz --upload
uv run python -m bankml.monitoring.outcomes --domain fraud
```

## Deploying

The Azure Storage connection string is created once by hand and never committed. `read -s` keeps
it out of the shell history:

```bash
sudo k3s kubectl create namespace bankml
read -s AZ
sudo k3s kubectl -n bankml create secret generic azure-storage \
  --from-literal=AZURE_STORAGE_CONNECTION_STRING="$AZ"
unset AZ
```

The replay job authenticates to the API with the `replay` client key
([ADR-0017](../../docs/decisions/0017-per-client-api-keys.md)). The same key must be one of the
pairs in the Container App's `BANKML_API_KEYS` secret:

```bash
read -s KEY
sudo k3s kubectl -n bankml create secret generic bankml-api-key \
  --from-literal=BANKML_API_KEY="$KEY"
unset KEY
```

A release is a commit that sets the image tag in `kustomization.yaml`; the tag is the first 12
characters of the commit `.github/workflows/mlops-deploy.yml` built. Argo CD's `bankml`
Application applies it within about three minutes of the push
([ADR-0007](../../../docs/decisions/0007-argocd-gitops-on-k3s.md)); nothing is applied by hand.

To run either job now rather than waiting for its schedule:

```bash
sudo k3s kubectl -n bankml create job --from=cronjob/replay-credit replay-credit-manual
sudo k3s kubectl -n bankml logs -f job/replay-credit-manual
sudo k3s kubectl -n bankml create job --from=cronjob/drift-credit drift-credit-manual
sudo k3s kubectl -n bankml logs -f job/drift-credit-manual
sudo k3s kubectl -n bankml create job --from=cronjob/drift-fraud drift-fraud-manual
sudo k3s kubectl -n bankml logs -f job/drift-fraud-manual
```

A manual replay run moves the cursor like a scheduled one, so it never resends applicants.
