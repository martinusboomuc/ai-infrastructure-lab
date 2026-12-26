# Sign-in for the lab's applications (docs/decisions/0022). An account is not access: only the people
# assigned a role below can get a token, and each role is given here, one person at a time.

data "azuread_client_config" "current" {}

# Chosen here rather than read back from Entra ID, which only knows a new role after the apply that
# creates it. The plan can then give a role to someone in the same change that adds the role.
locals {
  sign_in_role_ids = {
    administrator = "bd072fa6-504c-4151-adf5-56f4faae2129"
    analyst       = "8c578b77-fb41-4a54-887f-24c5e416337f"
    fraud-analyst = "fe1356f8-9881-464b-9938-538004deed89"
  }
}

resource "azuread_application" "sign_in" {
  display_name = "Homelab sign-in"
  owners       = [data.azuread_client_config.current.object_id]

  # Accounts of this directory only. Not other organisations, not personal Microsoft accounts.
  sign_in_audience        = "AzureADMyOrg"
  prevent_duplicate_names = true

  web {
    # Reached through the VPN only. Entra ID sends the browser there; it never connects to it.
    redirect_uris = ["https://k8s-01.tailfb8c1f.ts.net/oauth2/callback"]
  }

  # For programs the owner runs without a browser, such as the MCP server. The token names the same
  # person and role as a sign-in does.
  api {
    requested_access_token_version = 2

    oauth2_permission_scope {
      id                         = "4a1c9b52-6d0e-4f7b-9c38-2e5d7a81f064"
      value                      = "nexus"
      type                       = "Admin"
      admin_consent_display_name = "Use Nexus as the signed-in person"
      admin_consent_description  = "Call the Nexus API with the role this person has in the lab."
    }
  }

  app_role {
    id                   = local.sign_in_role_ids["administrator"]
    value                = "administrator"
    display_name         = "Administrator"
    description          = "Everything both analysts can do, plus the incident copilot and the internal tools."
    allowed_member_types = ["User"]
  }

  app_role {
    id                   = local.sign_in_role_ids["analyst"]
    value                = "analyst"
    display_name         = "Analyst"
    description          = "Reads the lab's pages and decides loan applications on the desk."
    allowed_member_types = ["User"]
  }

  # Separate from the credit analyst on purpose (docs/decisions/0026).
  app_role {
    id                   = local.sign_in_role_ids["fraud-analyst"]
    value                = "fraud-analyst"
    display_name         = "Fraud analyst"
    description          = "Reads the lab's pages and decides stopped card payments on the desk."
    allowed_member_types = ["User"]
  }
}

resource "azuread_service_principal" "sign_in" {
  client_id = azuread_application.sign_in.client_id
  owners    = [data.azuread_client_config.current.object_id]

  # Entra ID refuses anyone without a role, before the lab sees the request.
  app_role_assignment_required = true
}

# Consent for the whole directory, because people may not consent for themselves to an application
# that requires a role. It covers only who the person is and keeping their session. It gives nobody
# access: without a role, Entra ID still refuses them.
data "azuread_service_principal" "graph" {
  client_id = "00000003-0000-0000-c000-000000000000" # Microsoft Graph, the same in every directory
}

resource "azuread_service_principal_delegated_permission_grant" "sign_in" {
  service_principal_object_id          = azuread_service_principal.sign_in.object_id
  resource_service_principal_object_id = data.azuread_service_principal.graph.object_id
  claim_values                         = ["openid", "profile", "offline_access"]
}

# `az login` may ask for that token without a consent page. The Azure CLI's own public identifier.
resource "azuread_application_pre_authorized" "azure_cli" {
  application_id       = azuread_application.sign_in.id
  authorized_client_id = "04b07795-8ddb-461a-bbee-02f9e1bf7b46"
  permission_ids       = ["4a1c9b52-6d0e-4f7b-9c38-2e5d7a81f064"]
}

# The gateway on k3s proves who it is with its service account token (docs/decisions/0015), so the
# application has no client secret.
resource "azuread_application_federated_identity_credential" "sign_in" {
  application_id = azuread_application.sign_in.id
  display_name   = "k3s-sign-in"
  issuer         = local.k3s_oidc_issuer
  audiences      = ["api://AzureADTokenExchange"]
  subject        = "system:serviceaccount:sign-in:sign-in"
}

resource "azuread_app_role_assignment" "owner_is_administrator" {
  app_role_id         = local.sign_in_role_ids["administrator"]
  principal_object_id = data.azuread_client_config.current.object_id
  resource_object_id  = azuread_service_principal.sign_in.object_id
}

resource "azuread_app_role_assignment" "analyst" {
  for_each = var.analyst_object_ids

  app_role_id         = local.sign_in_role_ids["analyst"]
  principal_object_id = each.value
  resource_object_id  = azuread_service_principal.sign_in.object_id
}

resource "azuread_app_role_assignment" "fraud_analyst" {
  for_each = var.fraud_analyst_object_ids

  app_role_id         = local.sign_in_role_ids["fraud-analyst"]
  principal_object_id = each.value
  resource_object_id  = azuread_service_principal.sign_in.object_id
}
