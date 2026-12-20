# ADR-0010: Deploy from GitHub Actions with OIDC through a user-assigned identity

**Status:** Accepted
**Date:** 2026-12-20

## Context

`.github/workflows/mlops-deploy.yml` rolls out a new Container App revision on every merge to
main that touches `mlops/`. It signed in with `AZURE_CREDENTIALS`, the JSON of the service
principal `bankml-github-deploy`:

- created with `az ad sp create-for-rbac`, holding `Contributor` on `bankml-rg`;
- authenticated by a client secret valid until 2027-09-22, stored as a GitHub repository secret.

`Contributor` on `bankml-rg` covers the Key Vault, the Log Analytics workspace and the Container
Apps environment as well as the app, so anyone holding that secret could change all of them. The
deploy step itself only runs `az containerapp update --image`.

A client secret also has to be rotated before it expires, and it can be copied out of the
repository settings by anyone with admin access, or out of a compromised workflow run.

## Decision

1. **OIDC instead of a client secret.**
   - The deploy job requests a token from GitHub (`id-token: write`).
   - Entra ID exchanges it for an access token of the user-assigned identity
     `bankml-github-deploy` in `bankml-rg`, through a federated identity credential.
   - Both tokens live for minutes and exist only for that run. Nothing is stored.
2. **A user-assigned managed identity, not an app registration.** It is an Azure resource, so it
   lives in the Terraform configuration with its credential and role, and it cannot be given a
   client secret at all.
3. **Only runs on main can use it.** The federated credential's subject is
   `repo:martinusboomuc@185905803/ai-infrastructure-lab@1351051288:ref:refs/heads/main`. A pull
   request, a fork or another branch receives a token with a different subject, which Entra ID
   rejects.
   - The subject carries the owner's and the repository's numeric IDs, which GitHub never
     reuses. A repository deleted and recreated under the same name would not match.
   - The first deploy used the name-only form, `repo:martinusboomuc/ai-infrastructure-lab:...`,
     and failed with `AADSTS700213: No matching federated identity record found for presented
     assertion subject`. GitHub issues the ID form for this repository, and the credential must
     match it exactly.
4. **`Container Apps Contributor` on `bankml-rg`, not `Contributor`.**
   - The role covers Container Apps, plus read and join on their environment.
   - It grants nothing on the Key Vault, the storage account, the workspace or role assignments.
   - It is scoped to the resource group because the environment's read and join permissions are
     needed next to the app's own write permission.
5. **The client ID, tenant ID and subscription ID are repository variables, not secrets.** None
   of them grants anything on its own. A job-level `if:` can read variables, so the separate job
   that checked whether the secret was set is removed.
6. **The old service principal is deleted** after a deploy succeeds with OIDC: its role
   assignment first, then the app registration, then the `AZURE_CREDENTIALS` secret.

## Alternatives considered

**Keep the client secret and narrow its role.**
- It fixes the scope, with no workflow change.
- It lost because the secret still exists, still expires, and can still be copied.

**A federated credential on the existing app registration.**
- It would keep the same client ID.
- It lost because an app registration is an Entra ID object outside the subscription, which the
  azurerm provider does not manage. It can also carry client secrets again. The managed identity
  keeps everything in one Terraform configuration.

**A GitHub environment as the subject (`environment:production`).**
- Environments add protection rules, such as a required reviewer before a deploy.
- It lost for now because the repository has one maintainer and deploys on every merge to main.
  Switching later only changes the subject and adds `environment:` to the job.

**`Contributor` on the Container App alone.**
- It is the narrowest scope.
- It lost because updating the app also needs read and join on the environment, which a
  resource-level assignment on the app does not cover.

## Consequences

- **No credential for Azure exists in GitHub.** What GitHub holds are identifiers.
- **A deploy works only from main.** Running the workflow from another branch fails at
  `azure/login`. That is intended.
- **The identity can still change any Container App in `bankml-rg`**, including its image. A
  compromised main branch can deploy any image it builds, as before. The difference is that it
  cannot touch the Key Vault or anything else in the group.
- **The deploy identity is now part of `terraform destroy`.** Removing `bankml-rg` removes the
  ability to deploy with it.
