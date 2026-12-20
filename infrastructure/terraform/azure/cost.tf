# Cost alerts for the whole subscription. The budget's name predates the AI layer; it covers
# every resource group.

locals {
  budget_alerts = {
    forecasted_50  = { type = "Forecasted", threshold = 50 }
    forecasted_80  = { type = "Forecasted", threshold = 80 }
    forecasted_100 = { type = "Forecasted", threshold = 100 }
    actual_80      = { type = "Actual", threshold = 80 }
    actual_100     = { type = "Actual", threshold = 100 }
  }
}

resource "azurerm_consumption_budget_subscription" "monthly" {
  name            = "bankml-budget"
  subscription_id = "/subscriptions/${data.azurerm_client_config.current.subscription_id}"
  amount          = 10
  time_grain      = "Monthly"

  time_period {
    start_date = "2026-09-01T00:00:00Z"
    end_date   = "2028-08-31T00:00:00Z"
  }

  dynamic "notification" {
    for_each = local.budget_alerts
    content {
      threshold_type = notification.value.type
      threshold      = notification.value.threshold
      operator       = "GreaterThan"
      contact_emails = [var.alert_email]
    }
  }
}

# Daily anomaly detection by resource group, on the built-in view ms:DailyAnomalyByResourceGroup.
resource "azurerm_cost_anomaly_alert" "subscription" {
  name            = "subscription-cost-anomaly"
  display_name    = "subscription-cost-anomaly"
  subscription_id = "/subscriptions/${data.azurerm_client_config.current.subscription_id}"
  email_subject   = "Cost anomaly detected in Azure for Students"
  email_addresses = [var.alert_email]
}
