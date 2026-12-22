# ADR-0018: Decide credit applications held in a CRM through a Credit desk app, with letters sent by Azure Communication Services

**Status:** Accepted
**Date:** 2026-12-21

## Context

BankML decides credit applications through its API, but nothing in the lab holds an application
the way a bank does. Today a decision is requested by the replay job, by the Nexus test bench or
by hand. A bank keeps its applicants and their applications in a CRM. A credit analyst works from
the CRM, reviews the model's decision, and the applicant receives a letter.

The API already covers the steps an analyst needs:
- `/predict/credit` returns the decision and its reason codes;
- `/explain/credit` drafts a plain-language explanation, checked in code
  ([mlops ADR-0029](../../mlops/docs/decisions/0029-plain-language-explanations.md));
- `/explanations/credit/{id}/review` records a person's approval or rejection of that draft.

Real cases already exist in the API's request shape: the 50 credit `examples.json` cases of the
test bench, taken from the test split that the model never trained on
([mlops ADR-0025](../../mlops/docs/decisions/0025-nexus-test-bench.md)).

Four things have to be settled:
- **Which CRM.**
- **Where the analyst works.**
- **How the letter is sent.**
- **Which credentials each part holds.**

The constraints of the [AI layer roadmap](../roadmap/ai-layer.md) apply here too: Azure for
Students with a spending limit, a 10 EUR monthly budget, and no secrets in the repository or
outside Key Vault on the Azure side.

The first choice, a HubSpot account, was dropped during feasibility on 2026-12-21: right after
sign-up, HubSpot locked the account until an identity check was passed. The check asked for
biometric verification through a third party, which keeps the data for up to three years, and a
payment card. Neither is reasonable for a demo with invented data.

## Decision

1. **Odoo Community 20 is the CRM, self-hosted on k3s.**
   - It runs from the official `odoo` image, with a PostgreSQL database in the same namespace,
     on `k8s-01`. Argo CD syncs it like the other workloads, and it is reachable on the LAN and
     the tailnet only.
   - Each applicant is a contact (`res.partner`), and each application is an opportunity
     (`crm.lead`) in a sales team named `Credit applications`. The team has four stages: `New`,
     `Scored`, `Decided` and `Letter sent`.
   - Custom fields on the opportunity hold the case's `applicant_id`, and once the analyst
     approves, the model's decision, the model version, the explanation and the reviewer.
   - The lab reaches Odoo through its JSON-2 API, with an API key belonging to a technical user
     `credit-desk`. That user has CRM rights only. Odoo API keys carry their user's rights and an
     expiry date.
2. **A seed script creates about 20 applications** from the credit `examples.json` cases.
   - The contacts get invented names, and their email addresses go to a mailbox the owner
     controls.
   - Each opportunity stores the `applicant_id` of its case, so the case's real request is fetched
     by id and is never copied into the CRM.
3. **The Credit desk is a Next.js app in TypeScript on k3s**, reachable on the LAN and the
   tailnet only, like Nexus. For each application in `New`, the analyst:
   - opens the application, and the server side fetches its case from `examples.json`;
   - asks for a score, and the server calls `/predict/credit` and `/explain/credit`;
   - reads the explanation, edits it if needed, and approves or rejects it.

   On approval, the server records the review in the BankML API, writes the decision to the
   opportunity, moves it to `Decided`, and sends the letter. The browser calls only the Credit
   desk's own server, never Odoo, BankML or Azure.
4. **The letter is sent through Azure Communication Services Email, from an Azure managed
   domain.**
   - The Credit desk sends it with workload identity
     ([ADR-0015](0015-k3s-workloads-reach-azure-with-workload-identity.md)), so no key or
     connection string exists for it.
   - After a successful send, the opportunity moves to `Letter sent`.
   - The Communication Services resource, its email domain and the identity are created in
     Terraform.
   - The identity gets a custom role with the three actions Microsoft documents for sending with
     Entra ID: `Microsoft.Communication/CommunicationServices/Read`,
     `Microsoft.Communication/CommunicationServices/Write` and
     `Microsoft.Communication/EmailServices/write`, on that one resource. The built-in
     `Communication and Email Service Owner` role covers every operation of the service, so it is
     not used.
   - Communication Services is retiring (see Consequences). It is used for the demo only, and a
     production build would send through Exchange Online.
5. **Requests carry `X-Traffic-Source: test`.** The cases are held-out test cases, not new
   applicants, so drift must not count them. Like every request, they stay in the prediction
   log, which is the audit trail.
6. **n8n has one small, separate job: telling analysts that applications are waiting.**
   - A scheduled workflow reads the opportunities in `New` through the JSON-2 API, as a second
     technical user with read access to the CRM only. It posts the count and the oldest
     application to the lab's Discord channel.
   - n8n runs on k3s. Its credentials are kept in n8n's encrypted credential store, and the
     workflow definition is exported to the repository without them.
   - n8n cannot write to the CRM and has no role in the decision or the letter.
7. **Credentials, all narrow, none in the browser:**
   - a new BankML client key, `crm`, in Key Vault `bankml-kv` with the others
     ([mlops ADR-0017](../../mlops/docs/decisions/0017-per-client-api-keys.md)), and in a k3s
     Secret for the Credit desk;
   - the `credit-desk` user's Odoo API key, in a k3s Secret;
   - a read-only SAS URL for the credit `examples.json` blob, in a k3s Secret;
   - a user-assigned identity `credit-desk`, federated with the Credit desk's service account,
     with only the custom role above;
   - for Odoo itself, its database password and admin password, in k3s Secrets;
   - for n8n, the read-only Odoo user's API key and a Discord webhook.

## Alternatives considered

**HubSpot, through a free account.**
- It is a common SaaS CRM, with a REST API and scoped service keys.
- It lost because the account was locked after sign-up until a biometric identity check and a
  payment card were provided. A self-hosted CRM needs neither.

**Salesforce Developer Edition.**
- It is free, usually needs only an email address, and is the CRM most often asked for.
- It lost because it is SaaS with the same risk of extra verification, it covers the CRM but not
  the ERP side, and authenticating a server-side client through a connected app takes longer to
  set up in a three-week window.

**Microsoft Dynamics 365.**
- It would sit next to the lab's Azure footprint and Entra ID.
- It lost because its trial lasts 30 days and would expire shortly after the demo, and because
  provisioning it involves a Power Platform environment that is out of scope.

**Odoo Online, the SaaS edition.**
- It removes the database and the pod from the homelab.
- It lost because Odoo Online allows external API access only on its Custom plan, which is paid.

**Odoo 19 instead of 20.**
- Odoo 19 has both the JSON-2 API and the older XML-RPC and JSON-RPC APIs, which more existing
  connectors use.
- It lost because the older APIs are deprecated, with removal planned for Odoo 20. An
  integration built today should use JSON-2. The Odoo 20 image has been published since
  2026-10-02, which meets the lab's rule that versions are at least two weeks old.

**Put the analyst's screen in Nexus.**
- It reuses an app that already holds a BankML key and the `examples.json` access.
- It lost because Nexus is the lab's operations view, and a credit analyst's tool is a business
  application with its own users and its own credentials. Keeping them apart also limits what
  each one can reach.

**Build the decision flow in n8n.**
- n8n has an Odoo node and an HTTP node, and could chain predict, explain and update.
- It lost because the analyst's review needs a screen, with the explanation and an approve or
  edit step, which n8n forms do poorly. It would also put the BankML key and the CRM write access
  in a tool whose workflows are edited in a UI, outside code review.

**Send the letter from n8n, from Odoo's own mail server, or by Gmail with an app password.**
- All three are quick to set up.
- They lost because each needs a stored long-lived credential: an app password, an SMTP
  password, or an ACS key or Entra client secret. The Credit desk on k3s can already reach Azure
  with workload identity and no secret.

**Send through Exchange Online with Microsoft Graph.**
- It is what Microsoft names as the replacement for Communication Services Email, and Graph
  accepts workload identity, so it would also need no stored secret.
- It lost because it needs a Microsoft 365 tenant and licence that the lab does not have.

**Send through a third-party email API, such as Resend, from `homelab-boom.com`.**
- The service is not retiring, and the letters would come from the lab's own domain.
- It lost because it adds another account, DNS records and a long-lived API key, while the
  Communication Services resources were already created and had sent a test email.

**Catch the letters in Mailpit on k3s, without sending them.**
- It needs no account and no credential.
- It lost because the demo should show a letter arriving in a real mailbox.

**Log the requests as `live` traffic.**
- It lost for the same reason as in mlops ADR-0025: the cases are test-split applicants seen
  again, and drift would read them as the population the model serves.

## Consequences

- **The lab shows a CRM integration end to end:** CRM to model, to a person's review, back to
  the CRM, and out by email. Odoo also has sales, invoicing and inventory modules, so the same
  instance can show an ERP integration later.
- **The CRM holds the decision, the explanation, the model version and the reviewer for each
  application,** next to the BankML prediction log and the review record.
- **Costs stay negligible:**
  - Email costs 0.00025 USD per message plus 0.00012 USD per MB, so a few dozen demo letters
    cost under one cent.
  - Odoo Community is free (LGPL-3.0) and runs on the homelab.
- **`k8s-01` has to carry Odoo and its database.** The VM has 2 vCPUs and about 1.7 GB of memory
  available, and Odoo with PostgreSQL needs roughly 0.6 to 1 GB at this scale. Both get memory
  limits. If the node runs short, n8n is the first workload to move to `docker-01`.
- **The CRM is down when the homelab is down,** unlike a SaaS CRM. For the demo that is the same
  dependency the rest of the homelab already has.
- **The Odoo database is not backed up.** It holds only invented data, and the seed script
  recreates it. A real deployment would back it up the way the MLflow registry is backed up
  ([ADR-0004](0004-mlflow-registry-backups.md)).
- **The Azure managed domain limits what can be sent:** 5 emails a minute and 10 an hour, from a
  `donotreply@<guid>.azurecomm.net` address, and the limits cannot be raised. That is enough for
  a demo and too little for real use. Real use needs a custom domain, which this lab does not
  set up. Letters from a managed domain may land in spam.
- **Communication Services Email works on Azure for Students.** On 2026-12-22, the resources
  were created by Terraform and the managed domain passed SPF, DKIM and DMARC verification. A
  test email sent from the portal arrived, in the spam folder.
- **Communication Services is retiring.** Microsoft announced on 2026-09-23 that the service
  ends on 2028-09-30, Email included. Until then it receives security and critical fixes only.
  Microsoft recommends against onboarding new solutions, and says the creation of new resources
  may be limited at any time. That is acceptable for a demo on 2027-01-11 and not for anything
  meant to last. A production build would send through Exchange Online with Microsoft Graph,
  which also accepts workload identity.
- **The Communication Service's access keys are in the Terraform state,** marked sensitive, the
  same as the storage account keys. The state is in its private storage account
  ([ADR-0005](0005-terraform-state-in-azure.md)). The Credit desk does not use the keys.
- **New credentials have to be kept and rotated:**
  - the `crm` client key;
  - two Odoo API keys;
  - Odoo's database and admin passwords.

  They are added to the
  [credentials inventory](../runbooks/credentials-and-k8s-01-rebuild.md#inventory). Odoo API
  keys expire on the date set when they are created, which forces a rotation. The Odoo 20 form
  gives a user without administrator rights one month at most.
- **Communication Services is a new supplier.** The
  [NIS2 mapping](../security/nis2-control-mapping.md) lists it under supply chain security. The
  CRM data stays on the homelab.
- **The Credit desk depends on the BankML API and Odoo being reachable.** It shows an error and
  writes nothing to the CRM when either call fails. An opportunity moves to `Decided` only after
  the review is recorded in the BankML API.
