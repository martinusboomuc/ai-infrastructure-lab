# Credit desk

The screen a credit analyst works from ([ADR-0018](../docs/decisions/0018-credit-applications-from-a-crm-through-a-credit-desk.md)).
It lists the credit applications held in Odoo, asks BankML for its view on one, and sends the
applicant a letter with the analyst's decision. Next.js and TypeScript, on k3s at
`https://k8s-01.tailfb8c1f.ts.net/desk`, on the tailnet only and behind the lab's sign-in.

## The demo

It needs the homelab on, and a device on the tailnet. It takes about five minutes.

1. **The notice.** n8n posts to Discord how many applications wait in `New`, on weekdays at 09:00.
   To show it at another time, open the workflow at `http://k8s-01:30086` and run it by hand.
2. **The application.** Open `https://k8s-01.tailfb8c1f.ts.net/desk`, sign in with
   Microsoft, and choose someone in `New`.
3. **The score.** Choose **Score application**. The first one can take a minute, because the BankML
   API scales to zero when nobody uses it.
4. **The decision.** Read what raised and lowered the risk, then grant or decline the credit. Write
   the reasons in the applicant's terms. The letter is shown below as it will be sent.
5. **The letter.** Choose **Save decision and send letter**. It goes to the owner's mailbox,
   whichever applicant it is. It may land in spam.
6. **The record.** At `http://k8s-01:30084`, the opportunity is in `Letter sent`, with the model's
   decision, the analyst's decision, the model version, the reasons and the reviewer.

An application can be used once. When none are left in `New`, delete some in Odoo as `admin` and run
the [seed script](../infrastructure/homelab/k3s/odoo/README.md#demo-applications), which creates the
missing ones again.

## The steps of an application

| Stage | What happens |
| --- | --- |
| `New` | The analyst reads the case and asks for a score. BankML returns a decision and a draft explanation. |
| `Scored` | The analyst grants or declines the credit, writes the reasons from the draft, and sees the letter before it goes. Or rejects the draft and scores again. |
| `Decided` | The review is in BankML and the decision in Odoo. If the letter failed, the page says why and offers to send it again. |
| `Letter sent` | Azure has handed the letter over. |

**The model does not decide.** Its `flag` means "refer to a person", not "refuse". The analyst's
decision is a separate field in the CRM, nothing is selected in advance, and a decision against the
model needs the analyst's own reasons. The letter is refused while it still uses the model's words.

**The order protects the record.** The review is stored in BankML first. If that fails, the CRM
gets no decision and no letter goes out.

## Who may use it

People with the role `analyst` or `administrator`, given by the owner
([ADR-0022](../docs/decisions/0022-sign-in-with-entra-id.md)). The gateway in front of the app
handles the sign-in and passes on the person's Entra ID token. The app verifies that token itself on
every request, and again in every page and action (`src/lib/auth.ts`). The reviewer in the record is
the name in the token. The form has no field for it, and the server ignores one that is sent.

The app is served under `/desk`. Only `/desk/api/health` answers without a token, for the k3s probes.

## How it reads data

```
browser → Credit desk server → Odoo JSON-2 API      the applications
                             → Azure Blob Storage   the applicants' cases (examples.json)
                             → BankML API           the score, the explanation, the review
                             → Azure email          the letter
```

The browser calls only this server. Modules that hold a credential import `server-only`, which
fails the build if browser code imports them.

- **Odoo:** as the `credit-desk` user, limited to the credit team in every query.
- **Cases:** from the credit examples of the test bench, kept in memory for an hour. The file also
  holds what really happened to each applicant. The server drops it, so the analyst cannot see it.
- **BankML:** with its own client key, `crm`. Requests are marked as test traffic, so drift does
  not count them.
- **Email:** Azure Communication Services, with the server's own identity and no key.
- **Numbers for Nexus:** `/desk/api/numbers` says how many applications are in each stage, and since
  when the oldest waits, to anyone with a role in the lab. It reads no name or amount from the CRM
  ([ADR-0025](../docs/decisions/0025-nexus-reads-the-waiting-cases-from-the-credit-desk.md)).
- **Failures:** when a service does not answer, the page says which one. Messages never hold an
  address, a key or a response body.

## Credentials

| For | What it uses | What that allows |
| --- | --- | --- |
| Odoo | API key of the `credit-desk` user, one month | Read and change the CRM's opportunities and contacts, no settings |
| BankML | Client key `crm` | Call the prediction, explanation and review endpoints, and read the metrics |
| Cases | A read-only SAS URL | Read one file, `examples.json` |
| Azure email | No key: workload identity as `credit-desk` | Send through one Communication Services resource, and change its settings |

Where each is stored and how it is replaced is in the
[credentials inventory](../docs/runbooks/credentials-and-k8s-01-rebuild.md#inventory). n8n has its
own Odoo user, which can only read.

## What it costs

Under one euro cent for a few dozen letters: Azure charges 0.00025 USD per email and 0.00012 USD
per MB. Odoo, n8n and the app run on the homelab and have no licence fee. The BankML API runs on
Container Apps only while it is used. Each explanation is one call to a small Azure OpenAI model.

## What it does not do

- **It does not keep drafts across a restart.** They are in the server's memory, because the CRM
  gets a decision only after a review. After a restart the analyst scores again. The app has to run
  as one replica.
- **It does not know if a letter arrived.** Azure confirms that it handed the letter over. The
  managed domain sends at most 5 a minute and 10 an hour, and may land in spam.
- **It does not show the applicant's gender,** although the model receives it.

## Running it locally

With Node 24 (`.nvmrc`), from this directory, on the owner's Mac and with the homelab up. The key comes from the Keychain
and the SAS URL from the Secret that Nexus uses. Neither is printed or written to a file:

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

Then open `http://127.0.0.1:3000/desk`. This is enough to read. Scoring and the letter also need the
other settings in `.env.example`; without them the page names the one that is missing.

## Deploying

Argo CD syncs [`deploy/k8s`](deploy/k8s). A release is two pull requests: the merge of the change
builds the image, and a second one sets its tag in `kustomization.yaml`.

The app's one Secret is created from Key Vault `boomlab-k3s-kv` by the External Secrets Operator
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

`npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. CI runs them on every pull
request that touches this directory, then builds the image and starts it without root or a writable
disk. A push to main publishes the image
([workflow](../.github/workflows/credit-desk-image.yml)). Dependencies are pinned to exact versions
that are at least two weeks old.
