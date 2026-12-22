"""Create the demo's credit applications in Odoo (ADR-0018).

Picks 20 of the 50 credit examples of the Nexus test bench (mlops ADR-0025), evenly spaced, and
creates a contact and an opportunity in `New` for each. The names are invented. An opportunity
stores only the case's `applicant_id`: neither the request nor its known outcome is copied into
the CRM.

It can run again: an applicant that already has an opportunity is skipped, in any stage and also
when it is archived.

Standard library only. Reads from the environment, and prints none of it:
  ODOO_API_KEY   the `credit-desk` user's key
  EXAMPLES_URL   the read-only SAS URL of the credit examples.json
  SEED_EMAIL     the mailbox that receives every letter; contact n gets name+credit-n@domain
  ODOO_URL       optional, http://k8s-01:30084 by default
"""

import json
import os
import sys
import urllib.error
import urllib.request

COUNT = 20
TEAM = "Credit applications"
STAGE = "New"
NAMES = [
    "Anna de Vries", "Bram Jansen", "Carla Mendes", "Daan Visser", "Elena Rossi",
    "Finn Bakker", "Greta Lindholm", "Hugo Almeida", "Iris van Dijk", "Jonas Weber",
    "Katja Novak", "Lars Mulder", "Marta Kowalska", "Niels Smit", "Olivia Laurent",
    "Pedro Tavares", "Quinten Bos", "Rosa Garcia", "Sven Eriksen", "Tess Hendriks",
]  # fmt: skip


def setting(name, default=""):
    value = os.environ.get(name, default).strip()
    if not value:
        sys.exit(f"{name} is not set")
    return value


def odoo(url, key, method, **params):
    request = urllib.request.Request(
        f"{url}/json/2/{method}",
        data=json.dumps(params).encode(),
        headers={"Authorization": f"bearer {key}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        try:
            message = json.load(error).get("message", "")
        except ValueError:
            message = ""
        sys.exit(f"Odoo refused {method}: HTTP {error.code} {message}")
    except urllib.error.URLError as error:
        sys.exit(f"Odoo did not answer at {url}: {error.reason}")


def load_applicant_ids(url):
    # The URL is a credential, so an error must not print it.
    try:
        with urllib.request.urlopen(url, timeout=30) as response:
            examples = json.load(response)["examples"]
    except urllib.error.HTTPError as error:
        sys.exit(f"Could not read the examples: HTTP {error.code}")
    except (urllib.error.URLError, ValueError, KeyError) as error:
        sys.exit(f"Could not read the examples: {type(error).__name__}")
    if len(examples) < COUNT:
        sys.exit(f"Expected at least {COUNT} examples, found {len(examples)}")
    step = (len(examples) - 1) / (COUNT - 1)
    return [str(examples[round(i * step)]["id"]) for i in range(COUNT)]


def main():
    url = setting("ODOO_URL", "http://k8s-01:30084").rstrip("/")
    key = setting("ODOO_API_KEY")
    mailbox, at, domain = setting("SEED_EMAIL").partition("@")
    if not (mailbox and at and domain):
        sys.exit("SEED_EMAIL is not an email address")
    applicants = load_applicant_ids(setting("EXAMPLES_URL"))

    teams = odoo(url, key, "crm.team/search_read", domain=[["name", "=", TEAM]], fields=["id"])
    if len(teams) != 1:
        sys.exit(f"Expected one sales team named {TEAM!r}, found {len(teams)}")
    team = teams[0]["id"]
    stages = odoo(
        url, key, "crm.stage/search_read",
        domain=[["name", "=", STAGE], ["team_ids", "in", [team]]], fields=["id"],
    )  # fmt: skip
    if len(stages) != 1:
        sys.exit(f"Expected one stage {STAGE!r} in {TEAM!r}, found {len(stages)}")

    archived_too = {"active_test": False}
    leads = odoo(
        url, key, "crm.lead/search_read", context=archived_too,
        domain=[["credit_applicant_id", "in", applicants]], fields=["credit_applicant_id"],
    )  # fmt: skip
    existing = {lead["credit_applicant_id"] for lead in leads}

    created = 0
    for number, (applicant, name) in enumerate(zip(applicants, NAMES, strict=True), start=1):
        if applicant in existing:
            continue
        # Found by reference, so a run that stopped halfway does not leave a second contact.
        reference = f"credit-{applicant}"
        contacts = odoo(
            url, key, "res.partner/search_read", context=archived_too,
            domain=[["ref", "=", reference]], fields=["id"],
        )  # fmt: skip
        if contacts:
            contact = contacts[0]["id"]
        else:
            email = f"{mailbox}+credit-{number}@{domain}"
            values = {"name": name, "email": email, "ref": reference}
            [contact] = odoo(url, key, "res.partner/create", vals_list=[values])
        values = {
            "name": f"Credit application {applicant}",
            "type": "opportunity",
            "partner_id": contact,
            "team_id": team,
            "stage_id": stages[0]["id"],
            "user_id": False,
            "credit_applicant_id": applicant,
        }
        odoo(url, key, "crm.lead/create", vals_list=[values])
        created += 1
    print(f"Created {created} applications, {len(applicants) - created} already existed")


if __name__ == "__main__":
    main()
