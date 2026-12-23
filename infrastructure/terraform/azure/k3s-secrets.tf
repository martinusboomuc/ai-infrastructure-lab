# The Key Vault the k3s Secrets are created from, and the identity the External Secrets Operator on
# k8s-01 reads it with (docs/decisions/0019). The values are written by the owner, never here, so
# the state does not hold them.

resource "azurerm_resource_group" "k3s_secrets" {
  name     = "k3s-secrets-rg"
  location = "spaincentral"
}

resource "azurerm_key_vault" "k3s" {
  name                       = "boomlab-k3s-kv"
  location                   = azurerm_resource_group.k3s_secrets.location
  resource_group_name        = azurerm_resource_group.k3s_secrets.name
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  soft_delete_retention_days = 90
  # Cannot be turned off again. For most of the values this vault and the cluster hold the only
  # copies, and nobody can purge a deleted one before the 90 days are over.
  purge_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }
}

# The owner writes the values. Subscription Owner does not include the data plane.
resource "azurerm_role_assignment" "operator_writes_k3s_secrets" {
  scope                = azurerm_key_vault.k3s.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "azurerm_user_assigned_identity" "k3s_external_secrets" {
  name                = "k3s-external-secrets"
  location            = azurerm_resource_group.k3s_secrets.location
  resource_group_name = azurerm_resource_group.k3s_secrets.name
}

resource "azurerm_federated_identity_credential" "k3s_external_secrets" {
  name                      = "k3s-external-secrets"
  user_assigned_identity_id = azurerm_user_assigned_identity.k3s_external_secrets.id
  issuer                    = local.k3s_oidc_issuer
  audience                  = ["api://AzureADTokenExchange"]
  subject                   = "system:serviceaccount:external-secrets:key-vault-reader"
}

# Read only, and on this vault only.
resource "azurerm_role_assignment" "k3s_external_secrets_reads" {
  scope                = azurerm_key_vault.k3s.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.k3s_external_secrets.principal_id
}
