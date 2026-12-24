# Sign-in for the lab's applications (docs/decisions/0022). An account is not access: only the people
# assigned a role below can get a token, and each role is given here, one person at a time.

data "azuread_client_config" "current" {}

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

  app_role {
    id                   = "bd072fa6-504c-4151-adf5-56f4faae2129"
    value                = "administrator"
    display_name         = "Administrator"
    description          = "Everything an analyst can do, plus the incident copilot and the internal tools."
    allowed_member_types = ["User"]
  }

  app_role {
    id                   = "8c578b77-fb41-4a54-887f-24c5e416337f"
    value                = "analyst"
    display_name         = "Analyst"
    description          = "Reads the lab's pages and decides cases on the desk."
    allowed_member_types = ["User"]
  }
}

resource "azuread_service_principal" "sign_in" {
  client_id = azuread_application.sign_in.client_id
  owners    = [data.azuread_client_config.current.object_id]

  # Entra ID refuses anyone without a role, before the lab sees the request.
  app_role_assignment_required = true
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
  app_role_id         = azuread_service_principal.sign_in.app_role_ids["administrator"]
  principal_object_id = data.azuread_client_config.current.object_id
  resource_object_id  = azuread_service_principal.sign_in.object_id
}

resource "azuread_app_role_assignment" "analyst" {
  for_each = var.analyst_object_ids

  app_role_id         = azuread_service_principal.sign_in.app_role_ids["analyst"]
  principal_object_id = each.value
  resource_object_id  = azuread_service_principal.sign_in.object_id
}
