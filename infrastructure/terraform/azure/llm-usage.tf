# The azure-metrics-exporter on k3s reads the Foundry account's token, latency and request metrics
# from Azure Monitor for Prometheus (docs/decisions/0017). It federates with the same k3s issuer
# as the copilot (docs/decisions/0015), as an identity of its own that can read metrics and
# nothing else.

resource "azurerm_user_assigned_identity" "azure_metrics_exporter" {
  name                = "azure-metrics-exporter"
  location            = azurerm_resource_group.ai_layer.location
  resource_group_name = azurerm_resource_group.ai_layer.name
}

resource "azurerm_federated_identity_credential" "azure_metrics_exporter" {
  name                      = "k3s-azure-metrics-exporter"
  user_assigned_identity_id = azurerm_user_assigned_identity.azure_metrics_exporter.id
  issuer                    = local.k3s_oidc_issuer
  audience                  = ["api://AzureADTokenExchange"]
  subject                   = "system:serviceaccount:azure-metrics:azure-metrics-exporter"
}

# Metrics of the one account the AI layer's models run in. No data plane access: it cannot call
# a model or read a prompt.
resource "azurerm_role_assignment" "azure_metrics_exporter" {
  scope                = azurerm_cognitive_account.foundry.id
  role_definition_name = "Monitoring Reader"
  principal_id         = azurerm_user_assigned_identity.azure_metrics_exporter.principal_id
}
