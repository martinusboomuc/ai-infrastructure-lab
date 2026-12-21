# ADR-0015: k3s workloads reach Azure with workload identity federation, not a client secret

**Status:** Accepted
**Date:** 2026-12-21

## Context

The incident copilot runs in the Nexus backend on `k8s-01`
([ADR-0014](0014-incident-copilot-with-its-own-tool-loop.md)). It calls three Azure services:

- the Foundry `chat` deployment, for the loop;
- Foundry `embed` and AI Search, through `search_docs` (ADR-0012);
- Blob Storage, for the run records.

All three accept Entra ID only for this use: Foundry and AI Search have local authentication
disabled (ADR-0008), and the run records follow ADR-0011 rather than the account key. Inside
Azure, the BankML Container App has a managed identity. A pod on the homelab has none.

Task 2 set the standard this has to meet: no client secret exists for GitHub Actions, and the
Container App holds no secret value of its own. GitHub Actions meets it with OIDC federation
(ADR-0010): Entra ID trusts tokens that GitHub signs, so nothing long-lived is stored.

Kubernetes signs a token for every service account. Entra ID can trust those tokens in the same
way, if it can fetch the cluster's OpenID discovery document and signing keys from a public HTTPS
URL. k3s serves them only on its API server, which is on the LAN and the tailnet.

## Decision

1. **A user-assigned identity `nexus-copilot` in `ai-layer-rg`,** with a federated credential
   whose subject is `system:serviceaccount:nexus:nexus-backend`, and these roles only:
   - Cognitive Services OpenAI User on `aiinfralab-foundry`;
   - Search Index Data Reader on `aiinfralab-search`;
   - Storage Blob Data Contributor on the `copilot` container, not the account.
2. **The cluster's discovery document and public signing keys are published** in a public `oidc`
   container on a new storage account, `aiinfralaboidc`, that holds nothing else. Both files are
   public by design: they carry the issuer URL and public keys, and no secret.
3. **k3s issues tokens under that URL.** `/etc/rancher/k3s/config.yaml` gains:
   - `service-account-issuer` set to the container's URL, listed first so new tokens carry it;
   - the cluster's current issuer, listed second, so tokens already issued stay valid;
   - `service-account-jwks-uri` pointing at the published keys.
4. **The backend pod mounts a projected service account token** with the audience
   `api://AzureADTokenExchange`, and sets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and
   `AZURE_FEDERATED_TOKEN_FILE`. `DefaultAzureCredential` exchanges it for an Entra ID token. No
   Azure Workload Identity webhook is installed: one Deployment does not need a mutating admission
   controller to add four lines.
5. **`automountServiceAccountToken` stays false.** The projected token's audience is Azure, so the
   Kubernetes API server does not accept it, and the backend still cannot call that API.
6. **All of it is Terraform** in `infrastructure/terraform/azure/`, except the two published
   files, which the owner uploads after reading them from the cluster.

## Alternatives considered

**A service principal with a client secret,** stored as a k3s Secret.
- The usual answer, and half an hour of work.
- It lost because it is the credential Task 2 removed from GitHub Actions: a value that can be
  copied out of the cluster and used from anywhere until it expires, and that needs rotating.

**A service principal with a certificate.**
- Stronger than a secret: the private key never leaves the cluster.
- It lost because the private key is still a long-lived file in a k3s Secret, with an expiry to
  track and a rotation to run.

**Azure Arc-enabled Kubernetes,** which provides workload identity for connected clusters.
- Microsoft hosts the issuer, and the cluster appears in the portal.
- It lost because it installs a set of agents in the cluster with outbound connections to Azure,
  for one Deployment that needs one identity.

**Keep the copilot's Azure calls out of the cluster,** proxying them through the BankML Container
App's managed identity.
- No new identity at all.
- It lost because the BankML API would gain a general model and search proxy outside its purpose,
  reachable with a BankML client key, and its identity would gain roles it does not need.

## Consequences

- **No credential for Azure exists on `k8s-01`.** A copied token expires within the hour, and it
  is accepted only for `nexus-copilot`'s three roles.
- **The cluster's signing keys are now part of an external trust.** If k3s rotates its service
  account key, for instance on a rebuild of `k8s-01`, the published keys must be updated, or
  Entra ID rejects the backend's tokens and the copilot fails. The rebuild runbook gains this
  step.
- **Changing the issuer restarts the k3s server** once. Existing tokens stay valid through the
  second issuer, so Argo CD and the other workloads keep working; this is checked after the
  restart.
- **A second storage account with anonymous read on one container.** It is the only one in the
  lab, and it holds two public files. Shared key access is disabled on it from the start.
- **The same identity pattern serves other k3s workloads,** such as an External Secrets operator
  reading Key Vault for the remaining Task 2 item, each with its own identity and subject.
