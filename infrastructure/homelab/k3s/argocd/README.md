# Argo CD on k8s-01

Argo CD v3.5.7 keeps the cluster in sync with `main`
([ADR-0007](../../../../docs/decisions/0007-argocd-gitops-on-k3s.md)). This directory
holds the pinned upstream install, the `/argocd` ingress, and the root Application `homelab`, which
owns every Application in [`apps/`](apps).

| Application | What it deploys |
| --- | --- |
| `argocd` | Argo CD itself, from this directory |
| `nexus` | [Nexus](../../../../nexus/README.md) |
| `credit-desk` | [Credit desk](../../../../credit-desk/README.md) |
| `odoo` | [Odoo](../odoo/README.md), the CRM |
| `n8n` | [n8n](../n8n/README.md) |
| `bankml` | [BankML's scheduled jobs](../../../../mlops/deploy/k8s/README.md) |
| `sign-in` | [The lab's sign-in](../sign-in/README.md) |
| `internal-tools` | [MLflow and Prometheus behind the sign-in](../sign-in/README.md#what-is-behind-it) |
| `traefik` | [Settings for the Traefik that k3s installs](../sign-in/README.md#https) |
| `external-secrets` | [The External Secrets Operator](../external-secrets/README.md) |
| `kube-state-metrics` | [kube-state-metrics](../kube-state-metrics/README.md) |
| `azure-metrics-exporter` | [The Azure metrics exporter](../azure-metrics-exporter/README.md) |

## Using it

`http://k8s-01/argocd`, on the LAN and tailnet only. User `admin`; the first password is in a
Secret that the install creates, read on `k8s-01`:

```bash
sudo k3s kubectl -n argocd get secret argocd-initial-admin-secret \
  -o jsonpath='{.data.password}' | base64 -d; echo
```

Change it in the UI (User Info, Update Password), then delete that Secret.

## Bootstrapping

Once, on a fresh cluster. Server-side apply because the CRDs exceed the client-side
annotation limit; the second apply is needed because the root Application cannot be created until
the CRDs exist:

```bash
cd ai-infrastructure-lab/infrastructure/homelab/k3s
sudo k3s kubectl apply --server-side --force-conflicts -k argocd
sudo k3s kubectl -n argocd wait --for=condition=available --timeout=600s deploy --all
sudo k3s kubectl apply --server-side --force-conflicts -k argocd
```

After that, every change, including an Argo CD upgrade, is a commit. Only the k3s node
configuration in [`../node/`](../node) and the values in Key Vault stay outside Git.

## Monitoring

Prometheus on `monitoring-01` scrapes the application controller on NodePort `30082`
(`metrics-nodeport.yaml`, job `argocd`). The upstream install's NetworkPolicy only admits
pods on that port, so `metrics-network-policy.yaml` also admits `192.168.1.136`.

The Grafana rule `homelab-argocd-app-unhealthy`
(`../../monitoring/grafana/provisioning/alerting/argocd.yaml`) alerts on Discord when an
Application has not been both Synced and Healthy for 15 minutes, which is what a failed release
looks like. Its runbook is
[homelab-argocd-app-unhealthy](../../../../docs/runbooks/alerts/homelab-argocd-app-unhealthy.md).

## Rebuilding

Where the values of the Secrets come from, how to rotate them, and how to rebuild `k8s-01`
from nothing are in
[the credentials and rebuild runbook](../../../../docs/runbooks/credentials-and-k8s-01-rebuild.md).
