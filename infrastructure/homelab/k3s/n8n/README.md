# n8n on k8s-01

n8n has one job: telling the credit analysts, on Discord, that applications are waiting
([ADR-0018](../../../../docs/decisions/0018-credit-applications-from-a-crm-through-a-credit-desk.md)).
It cannot write to the CRM and has no part in a decision or a letter. Argo CD syncs this directory
through `../argocd/apps/n8n.yaml`.

| What | Where |
| --- | --- |
| Web UI | `http://k8s-01:30086`, LAN and tailnet only |
| Data | PVC `n8n-data` (1 GiB) on `local-path`, not backed up |
| Memory | About 420 MiB, up to 640 MiB |

## The workflow

[`workflows/credit-applications-waiting.json`](workflows/credit-applications-waiting.json), on
weekdays at 09:00:

1. It reads the applications in `New` from Odoo, as the `n8n` user, which can only read.
2. If there are any, it posts how many there are and the number and date of the oldest. No names.
3. If there are none, it posts nothing.
4. If Odoo does not answer or refuses the key, it posts that instead, so an expired key is noticed.

If Discord itself fails, nothing is posted. The failed run is listed in n8n under **Executions**.

## What it is limited to

- **Nodes.** Only the four the workflow uses can be loaded, and `noOp`, which n8n needs to test a
  credential. Most of n8n's security advisories are
  about nodes that run code or reach other systems.
- **Code.** No task runner is deployed, so nothing can run a Code node.
- **Network.** A NetworkPolicy lets it reach DNS, Odoo, and HTTPS on the internet. Not the rest of
  the LAN, the tailnet, the cluster or the Kubernetes API.
- **Sign-in.** One owner account, over plain HTTP like the lab's other applications. On the
  tailnet the connection is encrypted by WireGuard. On the LAN it is not.

## Setting it up

1. **The Secret `n8n-keys`.** The External Secrets Operator creates it from Key Vault
   `boomlab-k3s-kv` ([`external-secrets.yaml`](external-secrets.yaml),
   [ADR-0019](../../../../docs/decisions/0019-k3s-secrets-from-key-vault-with-external-secrets.md)).
   Both values are 32 random bytes in hexadecimal, from `openssl rand -hex 32`:
   - `n8n-encryption-key` encrypts the credentials n8n stores. **Do not change it while n8n has
     data:** n8n refuses to start with a key that is not the one in its volume.
   - `n8n-runners-auth-token` is the one a task runner would use. n8n will not start without it.
2. **The owner account.** The first person to open the UI creates it, so do this as soon as the
   pod runs.
3. **The Odoo key.** Signed in to Odoo as `n8n`, under **Preferences → Security → Create Read-only
   API Key**, for one month.
4. **The Discord webhook.** In `#homelab-alerts`, **Integrations → Webhooks**, named
   `Credit applications`.
5. **The two credentials**, entered in n8n under **Credentials**:
   - `Odoo, n8n user`, of the type **Header Auth**: name `Authorization`, value `bearer`, a space
     and the key;
   - `Discord, credit applications`, of the type **Discord Webhook**: the webhook URL.
6. **The workflow.** **Import from file**, choose the two credentials in the three nodes that use
   them, run it once by hand, then publish it.

## Changing the workflow

n8n does not read the file in the repository after the import. After a change in the UI, download
the workflow and replace the file. The download has the names and IDs of the credentials, never
their values.

## Upgrading

Change the tag and the digest in `n8n.yaml`. Releases are taken once they are two weeks old. 3.5.6,
of 2026-12-10, was chosen because it fixes the last known flaw that needs no sign-in. The advisories
of 2026-12-23 need an account here, and are fixed in 3.7.5, which is two weeks old on 2027-01-06.
