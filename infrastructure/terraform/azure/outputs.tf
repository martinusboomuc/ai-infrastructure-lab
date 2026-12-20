# Identifiers, not secrets: set as GitHub repository variables for azure/login.
output "github_deploy_client_id" {
  value = azurerm_user_assigned_identity.github_deploy.client_id
}

output "tenant_id" {
  value = data.azurerm_client_config.current.tenant_id
}

output "subscription_id" {
  value = data.azurerm_client_config.current.subscription_id
}
