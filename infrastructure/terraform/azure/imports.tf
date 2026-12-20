# One-time import of resources created by hand or by script (docs/decisions/0009). Once the
# first apply has brought them into state these blocks do nothing, and the file is deleted in
# its own commit.

locals {
  sub       = "/subscriptions/8dface17-2a68-4de3-ade5-2a445569d284"
  bankml    = "${local.sub}/resourceGroups/bankml-rg"
  data      = "${local.sub}/resourceGroups/bankml-data-rg"
  ai        = "${local.sub}/resourceGroups/ai-layer-rg"
  vault     = "${local.bankml}/providers/Microsoft.KeyVault/vaults/bankml-kv"
  storage   = "${local.data}/providers/Microsoft.Storage/storageAccounts/bankmldvcstore"
  foundry   = "${local.ai}/providers/Microsoft.CognitiveServices/accounts/aiinfralab-foundry"
  search    = "${local.ai}/providers/Microsoft.Search/searchServices/aiinfralab-search"
  role_path = "providers/Microsoft.Authorization/roleAssignments"
}

# bankml.tf

import {
  to = azurerm_resource_group.bankml
  id = local.bankml
}

import {
  to = azurerm_log_analytics_workspace.bankml
  id = "${local.bankml}/providers/Microsoft.OperationalInsights/workspaces/workspace-bankmlrgnvAD"
}

import {
  to = azurerm_container_app_environment.bankml
  id = "${local.bankml}/providers/Microsoft.App/managedEnvironments/bankml-env"
}

import {
  to = azurerm_key_vault.bankml
  id = local.vault
}

import {
  to = azurerm_container_app.bankml_credit_serving
  id = "${local.bankml}/providers/Microsoft.App/containerApps/bankml-credit-serving"
}

import {
  to = azurerm_role_assignment.serving_reads_secrets
  id = "${local.vault}/${local.role_path}/31a3cfae-4f4b-46b3-a15a-fa3b47192ce5"
}

import {
  to = azurerm_role_assignment.operator_manages_secrets
  id = "${local.vault}/${local.role_path}/7117aa97-74a0-4411-ab42-93dfde52be70"
}

# data.tf

import {
  to = azurerm_resource_group.bankml_data
  id = local.data
}

import {
  to = azurerm_storage_account.bankml
  id = local.storage
}

import {
  for_each = toset(["backups", "dvc-remote", "mlflow-artifacts", "predictions", "replay"])
  to       = azurerm_storage_container.bankml[each.key]
  id       = "${local.storage}/blobServices/default/containers/${each.key}"
}

import {
  to = azurerm_storage_management_policy.bankml
  id = "${local.storage}/managementPolicies/default"
}

# ai-layer.tf

import {
  to = azurerm_resource_group.ai_layer
  id = local.ai
}

import {
  to = azurerm_cognitive_account.foundry
  id = local.foundry
}

import {
  to = azurerm_cognitive_account_project.ai_layer
  id = "${local.foundry}/projects/ai-layer"
}

import {
  to = azurerm_cognitive_deployment.chat
  id = "${local.foundry}/deployments/chat"
}

import {
  to = azurerm_cognitive_deployment.embed
  id = "${local.foundry}/deployments/embed"
}

import {
  to = azurerm_search_service.ai_layer
  id = local.search
}

import {
  for_each = {
    foundry_openai_user           = "${local.foundry}/${local.role_path}/1eb55cdb-087a-4ee3-a561-75501d41cc5b"
    search_service_contributor    = "${local.search}/${local.role_path}/204bf7d5-54be-4369-9a90-19e084c0a4b0"
    search_index_data_contributor = "${local.search}/${local.role_path}/59e5a23b-1c60-451c-9174-d60e0f442b4d"
  }
  to = azurerm_role_assignment.operator_ai_layer[each.key]
  id = each.value
}

# cost.tf

import {
  to = azurerm_consumption_budget_subscription.monthly
  id = "${local.sub}/providers/Microsoft.Consumption/budgets/bankml-budget"
}

import {
  to = azurerm_cost_anomaly_alert.subscription
  id = "${local.sub}/providers/Microsoft.CostManagement/scheduledActions/subscription-cost-anomaly"
}
