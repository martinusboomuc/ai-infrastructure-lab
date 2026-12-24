# Sign-in for the lab's applications

One sign-in with a Microsoft account, in front of the applications that have none of their own
([ADR-0022](../../../../docs/decisions/0022-sign-in-with-entra-id.md)). It is oauth2-proxy, and
Traefik asks it before passing on each request.

1. Someone opens `https://k8s-01.tailfb8c1f.ts.net`, which exists on the VPN only.
2. With no session, they are sent to Entra ID. It accepts accounts of the lab's directory that have
   a role, and nobody else. Who has one is in
   [`sign-in.tf`](../../../terraform/azure/sign-in.tf).
3. Back in the lab, the request goes on with their token, which the application verifies.

A session lasts eight hours and is renewed every half hour. A person whose role is removed loses
access when the renewal is refused, or at the latest when their token expires, about an hour after
it was issued. `/oauth2/sign_out` ends the lab's session, not the Microsoft one.

## What is behind it

| Address | Application |
| --- | --- |
| `https://k8s-01.tailfb8c1f.ts.net/` | [Nexus](../../../../nexus/README.md) |
| `https://k8s-01.tailfb8c1f.ts.net/desk` | [Credit desk](../../../../credit-desk/README.md) |
| `https://k8s-01.tailfb8c1f.ts.net/mlflow` | [MLflow](../../mlflow/README.md), administrators only |
| `https://k8s-01.tailfb8c1f.ts.net/prometheus` | [Prometheus](../../monitoring/README.md), administrators only |

An application joins by including [`middleware/`](middleware) in its own namespace and naming both
middlewares in its route. It still has to verify the token itself.

MLflow and Prometheus cannot verify one, so for them the gateway checks the role
([`../internal-tools/`](../internal-tools)). Their own ports stay open to the VPN and to the machines
that call them: training, the scheduled jobs, Nexus and the alert runbooks. All the VPN's devices are
the owner's. Before anyone else joins it, its policy has to close those ports.

A program without a browser sends a token instead of a session, and it passes the same checks. The
MCP server on the owner's Mac gets one from `az login`.

`http://k8s-01/` only redirects to the HTTPS address. Argo CD stays on `/argocd` with its own
sign-in.

## HTTPS

Entra ID only returns a sign-in to an HTTPS address. Traefik gets the certificate for the machine's
name from Tailscale on `k8s-01` and renews it. That needs three things:

- **HTTPS certificates enabled** in the Tailscale admin console, under DNS. The machine's name
  then appears in the public certificate logs.
- **Permission for Traefik** to ask Tailscale for the certificate:
  [`tailscaled-certificates.conf`](../node/tailscaled-certificates.conf), installed on the node. It
  restarts Tailscale, which drops open SSH sessions for a few seconds. From `k3s/`, on the Mac:

  ```bash
  ssh k8s-01 'sudo mkdir -p /etc/systemd/system/tailscaled.service.d && sudo tee /etc/systemd/system/tailscaled.service.d/certificates.conf >/dev/null' < node/tailscaled-certificates.conf
  ssh k8s-01 'sudo systemctl daemon-reload && sudo systemctl restart --no-block tailscaled'
  ```

- **Traefik's settings,** in [`../traefik/`](../traefik).

## The one secret

It encrypts the session cookie. Create it once, on the Mac with `az login` done. Nothing is printed.
oauth2-proxy only decodes the URL-safe alphabet, so `+` and `/` are replaced. With either of them it
does not start:

```bash
openssl rand -base64 32 | tr '+/' '-_' | tr -d '\n' | az keyvault secret set --vault-name boomlab-k3s-kv --name sign-in-cookie-secret --file /dev/stdin --encoding utf-8 -o none
```

Running it again replaces the key. Then refresh the Secret and restart the gateway, which reads it
only when it starts. Everyone has to sign in again:

```bash
ssh k8s-01 'sudo k3s kubectl -n sign-in annotate externalsecret sign-in force-sync=$(date +%s) --overwrite && sleep 10 && sudo k3s kubectl -n sign-in rollout restart deploy/sign-in'
```

There is no client secret: the pod proves who it is with its service account token
([ADR-0015](../../../../docs/decisions/0015-k3s-workloads-reach-azure-with-workload-identity.md)).
