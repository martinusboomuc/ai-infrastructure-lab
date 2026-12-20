terraform {
  required_version = ">= 1.7"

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
  }
}

provider "azurerm" {
  subscription_id = "8dface17-2a68-4de3-ade5-2a445569d284"

  # The provider would otherwise register a set of resource providers on its first run.
  # Registrations here are deliberate: Microsoft.AlertsManagement stays unregistered.
  resource_provider_registrations = "none"

  features {}
}

data "azurerm_client_config" "current" {}
