# Email for the Credit desk's decision letters (docs/decisions/0018). Communication Services is a
# global service; data_location keeps its data at rest in Europe. The Azure managed domain sends
# from donotreply@<guid>.azurecomm.net, at most 5 emails a minute and 10 an hour, and needs no
# DNS of the lab's own.
#
# The Credit desk on k3s sends with workload identity (docs/decisions/0015), so it holds no key or
# connection string.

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

resource "azurerm_user_assigned_identity" "credit_desk" {
  name                = "credit-desk"
  location            = azurerm_resource_group.credit_desk.location
  resource_group_name = azurerm_resource_group.credit_desk.name
}

resource "azurerm_federated_identity_credential" "credit_desk" {
  name                      = "k3s-credit-desk"
  user_assigned_identity_id = azurerm_user_assigned_identity.credit_desk.id
  issuer                    = local.k3s_oidc_issuer
  audience                  = ["api://AzureADTokenExchange"]
  subject                   = "system:serviceaccount:credit-desk:credit-desk"
}

# The three actions Microsoft documents for sending with Entra ID. The built-in "Communication and
# Email Service Owner" also reads the access keys and manages domains. CommunicationServices/Write
# can still change this resource's settings: the service has no narrower action for sending.
resource "azurerm_role_definition" "email_sender" {
  name        = "Communication Services Email Sender"
  description = "Send email through a Communication Services resource with Entra ID."
  # A custom role can be defined on a resource group at the smallest. It is assigned below on the
  # one resource.
  scope             = azurerm_resource_group.credit_desk.id
  assignable_scopes = [azurerm_resource_group.credit_desk.id]

  permissions {
    actions = [
      "Microsoft.Communication/CommunicationServices/Read",
      "Microsoft.Communication/CommunicationServices/Write",
      "Microsoft.Communication/EmailServices/write",
    ]
  }
}

resource "azurerm_role_assignment" "credit_desk_sends_email" {
  scope              = azurerm_communication_service.credit_desk.id
  role_definition_id = azurerm_role_definition.email_sender.role_definition_resource_id
  principal_id       = azurerm_user_assigned_identity.credit_desk.principal_id
}
