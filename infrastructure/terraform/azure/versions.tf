terraform {
  required_version = ">= 1.9"

  # Same state account as infrastructure/homelab (docs/decisions/0005), its own key. That account
  # is the bootstrap and stays outside this configuration: it does not manage itself.
  backend "azurerm" {
    resource_group_name  = "homelab-tfstate-rg"
    storage_account_name = "homelabtfstateboom"
    container_name       = "tfstate"
    key                  = "azure.tfstate"
  }

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.81"
    }
    azuread = {
      source  = "hashicorp/azuread"
      version = "~> 3.10"
    }
  }
}

provider "azurerm" {
  subscription_id = "8dface17-2a68-4de3-ade5-2a445569d284"

  # The provider would otherwise register a set of resource providers on its first run.
  # Registrations here are deliberate: Microsoft.AlertsManagement stays unregistered.
  resource_provider_registrations = "none"

  features {}
}

# Entra ID objects, with the same `az login`. Only sign-in.tf uses it.
provider "azuread" {
  tenant_id = data.azurerm_client_config.current.tenant_id
}

# For storage accounts with shared key access disabled. By default the provider polls and reads
# an account's data plane, with a key; with Entra ID instead it needs a data role on the whole
# account, which the owner's Owner role does not include, and it retries the 403 until it times
# out. This alias manages such an account through Azure Resource Manager only. An alias, so
# bankmldvcstore keeps the default behaviour.
provider "azurerm" {
  alias           = "storage_arm_only"
  subscription_id = "8dface17-2a68-4de3-ade5-2a445569d284"

  resource_provider_registrations = "none"

  features {
    storage {
      data_plane_available = false
    }
  }
}

data "azurerm_client_config" "current" {}
