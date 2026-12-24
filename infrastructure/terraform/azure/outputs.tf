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

# Identifiers, not secrets: the Nexus backend's AZURE_CLIENT_ID, and the issuer k3s signs with.
output "nexus_copilot_client_id" {
  value = azurerm_user_assigned_identity.nexus_copilot.client_id
}

output "k3s_oidc_issuer" {
  value = local.k3s_oidc_issuer
}

# Identifier, not a secret: the azure-metrics-exporter's AZURE_CLIENT_ID on k3s.
output "azure_metrics_exporter_client_id" {
  value = azurerm_user_assigned_identity.azure_metrics_exporter.client_id
}

# Identifiers, not secrets: the endpoint the Credit desk sends through, and the domain its sender
# address uses (donotreply@<this domain>).
output "credit_desk_email_endpoint" {
  value = "https://${azurerm_communication_service.credit_desk.hostname}"
}

output "credit_desk_sender_domain" {
  value = azurerm_email_communication_service_domain.azure_managed.mail_from_sender_domain
}

# Identifier, not a secret: the Credit desk's AZURE_CLIENT_ID on k3s.
output "credit_desk_client_id" {
  value = azurerm_user_assigned_identity.credit_desk.client_id
}

# Identifiers, not secrets: what the External Secrets Operator on k3s signs in as, and the vault it
# reads.
output "k3s_external_secrets_client_id" {
  value = azurerm_user_assigned_identity.k3s_external_secrets.client_id
}

output "k3s_key_vault_uri" {
  value = azurerm_key_vault.k3s.vault_uri
}

# Identifier, not a secret: the client ID the sign-in gateway on k3s uses, and the audience the
# applications check in each token.
output "sign_in_client_id" {
  value = azuread_application.sign_in.client_id
}
