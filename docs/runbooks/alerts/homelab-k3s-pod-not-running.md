# Runbook: k3s pod not healthy

**Alert:** `homelab-k3s-pod-not-running`, severity warning, in
`infrastructure/homelab/monitoring/grafana/provisioning/alerting/homelab.yaml`.
**Fires when:** for 5 minutes, a pod on `k8s-01` is in phase `Failed` or `Unknown`, or one of
its containers is waiting with `ImagePullBackOff`, `ErrImagePull`, `CrashLoopBackOff`,
`CreateContainerConfigError` or `InvalidImageName`. One alert per pod, from kube-state-metrics.
**Fired** twice by 2026-12-21.

## What it means

A workload the cluster should be running is not. The alert's summary names the pod, the
namespace, and the phase or waiting reason.

| Namespace | What runs there | Deployed from |
|---|---|---|
| `nexus` | the Nexus backend and frontend | `nexus/deploy/k8s` |
| `bankml` | the replay, drift and performance CronJobs | `mlops/deploy/k8s` |
| `argocd` | Argo CD | `infrastructure/homelab/k3s/argocd` |
| `kube-system` | k3s itself and kube-state-metrics | k3s, `infrastructure/homelab/k3s/kube-state-metrics` |

Everything outside k3s's own components is deployed by Argo CD with self-heal on. **Fix it in Git,
not with `kubectl edit`**: a manual change is reverted at the next sync.

## First checks

From the Mac:

```bash
ssh k8s-01
```

On `k8s-01`, with the namespace and pod from the alert:

```bash
NS=nexus; POD=<pod from the alert>
sudo k3s kubectl -n $NS describe pod $POD | tail -25
sudo k3s kubectl -n $NS logs $POD --previous --tail=50
```

The Events at the bottom of `describe` give the reason. `logs --previous` shows the run that
crashed, for `CrashLoopBackOff`.

## By reason

**`ImagePullBackOff` or `ErrImagePull`.** The image tag does not exist or cannot be pulled.
- Images are pinned by commit tag in each `kustomization.yaml` (`nexus/deploy/k8s`) or manifest.
  Check that the tag was built: the "Nexus build and push" or "BankML build, push and deploy" run
  for that commit in GitHub Actions.
- The GHCR packages must be public; a new package starts private.
- Fix: correct the tag in Git, or rebuild, then let Argo CD sync.

**`CreateContainerConfigError`.** The pod references a Secret or ConfigMap that does not exist,
or a key missing from it. The Secrets are not in Git. Those of `bankml`, `nexus` and
`credit-desk` are created from Key Vault: `sudo k3s kubectl -n $NS get externalsecrets` shows which one failed, and
`describe` says why. The others are created by hand; recreate the missing one with
`docs/runbooks/credentials-and-k8s-01-rebuild.md`. List keys by name only:

```bash
sudo k3s kubectl -n $NS get secret <name> -o go-template='{{range $k,$v := .data}}{{$k}} {{end}}'
```

**`CrashLoopBackOff`.** The container starts and exits. Read `logs --previous`.
- The Nexus frontend runs as uid 101 with a read-only root filesystem: an error writing outside
  `/tmp` means the image no longer matches that (`nexus/deploy/k8s/frontend.yaml`).
- The backend reads Prometheus, Grafana, MLflow and Tailscale per request and reports a failed
  source in its response (`nexus/backend/app/alerts.py`), so one of them being down does not crash
  it. A crash points at the image or its configuration.

**Phase `Failed` on a CronJob's pod.** The job ran and failed. For the BankML jobs, `logs` shows
why. A failed drift or performance run also leads to the staleness alerts after two days; see
[bankml-drift-job-stale](bankml-drift-job-stale.md).

**Phase `Unknown` or an `Evicted` pod.** Usually the node is under pressure or was unreachable.
Check `df -h /` and `free -h` on `k8s-01`. A full disk also fires `homelab-disk-almost-full`.

## Resolved when

`sudo k3s kubectl -n $NS get pods` shows the pod `Running` and ready (or the CronJob's next pod
`Completed`), and the alert returns to Normal. The BankML CronJobs keep their last three failed
Jobs (`failedJobsHistoryLimit: 3`), and a failed pod left behind keeps the alert active until it
is deleted: `sudo k3s kubectl -n $NS delete pod $POD`.
