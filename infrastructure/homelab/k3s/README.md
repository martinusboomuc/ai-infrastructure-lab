# kube-state-metrics on k8s-01

Pod/deployment/daemonset-level cluster state for Prometheus. Closes the gap
`infrastructure/homelab/monitoring/README.md` names: `node_exporter` sees `k8s-01`'s own
CPU/memory as a single Linux host, not what's actually running inside the k3s cluster on top of
it — this is what does.

`kube-state-metrics/kube-state-metrics.yaml` is the upstream v2.13.0 manifest (ServiceAccount, ClusterRole,
ClusterRoleBinding, Deployment, Service), pinned and kept as a plain manifest rather than a Helm chart —
matches `node_exporter`'s own explicit-versioned-artifact convention elsewhere in this repo. The
one change from upstream: the Service is `NodePort` (fixed at `30080`), not the original headless
`ClusterIP` — `monitoring-01` runs Prometheus outside the k3s cluster entirely, on a separate VM,
and a ClusterIP address has no meaning from there. See the file's own header comment for the
full reasoning.

## Deploying

Argo CD syncs `kube-state-metrics/` from `main` (Application `kube-state-metrics` in
`argocd/apps/`). A change to the manifest, including a version upgrade, is a commit.

Check it is running, on `k8s-01`:

```bash
sudo k3s kubectl -n kube-system get pods -l app.kubernetes.io/name=kube-state-metrics
sudo k3s kubectl -n kube-system get svc kube-state-metrics
curl -s http://localhost:30080/metrics | grep kube_pod_status_phase | head -3
```

`monitoring-01`'s Prometheus scrapes this over the LAN (`192.168.1.183:30080`, job
`kube-state-metrics` in `infrastructure/homelab/monitoring/prometheus.yml`) — no config on this
host beyond the manifest; nothing here needs touching when the scrape side changes.

## Cluster DNS

CoreDNS forwards names outside the cluster to the resolvers in the file the kubelet is given.
By default that is the node's own list, which on `k8s-01` starts with Tailscale's
`100.100.100.100`. That resolver does not answer queries forwarded from pods, so public lookups
from pods failed or came back with IPv6 addresses only, depending on which upstream CoreDNS
picked. Pods have no IPv6 route, so those lookups failed too.

`node/` holds the fix, installed on `k8s-01` as `/etc/rancher/k3s/config.yaml` and
`/etc/rancher/k3s/resolv.conf`. It gives k3s a resolver file that lists only the router:

```bash
sudo install -m 0644 node/config.yaml /etc/rancher/k3s/config.yaml
sudo install -m 0644 node/resolv.conf /etc/rancher/k3s/resolv.conf
sudo systemctl restart k3s
sudo k3s kubectl -n kube-system rollout restart deploy/coredns
```

Pods cannot resolve tailnet names (`*.ts.net`) as a result. Nothing in the cluster needs them:
Nexus reads presence through the Tailscale API and reaches the other VMs by LAN address.

## External Secrets

The operator reads Key Vault `boomlab-k3s-kv` and creates k3s Secrets from it
([ADR-0019](../../../docs/decisions/0019-k3s-secrets-from-key-vault-with-external-secrets.md)).
Argo CD installs the chart and `external-secrets/` together, from
`argocd/apps/external-secrets.yaml`. It signs in as the Entra ID identity `k3s-external-secrets`,
which can read that vault and nothing else.

Check that it runs and can sign in:

```bash
sudo k3s kubectl -n external-secrets get pods
sudo k3s kubectl get clustersecretstore key-vault
```

The store shows `Ready` as `True`.

Each application's `external-secrets.yaml` has one `ExternalSecret` per Secret, which names the
vault entries it is made from. `bankml`, `nexus` and `credit-desk` have moved; `n8n` and `odoo`
still use Secrets created by hand. This shows whether each one could be read, without showing any value:

```bash
sudo k3s kubectl get externalsecrets -A
```

`SecretSynced` means the Secret matches the vault. A failed read shows as `SecretSyncedError`, and
Argo CD reports the application as `Degraded`.

To change a value, write it to the vault from the Mac, with `az login` done. The value comes from
the command that produces it, never from the command line:

```bash
<command that prints the value> | tr -d '\n' | az keyvault secret set --vault-name boomlab-k3s-kv --name <entry> --file /dev/stdin --encoding utf-8 -o none
```

The Secret follows within an hour, or at once with the command below. Running pods keep the old
value until they restart.

```bash
sudo k3s kubectl -n <namespace> annotate externalsecret <name> force-sync=$(date +%s) --overwrite
```

A Secret changed with `kubectl` is set back to the vault's value at the next refresh.

## Workload identity

The Nexus backend reaches Foundry, AI Search and Blob as the Entra ID identity `nexus-copilot`,
with no credential in the cluster
([ADR-0015](../../../docs/decisions/0015-k3s-workloads-reach-azure-with-workload-identity.md)).
Entra ID accepts a service account token from the pod because it can verify the signature: k3s
issues tokens under `https://aiinfralaboidc.blob.core.windows.net/oidc`, and that container holds
the cluster's discovery document and public signing keys. The identity, the federated credential
and the container are in `infrastructure/terraform/azure/copilot.tf`.

`node/config.yaml` sets the issuer. Installing it restarts the API server once; running pods keep
running, and tokens issued under the old issuer stay valid because it is listed second:

```bash
sudo install -m 0644 node/config.yaml /etc/rancher/k3s/config.yaml
sudo systemctl restart k3s
```

Then publish the two files from the Mac, with the operator's `az login` (the account allows no
shared key). Both are read from the API server, so they always match what it signs with:

```bash
mkdir -p /tmp/oidc
ssh k8s-01 'sudo k3s kubectl get --raw /.well-known/openid-configuration' > /tmp/oidc/openid-configuration
ssh k8s-01 'sudo k3s kubectl get --raw /openid/v1/jwks' > /tmp/oidc/jwks
az storage blob upload --auth-mode login --account-name aiinfralaboidc -c oidc -n .well-known/openid-configuration -f /tmp/oidc/openid-configuration --content-type application/json --overwrite
az storage blob upload --auth-mode login --account-name aiinfralaboidc -c oidc -n openid/v1/jwks -f /tmp/oidc/jwks --content-type application/json --overwrite
```

**Republish the keys whenever k3s's service account key changes,** which happens when `k8s-01` is
rebuilt. Until then Entra ID rejects the backend's tokens, and the copilot fails with
`AADSTS700027` or similar while the rest of Nexus keeps working.

## Tearing down

Delete `argocd/apps/kube-state-metrics.yaml` and commit. The Application is pruned, and its
resources are removed with it.

No persistent state — kube-state-metrics only ever reflects the cluster's current state, read
live from the Kubernetes API.

## Argo CD

Argo CD v3.5.7 keeps the cluster in sync with `main`
([ADR-0007](../../../docs/decisions/0007-argocd-gitops-on-k3s.md)). `argocd/` holds the pinned
upstream install, the `/argocd` ingress, and the root Application `homelab`, which owns every
Application in `argocd/apps/`: `nexus`, `bankml`, and `argocd` itself.

UI: `http://k8s-01/argocd`, on the LAN and tailnet only. User `admin`; the first password is in a
Secret that the install creates, read on `k8s-01`:

```bash
sudo k3s kubectl -n argocd get secret argocd-initial-admin-secret \
  -o jsonpath='{.data.password}' | base64 -d; echo
```

Change it in the UI (User Info, Update Password), then delete that Secret.

Bootstrap, once, on a fresh cluster. Server-side apply because the CRDs exceed the client-side
annotation limit; the second apply is needed because the root Application cannot be created until
the CRDs exist:

```bash
cd ai-infrastructure-lab/infrastructure/homelab/k3s
sudo k3s kubectl apply --server-side --force-conflicts -k argocd
sudo k3s kubectl -n argocd wait --for=condition=available --timeout=600s deploy --all
sudo k3s kubectl apply --server-side --force-conflicts -k argocd
```

After that, every change, including an Argo CD upgrade, is a commit. Only the k3s node
configuration in `node/` and the hand-made Secrets stay outside Git.

Prometheus on `monitoring-01` scrapes the application controller on NodePort `30082`
(`argocd/metrics-nodeport.yaml`, job `argocd`). The upstream install's NetworkPolicy only admits
pods on that port, so `argocd/metrics-network-policy.yaml` also admits `192.168.1.136`. The Grafana rule `homelab-argocd-app-unhealthy`
(`monitoring/grafana/provisioning/alerting/argocd.yaml`) alerts on Discord when an Application has
not been both Synced and Healthy for 15 minutes, which is what a failed release looks like.

Where the cluster's hand-made Secrets come from, how to rotate them, and how to rebuild `k8s-01`
from nothing are in
[the credentials and rebuild runbook](../../../docs/runbooks/credentials-and-k8s-01-rebuild.md).
