# Email for the Credit desk's decision letters (docs/decisions/0018). Communication Services is a
# global service; data_location keeps its data at rest in Europe. The Azure managed domain sends
# from donotreply@<guid>.azurecomm.net, at most 5 emails a minute and 10 an hour, and needs no
# DNS of the lab's own.
#
# The identity the Credit desk sends with, and its role, are added in Task 4 of
# docs/roadmap/crm-integration.md, once Task 1 has shown that Email works on this subscription.

resource "azurerm_resource_group" "credit_desk" {
  name     = "credit-desk-rg"
  location = "spaincentral"
}

resource "azurerm_email_communication_service" "credit_desk" {
  name                = "boomlab-credit-desk-email"
  resource_group_name = azurerm_resource_group.credit_desk.name
  data_location       = "Europe"
}

resource "azurerm_email_communication_service_domain" "azure_managed" {
  # An Azure managed domain must have this exact name.
  name              = "AzureManagedDomain"
  email_service_id  = azurerm_email_communication_service.credit_desk.id
  domain_management = "AzureManaged"

  # Engagement tracking rewrites links and adds a tracking pixel. A decision letter needs neither.
  user_engagement_tracking_enabled = false
}

resource "azurerm_communication_service" "credit_desk" {
  name                = "boomlab-credit-desk"
  resource_group_name = azurerm_resource_group.credit_desk.name
  data_location       = "Europe"
}

resource "azurerm_communication_service_email_domain_association" "credit_desk" {
  communication_service_id = azurerm_communication_service.credit_desk.id
  email_service_domain_id  = azurerm_email_communication_service_domain.azure_managed.id
}
