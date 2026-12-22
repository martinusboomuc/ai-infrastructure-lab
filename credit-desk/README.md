# Credit desk

The screen a credit analyst works from ([ADR-0018](../docs/decisions/0018-credit-applications-from-a-crm-through-a-credit-desk.md)).
It lists the credit applications held in Odoo and shows each applicant's case. Next.js and
TypeScript, planned to run on k3s like Nexus.

## What works today

- The applications of the `Credit applications` team, by stage.
- One application, with its place in the pipeline and the facts of its case.

Scoring, the review, the letter and the deployment are the open items of Task 3 in the
[roadmap](../docs/roadmap/crm-integration.md). Until then the app only reads.

## How it reads data

```
browser → Credit desk server → Odoo JSON-2 API      the applications
                             → Azure Blob Storage   the applicants' cases (examples.json)
```

The browser calls only this server. Modules that hold a credential import `server-only`, which
fails the build if browser code imports them.

- **Odoo:** as the `credit-desk` user, limited to the credit team in every query.
- **Cases:** from the credit examples of the test bench, kept in memory for an hour. The file also
  holds what really happened to each applicant. The server drops it, so the analyst cannot see it.
- **Failures:** when Odoo or Azure does not answer, the page says which one. Messages never hold
  an address, a key or a response body.

## What it does not do

- **It has no sign-in.** Like Nexus, it is meant for the LAN and the tailnet only, and everyone
  who can reach it can use it. A real deployment needs single sign-on.
- **It does not show the applicant's gender,** although the model receives it.

## Running it locally

From this directory, on the owner's Mac and with the homelab up. The key comes from the Keychain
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

Then open `http://127.0.0.1:3000`.

## Checks

`npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. CI runs them on every pull
request that touches this directory. Dependencies are pinned to exact versions that are at least
two weeks old.
