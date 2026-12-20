variable "alert_email" {
  description = "Address that receives the budget and cost anomaly alerts. Kept out of the repository; set in terraform.tfvars."
  type        = string
}
