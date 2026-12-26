# Desk

Where a person decides what a model only estimated
([ADR-0026](../docs/decisions/0026-one-desk-for-credit-and-fraud.md)). It has two work areas:

- **Credit.** Loan applications held in Odoo. The analyst grants or declines the credit, and the
  applicant gets a letter
  ([ADR-0018](../docs/decisions/0018-credit-applications-from-a-crm-through-a-credit-desk.md)).
- **Fraud.** Card payments that the model stopped. The analyst releases or blocks each one.

![A loan application: the estimate, what moved it, and the letter with the analyst's decision](../docs/images/desk-credit.webp)

![A stopped card payment: the card's last 30 days, the estimate and what moved it](../docs/images/desk-fraud.webp)

Next.js and TypeScript, on k3s at `https://k8s-01.tailfb8c1f.ts.net/desk`, on the tailnet only and
behind the lab's sign-in. The directory, the image and the namespace keep the name `credit-desk`.

## The demo

It needs the homelab on, and a device on the tailnet. Each area takes about three minutes, and up to
three more when the BankML API has to start first.

**A loan application:**

1. n8n posts to Discord how many applications wait in `New`, on weekdays at 09:00. To show it at
   another time, open the workflow at `http://k8s-01:30086` and run it by hand.
2. Open the Desk, sign in with Microsoft, and choose someone in `New`.
3. Choose **Estimate the risk**. The page waits while the API starts, and shows for how long.
4. Read what moved the estimate, then choose **Grant** or **Decline**. The paper on the right is the
   letter. Correct the reasons in it, in the applicant's terms.
5. Choose **Grant and send the letter**. It goes to the owner's mailbox, whichever applicant it is,
   and may land in spam.
6. At `http://k8s-01:30084`, the opportunity is in `Letter sent`, with the model's view, the
   decision, the model version, the reasons and the reviewer.

An application can be used once. When none are left in `New`, delete some in Odoo as `admin` and run
the [seed script](../infrastructure/homelab/k3s/odoo/README.md#demo-applications), which creates the
missing ones again.

**A card payment:**

1. Open **Fraud**. The largest payment is first. The small drawing is the card's last 30 days, with
   the stopped payment in red.
2. Open one. The chart shows what this card usually spends.
3. Choose **Write a draft**, then **Release** or **Block**, and correct the reasons.
4. Choose **Block this payment**. It moves to **Blocked**, with the reasons, the name and the time.

**The roles.** Signed in as a credit analyst, the address of a payment answers that the area is for
fraud analysts, and the other way round.

## The steps of a case

| Loan application | Card payment | What happens |
| --- | --- | --- |
| `New` | | The analyst reads the case and asks for an estimate. |
| `Scored` | Waiting | The model's estimate is there, and a language model drafts the reasons. The analyst corrects them and decides, or rejects the draft and asks for another. |
| `Decided` | Released or Blocked | The decision is recorded in BankML and then in Odoo, or in the desk's database for a payment. If the letter failed, the page says why and offers to send it again. |
| `Letter sent` | | Azure has handed the letter over. |

**The model does not decide.** Its `flag` means "refer to a person", not "refuse". Nothing is
selected in advance, and a decision against the model needs the analyst's own reasons. Releasing a
payment is always against the model, because only stopped payments get here. Reasons that still use
the model's words are refused.

**The order protects the record.** The review is stored in BankML first. If that fails, the case
stays where it was, no letter goes out, and the page shows the error with the analyst's text still
in it.

**Nothing asks the model twice.** The estimate and the draft are kept, so a restart, a rejected
draft or a CRM that did not answer do not repeat a step that worked.

## Where the payments come from

BankML's daily `replay-fraud` job sends 1,000 payments to the model at 05:15 Lisbon time. For each
one the model stops, it posts the request and the model's answer to `/desk/api/payments`. That is
about ten a day.

The job shows a Kubernetes service account token made for the desk only. The desk checks its
signature with the cluster's public keys, and accepts that one job
([`delivery.ts`](src/lib/delivery.ts)). A payment that is already known is not added again. Only the
agreed fields are stored, so an outcome sent by mistake would never reach the page.

The payments are made by a simulator and dated 2020. Nothing is really released or blocked.

## Who may use it

| Role | Credit | Fraud |
| --- | --- | --- |
| `analyst` | Reads and decides | Refused |
| `fraud-analyst` | Refused | Reads and decides |
| `administrator` | Reads and decides | Reads and decides |

The owner gives the roles ([ADR-0022](../docs/decisions/0022-sign-in-with-entra-id.md)). The gateway
in front of the app handles the sign-in and passes on the person's Entra ID token. The app verifies
that token itself on every request, and checks the role again in every page and action
([`auth.ts`](src/lib/auth.ts)). The reviewer in the record is the name in the token. The form has no
field for it, and the server ignores one that is sent.

Only `/desk/api/health` answers without a token, for the k3s probes.

## How it reads data

```
browser → Desk server → Odoo JSON-2 API      the loan applications and their decision
                      → PostgreSQL           the payments, and the estimates and drafts of both areas
                      → Azure Blob Storage   the applicants' cases (examples.json)
                      → BankML API           the estimate, the reasons, the review
                      → Azure email          the letter
```

The browser calls only this server. Modules that hold a credential import `server-only`, which
fails the build if browser code imports them.

- **Odoo:** as the `credit-desk` user, limited to the credit team in every query.
- **PostgreSQL:** the desk's own ([`postgres.yaml`](deploy/k8s/postgres.yaml)), reachable from the
  desk's pod only. The app creates its two tables ([`schema.ts`](src/lib/schema.ts)). What it keeps
  about an application is under the application's number, without the name.
- **Cases:** from the credit examples of the test bench, kept in memory for an hour. The file also
  holds what really happened to each applicant. The server drops it, so the analyst cannot see it.
- **BankML:** with its own client key, `crm`. Requests are marked as test traffic, so drift does
  not count them. The API scales to zero, and a start usually takes one to three minutes. Opening a
  case already wakes it, and the server waits for it for up to five minutes before it sends
  anything. A start has once taken seven: the page then says that the model did not start, and
  asking again works once it is up.
- **Email:** Azure Communication Services, with the server's own identity and no key.
- **Numbers for Nexus:** `/desk/api/numbers` and `/desk/api/numbers/payments` say how many cases are
  in each stage, and since when the oldest waits, to anyone with a role in the lab. They hold no
  name or amount
  ([ADR-0025](../docs/decisions/0025-nexus-reads-the-waiting-cases-from-the-credit-desk.md)).
- **Failures:** when a service does not answer, the page says which one. Messages never hold an
  address, a key or a response body.

## Credentials

| For | What it uses | What that allows |
| --- | --- | --- |
| Odoo | API key of the `credit-desk` user, one month | Read and change the CRM's opportunities and contacts, no settings |
| BankML | Client key `crm` | Call the prediction, explanation and review endpoints, and read the metrics |
| Cases | A read-only SAS URL | Read one file, `examples.json` |
| Desk database | Password of the role `desk` | Read and change one database. It is not the superuser |
| Azure email | No key: workload identity as `credit-desk` | Send through one Communication Services resource, and change its settings |

Where each is stored and how it is replaced is in the
[credentials inventory](../docs/runbooks/credentials-and-k8s-01-rebuild.md#inventory). n8n has its
own Odoo user, which can only read.

## What it costs

Under one euro cent for a few dozen letters: Azure charges 0.00025 USD per email and 0.00012 USD
per MB. Odoo, n8n, the database and the app run on the homelab and have no licence fee. The BankML API runs on
Container Apps only while it is used. Each explanation is one call to a small Azure OpenAI model.

## What it does not do

- **It does not run as two replicas.** What is running on a case is in the server's memory, so that a
  double click cannot send two letters. A restart loses the step that was running, and nothing else.
- **It does not tell anyone when the payments stop arriving.** The queue says when the last ones
  came. No alert watches the job.
- **It does not know if a letter arrived.** Azure confirms that it handed the letter over. The
  managed domain sends at most 5 a minute and 10 an hour, and may land in spam.
- **It does not show the applicant's gender,** although the model receives it.

## Running it locally

With Node 24 (`.nvmrc`), from this directory, on the owner's Mac and with the homelab up. The key
comes from the Keychain and the SAS URL from the Secret that Nexus uses. Neither is printed or
written to a file:

```
npm ci --ignore-scripts
```

```
ODOO_URL=http://k8s-01:30084 \
ODOO_API_KEY="$(security find-generic-password -a credit-desk -s odoo-api-key -w)" \
BANKML_EXAMPLES_URL_CREDIT="$(ssh k8s-01 "sudo k3s kubectl -n nexus get secret bankml-examples -o jsonpath='{.data.BANKML_EXAMPLES_URL_CREDIT}' | base64 -d")" \
SIGN_IN_CLIENT_ID=751a7189-f0e4-4759-bde8-fa5bb70eee51 \
SIGN_IN_TENANT_ID=c9322745-be57-4284-97d2-b52fe9f6ba4e \
SIGN_IN_DEV_TOKEN="$(az account get-access-token --scope 751a7189-f0e4-4759-bde8-fa5bb70eee51/.default --query accessToken -o tsv)" \
npm run dev -- --hostname 127.0.0.1
```

There is no gateway locally, so the token comes from `az login`. It is verified like any other and
lasts about an hour. A production build ignores `SIGN_IN_DEV_TOKEN`.

Then open `http://127.0.0.1:3000/desk`. The pages also need a PostgreSQL, which has to be a local
one: the one on k3s accepts only the desk's pod. Give it in `PGHOST`, `PGUSER`, `PGDATABASE` and
`PGPASSWORD`. Estimates and the letter need the other settings in `.env.example`. Without one of
them, the page names the one that is missing.

## Deploying

Argo CD syncs [`deploy/k8s`](deploy/k8s). A release is two pull requests: the merge of the change
builds the image, and a second one sets its tag in `kustomization.yaml`.

The app's Secrets are created from Key Vault `boomlab-k3s-kv` by the External Secrets Operator
([`external-secrets.yaml`](deploy/k8s/external-secrets.yaml),
[ADR-0019](../docs/decisions/0019-k3s-secrets-from-key-vault-with-external-secrets.md)). The Odoo
key lasts one month. After a new one is in the Keychain, copy it to the vault from the Mac, with
`az login` done. Nothing is printed:

```
security find-generic-password -a credit-desk -s odoo-api-key -w | tr -d '\n' | az keyvault secret set --vault-name boomlab-k3s-kv --name credit-desk-odoo-api-key --file /dev/stdin --encoding utf-8 -o none
```

Then refresh the Secret and restart the app, which reads it only when it starts:

```
ssh k8s-01 'sudo k3s kubectl -n credit-desk annotate externalsecret credit-desk force-sync=$(date +%s) --overwrite && sleep 10 && sudo k3s kubectl -n credit-desk rollout restart deploy/credit-desk'
```

The `crm` key is copied the same way, from the Keychain's `bankml-api-key` to the entry
`credit-desk-bankml-api-key`.

The desk's database password is generated once, before the first deploy, and is never shown.
PostgreSQL sets it when its volume is empty:

```
openssl rand -hex 32 | tr -d '\n' | az keyvault secret set --vault-name boomlab-k3s-kv --name desk-db-password --file /dev/stdin --encoding utf-8 -o none
```

## Checks

`npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. The tests run every query against a
real PostgreSQL that lives inside the test (PGlite), so they need no server. CI runs them on every pull
request that touches this directory, then builds the image and starts it without root or a writable
disk. A push to main publishes the image
([workflow](../.github/workflows/credit-desk-image.yml)). Dependencies are pinned to exact versions
that are at least two weeks old.
