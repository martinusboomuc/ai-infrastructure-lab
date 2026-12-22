from odoo import fields, models


class CrmLead(models.Model):
    _inherit = "crm.lead"

    credit_applicant_id = fields.Char(
        "Applicant ID",
        index=True,
        copy=False,
        help="The applicant_id of the case in BankML's credit examples. The case itself is not copied here.",
    )
    credit_request_id = fields.Char(
        "Prediction request ID",
        copy=False,
        help="The request in BankML's prediction log that this decision came from.",
    )
    credit_decision = fields.Selection(
        [("pass", "Pass"), ("flag", "Flag")],
        "Model decision",
        copy=False,
        tracking=True,
        help="A flag refers the case to a person. It is not a refusal.",
    )
    credit_outcome = fields.Selection(
        [("granted", "Granted"), ("declined", "Declined")],
        "Analyst's decision",
        copy=False,
        tracking=True,
    )
    credit_model_version = fields.Char("Model version", copy=False)
    credit_explanation = fields.Text("Explanation", copy=False)
    credit_reviewer = fields.Char("Reviewed by", copy=False, tracking=True)

    # Several empty values are allowed, so other opportunities are not affected.
    _credit_applicant_id_unique = models.Constraint(
        "UNIQUE (credit_applicant_id)",
        "There is already an application for this applicant.",
    )
