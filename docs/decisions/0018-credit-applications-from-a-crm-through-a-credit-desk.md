# ADR-0018: Decide credit applications held in a CRM through a Credit desk app, with letters sent by Azure Communication Services

**Status:** Proposed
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

## Decision

1. **HubSpot is the CRM, through a free developer test account.**
   - Each applicant is a contact, and each application is a deal in a pipeline named `Credit
     applications`. The pipeline has four stages: `New`, `Scored`, `Decided` and `Letter sent`.
   - Custom deal properties hold the case's `applicant_id`, and once the analyst approves, the
     model's decision, the model version, the explanation and the reviewer.
   - The lab reaches HubSpot through a private app, whose token is scoped to read and write
     contacts and deals and nothing else.
2. **A seed script creates about 20 applications** from the credit `examples.json` cases.
   - The contacts get invented names, and their email addresses go to a mailbox the owner
     controls.
   - Each deal stores the `applicant_id` of its case, so the case's real request is fetched by
     id and is never copied into the CRM.
3. **The Credit desk is a Next.js app in TypeScript on k3s**, reachable on the LAN and the
   tailnet only, like Nexus. For each application in `New`, the analyst:
   - opens the application, and the server side fetches its case from `examples.json`;
   - asks for a score, and the server calls `/predict/credit` and `/explain/credit`;
   - reads the explanation, edits it if needed, and approves or rejects it.

   On approval, the server records the review in the BankML API, writes the decision to the
   deal, moves the deal to `Decided`, and sends the letter. The browser calls only the Credit
   desk's own server, never HubSpot, BankML or Azure.
4. **The letter is sent through Azure Communication Services Email, from an Azure managed
   domain.**
   - The Credit desk sends it with workload identity
     ([ADR-0015](0015-k3s-workloads-reach-azure-with-workload-identity.md)), so no key or
     connection string exists for it.
   - After a successful send, the deal moves to `Letter sent`.
   - The Communication Services resource, its email domain and the identity are created in
     Terraform.
5. **Requests carry `X-Traffic-Source: test`.** The cases are held-out test cases, not new
   applicants, so drift must not count them. Like every request, they stay in the prediction
   log, which is the audit trail.
6. **n8n has one small, separate job: telling analysts that applications are waiting.**
   - A scheduled workflow reads the deals in `New` through its own read-only HubSpot private app,
     and posts the count and the oldest application to the lab's Discord channel.
   - n8n runs on k3s. Its credentials are kept in n8n's encrypted credential store, and the
     workflow definition is exported to the repository without them.
   - n8n holds no write access to the CRM and has no role in the decision or the letter.
7. **Credentials, all narrow, none in the browser:**
   - a new BankML client key, `crm`, in Key Vault `bankml-kv` with the others
     ([mlops ADR-0017](../../mlops/docs/decisions/0017-per-client-api-keys.md)), and in a k3s
     Secret for the Credit desk;
   - the HubSpot private app token, in a k3s Secret;
   - a read-only SAS URL for the credit `examples.json` blob, in a k3s Secret;
   - a user-assigned identity `credit-desk`, federated with the Credit desk's service account,
     whose only role lets it send email through the one Communication Services resource;
   - for n8n, the read-only HubSpot token and a Discord webhook.

## Alternatives considered

**Salesforce Developer Edition as the CRM.**
- It is free and is the CRM most often asked for.
- It lost on setup time: authenticating a server-side client through a connected app takes
  longer to set up and to explain in a three-week window. HubSpot's REST API and private-app
  token are enough to show the integration pattern, and that pattern carries over to other CRMs.

**Microsoft Dynamics 365 as the CRM.**
- It would sit next to the lab's Azure footprint and Entra ID.
- It lost because its trial lasts 30 days and would expire shortly after the demo, and because
  provisioning it involves a Power Platform environment that is out of scope.

**Put the analyst's screen in Nexus.**
- It reuses an app that already holds a BankML key and the `examples.json` access.
- It lost because Nexus is the lab's operations view, and a credit analyst's tool is a business
  application with its own users and its own credentials. Keeping them apart also limits what
  each one can reach.

**Build the decision flow in n8n.**
- n8n has a HubSpot node and an HTTP node, and could chain predict, explain and update.
- It lost because the analyst's review needs a screen, with the explanation and an approve or
  edit step, which n8n forms do poorly. It would also put the BankML key and the CRM write access
  in a tool whose workflows are edited in a UI, outside code review.

**Send the letter from n8n, or by Gmail with an app password.**
- Both are quick to set up.
- They lost because each needs a stored long-lived credential: an app password, or an ACS key or
  Entra client secret for n8n. The Credit desk on k3s can already reach Azure with workload
  identity and no secret.

**Have HubSpot send the letter.**
- It lost because HubSpot's transactional email needs a paid add-on.

**Log the requests as `live` traffic.**
- It lost for the same reason as in mlops ADR-0025: the cases are test-split applicants seen
  again, and drift would read them as the population the model serves.

## Consequences

- **The lab shows a CRM integration end to end:** CRM to model, to a person's review, back to
  the CRM, and out by email.
- **The CRM holds the decision, the explanation, the model version and the reviewer for each
  application,** next to the BankML prediction log and the review record.
- **Costs stay negligible:**
  - Email costs 0.00025 USD per message plus 0.00012 USD per MB, so a few dozen demo letters
    cost under one cent.
  - HubSpot's developer test account is free.
  - The k3s workloads run on the homelab.
- **The Azure managed domain limits what can be sent:** 5 emails a minute and 10 an hour, from a
  `donotreply@<guid>.azurecomm.net` address, and the limits cannot be raised. That is enough for
  a demo and too little for real use. Real use needs a custom domain, which this lab does not
  set up. Letters from a managed domain may land in spam.
- **Communication Services Email on Azure for Students is not yet confirmed.** The subscription
  has already blocked other services (mlops ADR-0010, ADR-0012). The first step of the plan
  creates the resource and sends one email. If that fails, this ADR is superseded before
  anything else is built on it.
- **Three new credentials have to be kept and rotated:** the `crm` client key and two HubSpot
  tokens. They are added to the
  [credentials inventory](../runbooks/credentials-and-k8s-01-rebuild.md#inventory).
- **HubSpot becomes a supplier holding personal data,** even though the data is invented. The
  [NIS2 mapping](../security/nis2-control-mapping.md) lists it under supply chain security.
- **The Credit desk depends on the BankML API and HubSpot being reachable.** It shows an error and
  writes nothing to the CRM when either call fails. A deal moves to `Decided` only after the
  review is recorded in the BankML API.
