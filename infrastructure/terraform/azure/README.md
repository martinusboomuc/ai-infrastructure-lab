# Azure footprint

Terraform for every Azure resource the lab uses: BankML serving (`bankml.tf`), BankML data
(`data.tf`), the AI layer (`ai-layer.tf`), the GitHub Actions deploy identity (`github.tf`), the
incident copilot's workload identity (`copilot.tf`), who may sign in to the lab's applications
(`sign-in.tf`) and the subscription's cost alerts (`cost.tf`).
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

## Who may sign in

An account does not give access ([ADR-0022](../../../docs/decisions/0022-sign-in-with-entra-id.md)).
A person signs in only with a role, and the roles are assigned in `sign-in.tf`. The owner is the
administrator. To let someone decide cases, they need an account in the directory, and its object ID
in `terraform.tfvars`: in `analyst_object_ids` for loan applications, or in `fraud_analyst_object_ids`
for card payments. The same person in both is refused
([ADR-0026](../../../docs/decisions/0026-one-desk-for-credit-and-fraud.md)). To remove them, take it
out and apply.

`az login` can also get a token for the lab, which the MCP server uses. It carries the same person and
role, so it opens nothing a sign-in would not.

Two directory settings are not in the provider and are set by hand in the
[Entra admin center](https://entra.microsoft.com):

- **External Identities, External collaboration settings:** only users assigned to specific admin
  roles can invite guests, and guest self-service sign up is off.
- **Overview, Properties, Manage security defaults:** enabled, which requires MFA.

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
