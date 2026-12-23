# Credit desk

The screen a credit analyst works from ([ADR-0018](../docs/decisions/0018-credit-applications-from-a-crm-through-a-credit-desk.md)).
It lists the credit applications held in Odoo, asks BankML for its view on one, and sends the
applicant a letter with the analyst's decision. Next.js and TypeScript, on k3s at
`http://k8s-01:30085`, on the LAN and the tailnet.

## The demo

It needs the homelab on, and a device on the LAN or the tailnet. It takes about five minutes.

1. **The notice.** n8n posts to Discord how many applications wait in `New`, on weekdays at 09:00.
   To show it at another time, open the workflow at `http://k8s-01:30086` and run it by hand.
2. **The application.** Open `http://k8s-01:30085` and choose someone in `New`.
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

- **It has no sign-in.** Like Nexus, it is meant for the LAN and the tailnet only, and everyone
  who can reach it can use it. The reviewer types their own name, so it is not proof of who
  decided. A real deployment needs single sign-on.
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
npm run dev -- --hostname 127.0.0.1
```

Then open `http://127.0.0.1:3000`. This is enough to read. Scoring and the letter also need the
other settings in `.env.example`; without them the page names the one that is missing.

## Deploying

Argo CD syncs [`deploy/k8s`](deploy/k8s). A release is two pull requests: the merge of the change
builds the image, and a second one sets its tag in `kustomization.yaml`.

The namespace and its one Secret are created by hand before the first sync. On `k8s-01`:

```
sudo k3s kubectl create namespace credit-desk
```

Then from the Mac. The two keys come from the Keychain and the SAS URL from the Secret Nexus uses.
Nothing is printed. The same command updates the Secret after a rotation:

```
{ security find-generic-password -a credit-desk -s odoo-api-key -w; security find-generic-password -a credit-desk -s bankml-api-key -w; } | ssh k8s-01 'd=$(mktemp -d) && read -r o && read -r b && [ -n "$o" ] && [ ${#b} -eq 64 ] && printf %s "$o" > $d/o && printf %s "$b" > $d/b && sudo k3s kubectl -n nexus get secret bankml-examples -o jsonpath="{.data.BANKML_EXAMPLES_URL_CREDIT}" | base64 -d > $d/s && [ -s $d/s ] && sudo k3s kubectl -n credit-desk create secret generic credit-desk --from-file=ODOO_API_KEY=$d/o --from-file=BANKML_API_KEY=$d/b --from-file=BANKML_EXAMPLES_URL_CREDIT=$d/s --dry-run=client -o yaml | sudo k3s kubectl apply -f - ; rm -rf $d'
```

After a rotation, restart the app so it reads the new values:
`sudo k3s kubectl -n credit-desk rollout restart deploy/credit-desk`. The Odoo key lasts one month.

## Checks

`npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. CI runs them on every pull
request that touches this directory, then builds the image and starts it without root or a writable
disk. A push to main publishes the image
([workflow](../.github/workflows/credit-desk-image.yml)). Dependencies are pinned to exact versions
that are at least two weeks old.
