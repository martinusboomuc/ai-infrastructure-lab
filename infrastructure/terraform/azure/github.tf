# GitHub Actions deploys BankML serving through OIDC: a short-lived token from GitHub is
# exchanged for one from Entra ID, so no client secret exists (docs/decisions/0010).

resource "azurerm_user_assigned_identity" "github_deploy" {
  name                = "bankml-github-deploy"
  location            = azurerm_resource_group.bankml.location
  resource_group_name = azurerm_resource_group.bankml.name
}

# Only workflow runs on main can use the identity. A pull request or another branch gets a
# token with a different subject, which Entra ID rejects. GitHub puts the owner's and the
# repository's immutable IDs in the subject, so a repository recreated under the same name does
# not match either.
resource "azurerm_federated_identity_credential" "github_main" {
  name                      = "github-main"
  user_assigned_identity_id = azurerm_user_assigned_identity.github_deploy.id
  issuer                    = "https://token.actions.githubusercontent.com"
  audience                  = ["api://AzureADTokenExchange"]
  subject                   = "repo:martinusboomuc@185905803/ai-infrastructure-lab@1351051288:ref:refs/heads/main"
}

# Container Apps only: no Key Vault, storage, role assignments or other resource types. Scoped to
# the resource group so the role's read and join permissions also cover the environment.
resource "azurerm_role_assignment" "github_deploys_container_apps" {
  scope                = azurerm_resource_group.bankml.id
  role_definition_name = "Container Apps Contributor"
  principal_id         = azurerm_user_assigned_identity.github_deploy.principal_id
}
