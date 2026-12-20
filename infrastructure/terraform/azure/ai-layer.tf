# The AI layer (docs/decisions/0008). The model deployments were created in the portal, after the
# CLI path was refused with error 715-123420, and are imported here.

resource "azurerm_resource_group" "ai_layer" {
  name     = "ai-layer-rg"
  location = "spaincentral"
}

resource "azurerm_cognitive_account" "foundry" {
  name                       = "aiinfralab-foundry"
  location                   = azurerm_resource_group.ai_layer.location
  resource_group_name        = azurerm_resource_group.ai_layer.name
  kind                       = "AIServices"
  sku_name                   = "S0"
  custom_subdomain_name      = "aiinfralab-foundry"
  project_management_enabled = true
  local_auth_enabled         = false

  identity {
    type = "SystemAssigned"
  }
}

resource "azurerm_cognitive_account_project" "ai_layer" {
  name                 = "ai-layer"
  cognitive_account_id = azurerm_cognitive_account.foundry.id
  location             = azurerm_resource_group.ai_layer.location

  identity {
    type = "SystemAssigned"
  }
}

resource "azurerm_cognitive_deployment" "chat" {
  name                   = "chat"
  cognitive_account_id   = azurerm_cognitive_account.foundry.id
  rai_policy_name        = "Microsoft.DefaultV2"
  version_upgrade_option = "OnceNewDefaultVersionAvailable"

  model {
    format  = "OpenAI"
    name    = "gpt-4.1-mini"
    version = "2025-04-14"
  }

  # Thousands of tokens a minute. Prompts may be processed in any Azure region.
  sku {
    name     = "GlobalStandard"
    capacity = 10
  }
}

resource "azurerm_cognitive_deployment" "embed" {
  name                   = "embed"
  cognitive_account_id   = azurerm_cognitive_account.foundry.id
  rai_policy_name        = "Microsoft.DefaultV2"
  version_upgrade_option = "OnceNewDefaultVersionAvailable"

  model {
    format  = "OpenAI"
    name    = "text-embedding-3-small"
    version = "1"
  }

  # Processed inside the EU Data Zone.
  sku {
    name     = "DataZoneStandard"
    capacity = 50
  }
}

resource "azurerm_search_service" "ai_layer" {
  name                         = "aiinfralab-search"
  location                     = azurerm_resource_group.ai_layer.location
  resource_group_name          = azurerm_resource_group.ai_layer.name
  sku                          = "free"
  local_authentication_enabled = false

  # The API reports semantic ranking as "free" on the Free tier, a value the service sets by
  # itself. Without this, every plan would try to clear it.
  lifecycle {
    ignore_changes = [semantic_search_sku]
  }
}

# The operator's data-plane roles, each scoped to its own service. No keys exist.
locals {
  operator_roles = {
    foundry_openai_user = {
      scope = azurerm_cognitive_account.foundry.id
      role  = "Cognitive Services OpenAI User"
    }
    search_service_contributor = {
      scope = azurerm_search_service.ai_layer.id
      role  = "Search Service Contributor"
    }
    search_index_data_contributor = {
      scope = azurerm_search_service.ai_layer.id
      role  = "Search Index Data Contributor"
    }
  }
}

resource "azurerm_role_assignment" "operator_ai_layer" {
  for_each = local.operator_roles

  scope                = each.value.scope
  role_definition_name = each.value.role
  principal_id         = data.azurerm_client_config.current.object_id
}
