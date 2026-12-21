# The incident copilot in the Nexus backend on k8s-01 reaches Foundry, AI Search and Blob with
# workload identity federation: Entra ID trusts service account tokens that k3s signs, so no
# credential for Azure exists in the cluster (docs/decisions/0014, docs/decisions/0015).

# Entra ID reads the cluster's discovery document and public signing keys from here. They are
# public by design and the account holds nothing else; the owner uploads both files after reading
# them from the cluster (infrastructure/homelab/k3s/README.md, "Workload identity").
resource "azurerm_storage_account" "oidc" {
  provider = azurerm.storage_arm_only

  name                            = "aiinfralaboidc"
  location                        = azurerm_resource_group.ai_layer.location
  resource_group_name             = azurerm_resource_group.ai_layer.name
  account_kind                    = "StorageV2"
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  allow_nested_items_to_be_public = true
  shared_access_key_enabled       = false
}

resource "azurerm_storage_container" "oidc" {
  name                  = "oidc"
  storage_account_id    = azurerm_storage_account.oidc.id
  container_access_type = "blob"
}

# The token's `iss` claim must equal this exactly; k3s is configured with the same string.
locals {
  k3s_oidc_issuer = "${azurerm_storage_account.oidc.primary_blob_endpoint}${azurerm_storage_container.oidc.name}"
}

# Uploading the two files is the operator's job, with Entra ID, since shared keys are off.
resource "azurerm_role_assignment" "operator_publishes_oidc" {
  scope                = azurerm_storage_container.oidc.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = data.azurerm_client_config.current.object_id
}

resource "azurerm_user_assigned_identity" "nexus_copilot" {
  name                = "nexus-copilot"
  location            = azurerm_resource_group.ai_layer.location
  resource_group_name = azurerm_resource_group.ai_layer.name
}

# Only the Nexus backend's service account matches. Another pod, or another namespace, gets a
# token with a different subject, which Entra ID rejects.
resource "azurerm_federated_identity_credential" "nexus_backend" {
  name                      = "k3s-nexus-backend"
  user_assigned_identity_id = azurerm_user_assigned_identity.nexus_copilot.id
  issuer                    = local.k3s_oidc_issuer
  audience                  = ["api://AzureADTokenExchange"]
  subject                   = "system:serviceaccount:nexus:nexus-backend"
}

# The loop's model calls, search_docs's embedding and index reads, and the run records. Nothing
# else: no other container, no index writes, no keys.
locals {
  nexus_copilot_roles = {
    foundry_openai_user = {
      scope = azurerm_cognitive_account.foundry.id
      role  = "Cognitive Services OpenAI User"
    }
    search_index_data_reader = {
      scope = azurerm_search_service.ai_layer.id
      role  = "Search Index Data Reader"
    }
    copilot_runs = {
      scope = azurerm_storage_container.bankml["copilot"].id
      role  = "Storage Blob Data Contributor"
    }
  }
}

resource "azurerm_role_assignment" "nexus_copilot" {
  for_each = local.nexus_copilot_roles

  scope                = each.value.scope
  role_definition_name = each.value.role
  principal_id         = azurerm_user_assigned_identity.nexus_copilot.principal_id
}
