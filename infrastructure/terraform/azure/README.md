# Azure footprint

Terraform for every Azure resource the lab uses: BankML serving (`bankml.tf`), BankML data
(`data.tf`), the AI layer (`ai-layer.tf`), the GitHub Actions deploy identity (`github.tf`), the
incident copilot's workload identity (`copilot.tf`) and the subscription's cost alerts (`cost.tf`).
Most of it was created by script or by hand first and imported with `import` blocks, since
removed; see [ADR-0009](../../../docs/decisions/0009-terraform-imports-the-azure-footprint.md).
`copilot.tf` was written here first ([ADR-0015](../../../docs/decisions/0015-k3s-workloads-reach-azure-with-workload-identity.md)).

Run by the repository owner, from a shell logged in with `az login`. The state is in
`homelabtfstateboom`, key `azure.tfstate` (ADR-0005).

```bash
cd infrastructure/terraform/azure
cp terraform.tfvars.example terraform.tfvars   # once; set alert_email
terraform init
terraform plan -out=tfplan
terraform apply tfplan
```

## What this does not do

- **Does not hold the serving secrets.** The Key Vault and the Container App's references to it
  are here; the values are set with `az keyvault secret set`. A secret must exist in the vault
  before the Container App references it. The state does hold service keys the provider reads by
  itself, the storage account's among them (ADR-0009, decision 4), so access to the state
  account is access to the storage account.
- **Does not deploy the API.** CI sets the Container App's image on every deploy, and this
  configuration ignores it.
- **Does not manage the state account** (`homelab-tfstate-rg`), the operator's `Owner` role, or the
  GitHub Actions service principal, which Task 2 of the AI layer roadmap replaces.
- **Does not destroy the data stores.** The storage account and the Key Vault have
  `prevent_destroy`; `terraform destroy` stops at them.
