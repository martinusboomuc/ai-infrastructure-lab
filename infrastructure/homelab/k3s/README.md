# k3s on k8s-01

Kubernetes on one node, for the lab's applications
([ADR-0002](../../../docs/decisions/0002-proxmox-vm-layout.md)). Argo CD keeps everything below in
sync with `main`, so a change is a commit. Installing k3s itself is in the
[homelab README](../README.md), "k3s on k8s-01".

| Directory | What it is |
| --- | --- |
| [`argocd/`](argocd/README.md) | Argo CD, and the list of what the cluster runs |
| [`odoo/`](odoo/README.md) | Odoo, the CRM |
| [`n8n/`](n8n/README.md) | n8n, which tells the analysts that applications are waiting |
| [`sign-in/`](sign-in/README.md) | The sign-in in front of the lab's applications |
| [`internal-tools/`](sign-in/README.md#what-is-behind-it) | MLflow and Prometheus behind the sign-in, for administrators |
| [`traefik/`](sign-in/README.md#https) | Settings for the Traefik that k3s installs: HTTPS certificates, and routes to the other VMs |
| [`external-secrets/`](external-secrets/README.md) | The operator that creates Secrets from Key Vault |
| [`kube-state-metrics/`](kube-state-metrics/README.md) | The cluster's state, for Prometheus |
| [`azure-metrics-exporter/`](azure-metrics-exporter/README.md) | The language model's usage, for Prometheus |
| [`node/`](node) | The configuration of k3s on the node, described below |

Nexus, the Credit desk and BankML's jobs keep their manifests next to their code, in
[`nexus/deploy/k8s`](../../../nexus/deploy/k8s),
[`credit-desk/deploy/k8s`](../../../credit-desk/deploy/k8s) and
[`mlops/deploy/k8s`](../../../mlops/deploy/k8s/README.md).

## Cluster DNS

CoreDNS forwards names outside the cluster to the resolvers in the file the kubelet is given.
By default that is the node's own list, which on `k8s-01` starts with Tailscale's
`100.100.100.100`. That resolver does not answer queries forwarded from pods, so public lookups
from pods failed or came back with IPv6 addresses only, depending on which upstream CoreDNS
picked. Pods have no IPv6 route, so those lookups failed too.

`node/` holds the fix, installed on `k8s-01` as `/etc/rancher/k3s/config.yaml` and
`/etc/rancher/k3s/resolv.conf`. It gives k3s a resolver file that lists the router and Cloudflare's
`1.1.1.1`:

```bash
sudo install -m 0644 node/config.yaml /etc/rancher/k3s/config.yaml
sudo install -m 0644 node/resolv.conf /etc/rancher/k3s/resolv.conf
sudo systemctl restart k3s
sudo k3s kubectl -n kube-system rollout restart deploy/coredns
```

After a change to `resolv.conf` alone, restarting CoreDNS is enough.

The second resolver is there because the router stopped answering for a few seconds on 2026-12-25,
and the incident copilot lost its search of the documentation to it. CoreDNS uses both, and asks
the other when one gives no answer. So Cloudflare sees part of the public names the cluster looks
up, never the names inside it.

Pods cannot resolve tailnet names (`*.ts.net`) as a result. Nothing in the cluster needs them:
Nexus reads presence through the Tailscale API and reaches the other VMs by LAN address.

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
