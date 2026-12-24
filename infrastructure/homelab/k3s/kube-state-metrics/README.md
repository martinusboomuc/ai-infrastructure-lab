# kube-state-metrics on k8s-01

Pod/deployment/daemonset-level cluster state for Prometheus. Closes the gap
`infrastructure/homelab/monitoring/README.md` names: `node_exporter` sees `k8s-01`'s own
CPU/memory as a single Linux host, not what's actually running inside the k3s cluster on top of
it — this is what does.

`kube-state-metrics.yaml` is the upstream v2.13.0 manifest (ServiceAccount, ClusterRole,
ClusterRoleBinding, Deployment, Service), pinned and kept as a plain manifest rather than a Helm
chart — matches `node_exporter`'s own explicit-versioned-artifact convention elsewhere in this repo. The
one change from upstream: the Service is `NodePort` (fixed at `30080`), not the original headless
`ClusterIP` — `monitoring-01` runs Prometheus outside the k3s cluster entirely, on a separate VM,
and a ClusterIP address has no meaning from there. See the file's own header comment for the
full reasoning.

## Deploying

Argo CD syncs this directory from `main`, through
[`../argocd/apps/kube-state-metrics.yaml`](../argocd/apps/kube-state-metrics.yaml). A change to
the manifest, including a version upgrade, is a commit.

Check it is running, on `k8s-01`:

```bash
sudo k3s kubectl -n kube-system get pods -l app.kubernetes.io/name=kube-state-metrics
sudo k3s kubectl -n kube-system get svc kube-state-metrics
curl -s http://localhost:30080/metrics | grep kube_pod_status_phase | head -3
```

`monitoring-01`'s Prometheus scrapes this over the LAN (`192.168.1.183:30080`, job
`kube-state-metrics` in `infrastructure/homelab/monitoring/prometheus.yml`) — no config on this
host beyond the manifest; nothing here needs touching when the scrape side changes.

## Tearing down

Delete `../argocd/apps/kube-state-metrics.yaml` and commit. The Application is pruned, and its
resources are removed with it.

No persistent state — kube-state-metrics only ever reflects the cluster's current state, read
live from the Kubernetes API.
