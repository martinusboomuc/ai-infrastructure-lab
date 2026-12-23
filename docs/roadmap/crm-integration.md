# Roadmap: CRM integration

Credit applications held in Odoo, a CRM and ERP self-hosted on k3s, are decided through a Credit
desk app. The app calls the BankML API for a risk estimate and its explanation, a credit analyst
makes the decision, it is written back to the CRM, and the applicant receives a letter by email
through Azure Communication Services. A small n8n workflow tells analysts when applications are waiting. The
design is [ADR-0018](../decisions/0018-credit-applications-from-a-crm-through-a-credit-desk.md).

Each task has **exit criteria**: a condition that can be checked. A task is done when its
criteria pass, not when work has been done on it. The work has to be finished before Task 8 of
the [AI layer roadmap](ai-layer.md), planned for 2027-01-09, so that the demo on 2027-01-11
includes it.

The constraints of the AI layer roadmap apply here too: Azure for Students with a spending
limit, a 10 EUR monthly budget, and no secrets in the repository.

---

## Task 1: Feasibility

- [x] HubSpot tried and dropped: the account was locked for a biometric identity check and a
      payment card (ADR-0018)
- [x] Odoo Community 20 and PostgreSQL on k3s, synced by Argo CD, with memory limits and
      persistent storage
- [x] A technical user `credit-desk` with CRM rights only, and an API key with an expiry date.
      The key expires on 2027-01-21
- [x] An Azure Communication Services resource and an Email resource with an Azure managed
      domain, created in Terraform, with the data location in Europe
- [x] One email sent from the managed domain to the owner's mailbox. It arrived on 2026-12-22,
      in the spam folder. Communication Services is retiring in 2028, so it is used for the demo
      only (ADR-0018)

**Exit criteria:** an opportunity created and read back through Odoo's JSON-2 API with the
`credit-desk` key, and one email from the managed domain received. If Email is blocked on the subscription,
ADR-0018 is superseded before Task 2 starts.

**Result:** passed on 2026-12-22. With the `credit-desk` key, an opportunity was created and read
back through the JSON-2 API, and reading the system parameters was refused with a 403.

## Task 2: CRM model and seed

- [x] The `Credit applications` sales team with the stages `New`, `Scored`, `Decided` and
      `Letter sent`
- [x] Custom opportunity fields for the `applicant_id`, the decision, the model version, the
      explanation and the reviewer, plus the prediction's request id. The team, the stages and
      the fields come from the `credit_desk` Odoo module
- [x] A seed script that creates about 20 contacts and opportunities from the credit `examples.json`
      cases. It can run again without creating duplicates, and it uses invented names and
      addresses that go to the owner's mailbox

**Exit criteria:** the seeded opportunities appear in `New` in Odoo, each with an `applicant_id` that
matches a case in `examples.json`, and running the seed a second time creates nothing new.

**Result:** passed on 2026-12-22. The seed created 20 applications in `New`, and a second run
created none.

## Task 3: Credit desk

- [x] A Next.js app in TypeScript, in `credit-desk/`. The server side calls Odoo, the BankML
      API and Azure, and the browser calls only the server
- [x] Scoring an application calls `/predict/credit` and `/explain/credit` with
      `X-Traffic-Source: test`
- [x] On review, the analyst grants or declines the credit and can edit the explanation, or rejects
      the draft. The model's `flag` refers a case to a person and is not a refusal, so the
      analyst's decision is its own field, `credit_outcome`, which ADR-0018 did not list. On
      approval:
  - the review is recorded in the BankML API;
  - the opportunity is updated and moved to `Decided`;
  - the letter is sent with workload identity, and the opportunity moves to `Letter sent`
- [x] Failure handling: no decision is written to the CRM before the BankML review is recorded
      (scoring only moves the stage), and a failed send leaves the opportunity in `Decided` with
      the error shown
- [x] Tests for the server-side calls, and CI on pull requests
- [x] An image built in CI, and manifests for k3s synced by Argo CD, with the same container
      hardening as Nexus

On 2026-12-22 the first application went from `New` to `Letter sent` with the real services, from
the app on the owner's Mac. The letter arrived, in Gmail's spam folder. The run also showed that
the check for the model's words let "a pass decision" through, which is fixed. The failure paths
are covered by tests with fake services only.

On 2026-12-23 a second application, declined this time, went the same way through the app on k3s.
Its letter was sent with the app's own identity and reached the inbox. That meets the exit
criteria of this task and of Task 4.

**Exit criteria:** one application goes from `New` to `Letter sent` through the deployed app. The
letter arrives, and the opportunity holds the decision, the model version, the explanation and the
reviewer.

## Task 4: Credentials

- [x] A `crm` client key for the BankML API, in Key Vault `bankml-kv` and in a k3s Secret
- [x] The Odoo API key, and a read-only SAS URL for the credit `examples.json`, in k3s Secrets
- [x] A `credit-desk` identity, federated with the app's service account, with a role scoped to
      sending email through the one Communication Services resource
- [x] Every new credential added to the
      [credentials inventory](../runbooks/credentials-and-k8s-01-rebuild.md#inventory), with its
      rotation steps

**Exit criteria:** the Credit desk runs with these credentials and nothing else, and the
inventory lists each of them.

## Task 5: n8n notification

- [x] n8n on k3s, with persistent storage and its encryption key in a k3s Secret
- [x] A second Odoo technical user with read access to the CRM only, and its API key, for n8n
- [x] A scheduled workflow that posts to Discord the number of applications in `New` and the
      oldest one. It is exported to the repository without credentials

On 2026-12-23 the workflow, run by hand, posted the 18 applications left in `New`. It had been
imported from the repository into a clean n8n. Its schedule was tested in a temporary n8n.

**Exit criteria:** a seeded application waiting in `New` produces a Discord message, and the
exported workflow in the repository can be imported into a clean n8n.

## Task 6: Documentation

- [x] A README for the Credit desk: the flow, the credentials, the cost and what it does not do
- [x] Communication Services added to the supply chain section of the
      [NIS2 mapping](../security/nis2-control-mapping.md)
- [x] ADR-0018 set to Accepted once Task 1 has passed, with any change of course recorded in a
      new ADR

**Exit criteria:** someone new to the repository can run the demo flow from the README.
