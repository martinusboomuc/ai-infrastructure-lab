# BankML serving: the Container App and what it depends on. Created by
# infrastructure/cloud/bankml-provision.sh, imported here (docs/decisions/0009).

locals {
  # Environment variables. A `secret` is a Key Vault secret the Container App reads by reference
  # with its system-assigned identity; no secret value exists in this configuration or its state.
  # A `value` is not secret. The list is in the order the API returns it, so the plan shows no
  # reordering.
  serving_env = [
    { name = "MLFLOW_TRACKING_URI", secret = "mlflow-tracking-uri" },
    { name = "CF_ACCESS_CLIENT_ID", secret = "cf-access-client-id" },
    { name = "CF_ACCESS_CLIENT_SECRET", secret = "cf-access-client-secret" },
    { name = "BANKML_API_KEYS", secret = "bankml-api-keys" },
    # Blob access through the app's identity, not the account key (docs/decisions/0011).
    { name = "AZURE_STORAGE_ACCOUNT_URL", value = azurerm_storage_account.bankml.primary_blob_endpoint },
    # Plain-language explanations through the Foundry chat deployment (mlops ADR-0029).
    { name = "FOUNDRY_OPENAI_ENDPOINT", value = "https://${azurerm_cognitive_account.foundry.custom_subdomain_name}.openai.azure.com" },
    { name = "FOUNDRY_CHAT_DEPLOYMENT", value = azurerm_cognitive_deployment.chat.name },
  ]
  serving_secrets = [
    "mlflow-tracking-uri",
    "bankml-api-keys",
    "cf-access-client-id",
    "cf-access-client-secret",
  ]
}

resource "azurerm_resource_group" "bankml" {
  name     = "bankml-rg"
  location = "spaincentral"
}

resource "azurerm_log_analytics_workspace" "bankml" {
  name                = "workspace-bankmlrgnvAD"
  location            = azurerm_resource_group.bankml.location
  resource_group_name = azurerm_resource_group.bankml.name
  sku                 = "PerGB2018"
  retention_in_days   = 30

  # The provider's default, stated so the import plan's only change here is recording it.
  local_authentication_enabled = true
}

resource "azurerm_container_app_environment" "bankml" {
  name                       = "bankml-env"
  location                   = azurerm_resource_group.bankml.location
  resource_group_name        = azurerm_resource_group.bankml.name
  log_analytics_workspace_id = azurerm_log_analytics_workspace.bankml.id
  logs_destination           = "log-analytics"

  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }
}

resource "azurerm_key_vault" "bankml" {
  name = "bankml-kv"
  # Created in francecentral during the region search of mlops ADR-0011 and ADR-0012, before the
  # Container Apps environment found spaincentral. Moving it means recreating it.
  location                   = "francecentral"
  resource_group_name        = azurerm_resource_group.bankml.name
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  soft_delete_retention_days = 90

  # Holds the only copy of the serving secrets. Their values are set by hand, never here.
  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_container_app" "bankml_credit_serving" {
  name                         = "bankml-credit-serving"
  resource_group_name          = azurerm_resource_group.bankml.name
  container_app_environment_id = azurerm_container_app_environment.bankml.id
  revision_mode                = "Single"
  workload_profile_name        = "Consumption"
  max_inactive_revisions       = 100

  identity {
    type = "SystemAssigned"
  }

  dynamic "secret" {
    for_each = local.serving_secrets
    content {
      name                = secret.value
      key_vault_secret_id = "${azurerm_key_vault.bankml.vault_uri}secrets/${secret.value}"
      # The provider accepts only "System". The CLI wrote "system" (identityref:system), so the
      # first apply rewrites the casing; the reference and the identity stay the same.
      identity = "System"
    }
  }

  ingress {
    external_enabled           = true
    target_port                = 8000
    transport                  = "auto"
    allow_insecure_connections = false

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas                = 0
    max_replicas                = 3
    cooldown_period_in_seconds  = 300
    polling_interval_in_seconds = 30

    container {
      name   = "bankml-credit-serving"
      image  = "ghcr.io/martinusboomuc/ai-infrastructure-lab/bankml-serving:167d33cf074a"
      cpu    = 0.5
      memory = "1Gi"

      dynamic "env" {
        for_each = local.serving_env
        content {
          name        = env.value.name
          secret_name = lookup(env.value, "secret", null)
          value       = lookup(env.value, "value", null)
        }
      }
    }
  }

  # The image tag belongs to CI: .github/workflows/mlops-deploy.yml sets it on every deploy.
  # The value above is only what was live at import.
  lifecycle {
    ignore_changes = [template[0].container[0].image]
  }
}

resource "azurerm_role_assignment" "serving_reads_secrets" {
  scope                = azurerm_key_vault.bankml.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_container_app.bankml_credit_serving.identity[0].principal_id
}

# The serving API appends to the prediction log and nothing else, so its data role is scoped to
# that one container.
resource "azurerm_role_assignment" "serving_writes_predictions" {
  scope                = azurerm_storage_container.bankml["predictions"].id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_container_app.bankml_credit_serving.identity[0].principal_id
}

# Explanation drafts and their reviews (mlops ADR-0029), next to the prediction log.
resource "azurerm_role_assignment" "serving_writes_explanations" {
  scope                = azurerm_storage_container.bankml["explanations"].id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = azurerm_container_app.bankml_credit_serving.identity[0].principal_id
}

# The production models, copied there at each promotion (mlops ADR-0030). Read only: the API never
# writes a model.
resource "azurerm_role_assignment" "serving_reads_models" {
  scope                = azurerm_storage_container.bankml["serving-models"].id
  role_definition_name = "Storage Blob Data Reader"
  principal_id         = azurerm_container_app.bankml_credit_serving.identity[0].principal_id
}

# Inference on the Foundry deployments, with no key (lab ADR-0008). The role allows calling a
# deployment, not creating or changing one.
resource "azurerm_role_assignment" "serving_calls_foundry" {
  scope                = azurerm_cognitive_account.foundry.id
  role_definition_name = "Cognitive Services OpenAI User"
  principal_id         = azurerm_container_app.bankml_credit_serving.identity[0].principal_id
}

# The operator sets secret values by hand (az keyvault secret set).
resource "azurerm_role_assignment" "operator_manages_secrets" {
  scope                = azurerm_key_vault.bankml.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}
