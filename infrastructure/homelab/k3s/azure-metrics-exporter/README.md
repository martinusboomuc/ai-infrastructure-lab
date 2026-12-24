# Azure metrics exporter on k8s-01

Brings the Foundry account's token, latency and request metrics from Azure Monitor to Prometheus
([ADR-0017](../../../../docs/decisions/0017-llm-usage-from-azure-monitor-through-an-exporter-on-k3s.md)).
They feed the language model's usage dashboard in Grafana.

It holds no configuration and no secret. Prometheus on `monitoring-01` chooses the metrics and time
windows in its scrape parameters, and reaches the exporter on NodePort `30083`. The pod signs in to
Azure as the Entra ID identity `azure-metrics-exporter`, with workload identity
([ADR-0015](../../../../docs/decisions/0015-k3s-workloads-reach-azure-with-workload-identity.md)).
That identity has Monitoring Reader on the one Foundry account and is defined in
`infrastructure/terraform/azure/llm-usage.tf`.

## Deploying

Argo CD syncs this directory from `main`, through
[`../argocd/apps/azure-metrics-exporter.yaml`](../argocd/apps/azure-metrics-exporter.yaml).

## When it stops answering

The Prometheus targets that use it go down. The steps are in the
[homelab-target-down runbook](../../../../docs/runbooks/alerts/homelab-target-down.md).
