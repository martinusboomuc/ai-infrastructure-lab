# ADR-0026: One desk for credit and fraud, with fraud cases in a database of its own

**Status:** Accepted
**Date:** 2026-12-26

## Context

The fraud model stops about 1 card payment in 100, and nobody looks at the ones it stops. For loan
applications the whole path exists: the case waits in Odoo, the model estimates, a language model
drafts the reasons, an analyst decides in the Credit desk, and the decision is recorded with their
name ([ADR-0018](0018-credit-applications-from-a-crm-through-a-credit-desk.md)). The [frontends roadmap](../roadmap/frontends.md) asks
for the same with a card payment, up to a decision to release it or to block it.

Four things have to be settled: which application the fraud analyst works in, where the cases are
kept, who sees them, and where they come from.

What is already there:

- **The BankML API covers the steps.** `/predict/fraud`, `/explain/fraud` and
  `/explanations/fraud/{id}/review` work today.
- **The payments are already being checked.** The `replay-fraud` job sends 1,000 held-out payments to
  the API every day at 05:15, for the drift and performance checks
  ([mlops ADR-0016](../../mlops/docs/decisions/0016-replay-held-out-applicants-as-traffic.md)). Its
  answers are counted and thrown away.
- **The prediction log cannot rebuild a case.** It holds the features the model used, not the card's
  earlier payments, which an analyst needs to see.
- **The sign-in has two roles** ([ADR-0022](0022-sign-in-with-entra-id.md)). An `analyst` decides
  credit cases.
- **The Credit desk keeps its drafts in memory.** A restart loses them, and the analyst has to ask
  the model again.

## Decision

1. **One application with two work areas,** `credit` and `fraud`. They share the sign-in, the draft,
   the review and the record of the decision. The application keeps its address, `/desk`, and its
   technical name, `credit-desk`. On screen it is called the Desk.
2. **Fraud cases are in a PostgreSQL database of the desk's own,** on `k8s-01`, in the application's
   namespace. A case is the payment as it was sent to the model, the model's answer, the draft, and
   the decision with its reasons and the person who made it.
   - Only the desk's pod may connect to it. Its password is in Key Vault with the others
     ([ADR-0019](0019-k3s-secrets-from-key-vault-with-external-secrets.md)).
   - Nothing about fraud goes into Odoo.
   - The drafts of credit applications move there too, under the application's number and without the
     applicant's name, so a restart no longer loses them. Odoo stays the place for the application
     and its decision.
3. **A third role, `fraud-analyst`.** It sees and decides card payments and no loan application. An
   `analyst` sees and decides loan applications and no card payment. An `administrator` does both.
   The desk checks the role on every page and in every action. The owner assigns it in Terraform,
   like the other two.
4. **The daily job that exists delivers the cases.** After each payment that the model stops,
   `replay-fraud` hands the request and the model's answer to the desk. The model is not asked again,
   and the number of requests to the API stays the same.
   - The job proves who it is with its Kubernetes service account token, issued for the desk only. The
     desk checks it against the cluster's public signing keys
     ([ADR-0015](0015-k3s-workloads-reach-azure-with-workload-identity.md)). There is no new secret.
   - A payment that is already in the queue, or already decided, is not added again.
   - The job never sends whether the payment really was fraud, so no page can show it.
5. **A decision is recorded in the BankML API first and in the database second,** with the name from
   the sign-in, as credit decisions are. If the first step fails, the case stays where it was.
   Releasing a payment disagrees with the model, so the analyst has to rewrite the reasons to support
   it.
6. **Nexus gets the number of payments waiting** the way it gets the applications
   ([ADR-0025](0025-nexus-reads-the-waiting-cases-from-the-credit-desk.md)). Anyone with a role may
   read the counts.

## Alternatives considered

**Two applications.**
- Each would hold only its own credentials, and one could fail without the other.
- It lost because the sign-in, the draft, the review and the record would exist twice, and so would
  every fix to them. It also costs a second Next.js server on a machine with about 1.4 GB of memory
  left.

**Fraud cases in Odoo, as a second team.**
- There would be no new database, and the pipeline view would come for free.
- It lost because a CRM is for customers, and a stopped payment is a security matter that few people
  should see. Whoever has CRM rights in Odoo would see every case, including n8n's key. The card's
  earlier payments do not fit in its fields either.

**Cases in Blob Storage, or in the desk's memory.**
- Neither needs a new service.
- Memory lost because a case may not disappear in a restart. Blob lost because two people deciding
  the same case at once need a transaction, and because counting and sorting the queue would mean
  reading every file.

**The `analyst` role sees both areas.**
- No change in Entra ID, and one account for the demo.
- It lost because separating duties is the reason for having roles. Fraud and credit are different
  jobs in a bank, and a credit analyst has no reason to read somebody's card payments.

**A new daily job that sends its own payments.**
- It would leave the monitoring job as it is.
- It lost because the existing job already sends 1,000 payments and gets the answers. A second one
  would send more test traffic, and wake the API once more a day, to learn the same thing.

**A button that puts example payments in the queue.**
- It would always work in a demo.
- It lost because a queue that is filled by the person who empties it shows nothing about how the
  work arrives.

## Consequences

- **About ten new cases a day.** They wait until somebody decides them. With nobody working, the queue
  grows, as it would in a bank.
- **Nothing is really released or blocked.** The payments are made by a simulator and no bank is
  connected. The decision is only recorded.
- **The desk now has a database to keep.** It uses up to 256 MB of memory on `k8s-01`, and is in the
  daily backup of that machine ([ADR-0023](0023-daily-vm-backups-on-the-hard-disk.md)). An older copy
  would lose the decisions made after it, which the BankML API still has.
- **The monitoring job now has one step that needs the desk.** If the desk does not answer, the
  payment still counts for drift, the job finishes the rest and then ends as failed, and those
  payments do not enter the queue. No alert watches for failed jobs today, so the queue page says when
  payments last arrived.
- **The payments repeat after 30 days.** The request file has 30,000 of them and starts again at the
  end. Those already seen are not added twice, so new cases need a new file.
- **The replayed payments are from 2020.** The queue shows the date of the payment and the day it was
  stopped.
- **A decision is not fed back to the model.** Training on decisions made here would need a
  design of its own.
- **A second test account is needed,** with the new role, to show that one cannot open the other.
