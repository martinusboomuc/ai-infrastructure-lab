variable "alert_email" {
  description = "Address that receives the budget and cost anomaly alerts. Kept out of the repository; set in terraform.tfvars."
  type        = string
}

variable "analyst_object_ids" {
  description = "Object IDs of the people who may decide loan applications (docs/decisions/0022). Empty means nobody but the owner. Kept out of the repository; set in terraform.tfvars."
  type        = set(string)
  default     = []
}

variable "fraud_analyst_object_ids" {
  description = "Object IDs of the people who may decide stopped card payments (docs/decisions/0026). Empty means nobody but the owner. Kept out of the repository; set in terraform.tfvars."
  type        = set(string)
  default     = []

  validation {
    condition     = length(setintersection(var.fraud_analyst_object_ids, var.analyst_object_ids)) == 0
    error_message = "One person may not decide both loan applications and card payments."
  }
}
