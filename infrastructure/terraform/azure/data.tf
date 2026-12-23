# BankML data: the DVC remote, MLflow artifacts and backups, predictions and the replay set.

resource "azurerm_resource_group" "bankml_data" {
  name     = "bankml-data-rg"
  location = "spaincentral"
}

resource "azurerm_storage_account" "bankml" {
  name                            = "bankmldvcstore"
  location                        = azurerm_resource_group.bankml_data.location
  resource_group_name             = azurerm_resource_group.bankml_data.name
  account_kind                    = "StorageV2"
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  access_tier                     = "Cool"
  allow_nested_items_to_be_public = false

  # Was TLS1_0 at import. Every client (DVC, MLflow, the backup job, the serving API) is a
  # current Python or Azure SDK and negotiates TLS 1.2 or later.
  min_tls_version = "TLS1_2"

  # Holds the DVC remote and the MLflow artifacts: data that exists nowhere else.
  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_storage_container" "bankml" {
  for_each = toset(["backups", "copilot", "dvc-remote", "explanations", "mlflow-artifacts", "predictions", "replay", "serving-models"])

  name                  = each.key
  storage_account_id    = azurerm_storage_account.bankml.id
  container_access_type = "private"
}

# MLflow registry backups expire after 30 days (docs/decisions/0004).
resource "azurerm_storage_management_policy" "bankml" {
  storage_account_id = azurerm_storage_account.bankml.id

  rule {
    name    = "expire-mlflow-backups"
    enabled = true

    filters {
      blob_types   = ["blockBlob"]
      prefix_match = ["backups/mlflow/"]
    }

    actions {
      base_blob {
        delete_after_days_since_creation_greater_than = 30
      }
    }
  }
}
