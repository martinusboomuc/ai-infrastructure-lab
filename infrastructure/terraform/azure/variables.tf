variable "alert_email" {
  description = "Address that receives the budget and cost anomaly alerts. Kept out of the repository; set in terraform.tfvars."
  type        = string
}

variable "analyst_object_ids" {
  description = "Object IDs of the people who may decide cases (docs/decisions/0022). Empty means nobody but the owner. Kept out of the repository; set in terraform.tfvars."
  type        = set(string)
  default     = []
}
