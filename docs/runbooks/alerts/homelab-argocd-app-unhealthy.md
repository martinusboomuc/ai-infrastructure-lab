# Runbook: Argo CD application out of sync or unhealthy

**Alert:** `homelab-argocd-app-unhealthy`, severity warning, in
`infrastructure/homelab/monitoring/grafana/provisioning/alerting/argocd.yaml`.
**Fires when:** an Argo CD Application is not both `Synced` and `Healthy` for 15 minutes. One
alert per Application, labelled with its sync and health status.
**Fired** once by 2026-12-21, and was pending 12 times: every release passes through
`OutOfSync` and `Progressing` briefly, which is why the rule waits 15 minutes.

## What it means

The cluster does not run what `main` says (ADR-0007). Argo CD on `k8s-01` polls the repository
every 3 minutes and applies these Applications, all with automated sync, prune and self-heal:

| Application | Path in the repository |
|---|---|
| `homelab` | `infrastructure/homelab/k3s/argocd/apps`, the root that creates the others |
| `argocd` | `infrastructure/homelab/k3s/argocd` |
| `nexus` | `nexus/deploy/k8s` |
| `bankml` | `mlops/deploy/k8s` |
| `kube-state-metrics` | `infrastructure/homelab/k3s/kube-state-metrics` |

- **`OutOfSync` that stays:** a manifest failed to apply. Usually invalid YAML or a field the API
  rejects, from the last commit to that path.
- **`Degraded` or `Progressing` that stays:** the manifests applied, but the pods never became
  ready: a missing image, a missing Secret, or a crash. Then `homelab-k3s-pod-not-running` fires
  too, and [its runbook](homelab-k3s-pod-not-running.md) has the per-reason fixes.

## First checks

The failing resource and its message: <http://k8s-01/argocd/applications/argocd/nexus> (replace
the last part with the Application from the alert).

Or from the Mac:

```bash
ssh k8s-01
```

On `k8s-01`:

```bash
APP=nexus
sudo k3s kubectl -n argocd get application $APP -o jsonpath='{.status.sync.status} {.status.health.status}{"\n"}'
sudo k3s kubectl -n argocd get application $APP -o jsonpath='{.status.conditions}{"\n"}'
sudo k3s kubectl -n argocd get application $APP -o jsonpath='{range .status.resources[?(@.health.status!="Healthy")]}{.kind}/{.name}: {.health.status} {.health.message}{"\n"}{end}'
```

Then find what changed: `git log -5 -- <path from the table>` on the Mac.

## Fixing it

Fix it in Git and push. Argo CD picks it up within 3 minutes. Do not fix the cluster with
`kubectl edit` or `kubectl apply`: self-heal reverts it, and the repository stops describing the
cluster.

- **A bad commit:** revert it (`git revert <sha>`) and push.
- **A release that needs an image that is not built yet:** wait for the image workflow, or pin the
  previous tag. A manifest and the image it needs go in separate commits, image first, as for the
  Nexus frontend on 2026-12-20.
- **A Secret that is not in Git:** create it on `k8s-01` from
  `docs/runbooks/credentials-and-k8s-01-rebuild.md`; Argo CD retries the sync on its own.

To make Argo CD look at once instead of waiting for the poll, on `k8s-01`:

```bash
sudo k3s kubectl -n argocd annotate application $APP argocd.argoproj.io/refresh=hard --overwrite
```

## Resolved when

The Application shows `Synced` and `Healthy`, and the alert returns to Normal. If Argo CD's own
metrics stop being scraped, `homelab-target-down` fires on `job="argocd"` instead.
