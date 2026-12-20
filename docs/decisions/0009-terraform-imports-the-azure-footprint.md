# ADR-0009: Import the Azure footprint into Terraform, with no secret values in state

**Status:** Accepted
**Date:** 2026-12-20

## Context

Every Azure resource the lab uses was created outside Terraform:

- **BankML serving** by `infrastructure/cloud/bankml-provision.sh`: `bankml-rg`, the Log Analytics
  workspace, the Container Apps environment `bankml-env`, the Container App
  `bankml-credit-serving` and the Key Vault `bankml-kv`.
- **BankML data** by hand: `bankmldvcstore` in `bankml-data-rg`, with five containers and a
  lifecycle rule that expires MLflow backups after 30 days (ADR-0004).
- **The AI layer** in Phase 0 (ADR-0008): the Foundry account, its project, two model deployments
  created in the portal after the CLI path was refused, and AI Search Free.
- **Cost alerts** in the portal: the `bankml-budget` budget with five notifications, and the
  `subscription-cost-anomaly` anomaly alert.

Nothing records how these are configured except the resources themselves. The teardown script
deletes `bankml-rg` and nothing else. Two settings were found only by reading the live
resources on 2026-12-20: the storage account accepts TLS 1.0, and two `Foundry User` role
assignments left from a Microsoft Applied Skills exercise sit on the subscription and on
`bankml-data-rg`.

The Container App also held one secret value of its own, `bankml-api-keys`. Terraform describes
a plain Container App secret by its value, so managing the app as it was would have put that
value in the configuration and in the state.

## Decision

1. **Import, do not recreate.** The configuration in `infrastructure/terraform/azure/` describes
   each resource as it is, and `import` blocks bring it into state. The first apply must plan
   "N to import, 0 to add, 0 to change, 0 to destroy". Corrections such as TLS 1.2 come after, one
   change at a time, so the import itself changes nothing.
2. **The import blocks live in one file, `imports.tf`,** and it is deleted in its own commit once
   the import is applied. A later reader sees the configuration, and the history shows how it got
   into state.
3. **One state for the Azure footprint**, key `azure.tfstate` in the account from ADR-0005, next
   to `homelab.tfstate`. The two configurations share no resources, so an apply in one cannot
   lock or damage the other.
4. **No secret value in the configuration, and none of the serving secrets in the state.**
   - `bankml-api-keys` was moved to Key Vault first, on 2026-12-20, so all five Container App
     secrets are Key Vault references read with the app's system-assigned identity. The values
     matched by SHA-256 prefix before the switch, and after it the API answered `/health` with
     200 and `/metrics` without a key with 401, not 503.
   - Terraform references each secret by its versionless URL. The `azurerm_key_vault_secret`
     resource is not used: it would store the value in state.
   - **The state still holds service keys the provider reads on its own:** the storage account's
     two access keys and connection strings, the Log Analytics workspace's shared keys, and the
     AI Search admin keys. The AI Search and Foundry keys are rejected because local auth is
     disabled. The storage keys are live, and they are what the `azure-storage-connection-string`
     secret contains. They stop working when Task 2 removes the connection string and sets
     `shared_access_key_enabled = false`; the workspace keys when its local auth is disabled.
     Until then, reading the state is equivalent to holding the storage key.
   - Only the operator can read the state today: the state account has no role assignment other
     than the operator's subscription `Owner`. The GitHub service principal is scoped to
     `bankml-rg` and cannot reach it.

5. **CI owns the image tag.** `.github/workflows/mlops-deploy.yml` sets it on every deploy, so the
   Container App ignores changes to the image. Everything else about the app is Terraform's.
6. **`prevent_destroy` on the two data stores**, the storage account and the Key Vault. They hold
   the DVC remote, the MLflow artifacts and the serving secrets, which exist nowhere else. Any
   plan that would replace them fails instead.
7. **The provider registers no resource providers** (`resource_provider_registrations = "none"`).
   Its default would register a fixed list on the first run. `Microsoft.AlertsManagement` is
   unregistered on purpose, and registrations are made deliberately.
8. **Outside this configuration:**
   - the state account `homelabtfstateboom`, which is the bootstrap (ADR-0005);
   - the operator's `Owner` role on the subscription, which Terraform runs under and should not
     be able to remove;
   - the GitHub Actions service principal's `Contributor` on `bankml-rg`, which is replaced by a
     federated identity in Task 2 and deleted rather than imported;
   - the two leftover `Foundry User` assignments, which are deleted by hand.

**Import result, 2026-12-20:**

| Check | Result |
|---|---|
| Resources imported | 26, `0 added, 0 destroyed` |
| Changes made by the import apply | 2. The Container App's secret identity went from `system`, as the CLI wrote it, to `System`, the only value the provider accepts; this created revision `--0000046`. The Log Analytics workspace's `local_authentication_enabled` was recorded at its current value. |
| API after the apply | `/health` 200, `/metrics` without a key 401 |
| `terraform plan` after the apply | No changes |
| Serving secret values in state | None (`value` empty for all five, checked on the saved plan) |

The first plan found the Key Vault in `francecentral`, created there during the region search of
mlops ADR-0011 and ADR-0012, and proposed to replace it. `prevent_destroy` stopped that plan, and
the configuration states the vault's real region. The same plan printed the AI Search query key in
plain text, because the provider does not mark `query_keys` as sensitive; the key was deleted. It
was never usable, since local auth is disabled.

## Alternatives considered

**`terraform import` commands instead of `import` blocks.**
- They do the same work.
- They lost because a command changes state with no plan to review first and leaves no record in
  the repository. An `import` block shows what will be imported in `plan`, before anything is
  written.

**Rewrite from scratch and recreate.**
- The configuration would be the only source from the start.
- It lost because recreating the Container App environment changes the API's FQDN. Recreating the
  storage account loses the DVC remote. Recreating the model deployments may hit the 715 block
  again.

**`aztfexport` to generate the configuration.**
- It reads the live resources and writes HCL and import blocks automatically.
- It lost because its output carries every computed attribute and generated names, and it would
  have written `bankml-api-keys` into the configuration as it was. Writing the configuration by
  hand is what found the TLS 1.0 setting and the leftover roles.

**Key Vault secrets managed by Terraform, values from variables.**
- The secrets would be declared next to everything else.
- It lost because the value would still be in state, readable by anyone who can read the state
  container. Creating the secret by hand and referencing it by URL keeps the value in one place.

**One state per resource group.**
- Smaller blast radius per apply.
- It lost because the footprint is 26 resources with references between groups: the
  budget covers all of them, and Task 2 gives the Container App a role on the storage account.
  Cross-state references would add `terraform_remote_state` plumbing for no real gain at this
  size.

## Consequences

- **The provisioning scripts are superseded.** `bankml-provision.sh` and `bankml-teardown.sh`
  stay for the record, marked as such. Teardown becomes `terraform destroy`, which stops at the
  storage account and the Key Vault until `prevent_destroy` is lifted on purpose.
- **Secret values are set outside Terraform.** Creating a new secret takes two steps: set its
  value with `az keyvault secret set`, then reference it in the configuration. A secret
  referenced before it exists makes the Container App revision fail to start.
- **Portal changes now show up as drift** in `plan`. Changing a deployment's capacity in the
  portal and not in the configuration gets reverted on the next apply.
- **The model deployments are managed but have never been created by Terraform.** If a deployment
  has to be replaced and the create call hits error 715-123420 again, it is created in the
  portal and imported again (ADR-0008).
- **The image in the configuration goes stale** after the first deploy. It is the image at import,
  not the running one; `az containerapp show` is the source for that.
