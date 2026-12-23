# Odoo on k8s-01

Odoo Community 20 and its PostgreSQL database, the CRM of the Credit desk
([ADR-0018](../../../../docs/decisions/0018-credit-applications-from-a-crm-through-a-credit-desk.md)).
Argo CD syncs this directory through `../argocd/apps/odoo.yaml`.

| What | Where |
| --- | --- |
| Web UI and JSON-2 API | `http://k8s-01:30084`, LAN and tailnet only |
| Database | `credit`, the only one Odoo serves; the database manager is disabled |
| Data | PVCs `data-odoo-db-0` (2 GiB) and `odoo-data` (1 GiB) on `local-path`, not backed up |
| Memory | Odoo up to 768 MiB, PostgreSQL up to 256 MiB |

## Secrets

The External Secrets Operator creates three Secrets from Key Vault `boomlab-k3s-kv`
([`external-secrets.yaml`](external-secrets.yaml),
[ADR-0019](../../../../docs/decisions/0019-k3s-secrets-from-key-vault-with-external-secrets.md)):

- **`odoo-db`** holds the database password. PostgreSQL sets it on its first start, and Odoo reads
  the same Secret. **Do not change it in the vault alone:** PostgreSQL would keep the old one, and
  Odoo could not connect after a restart.
- **`odoo-conf`** holds an `odoo.conf` with a master password that nobody keeps. It replaces the
  default `admin`, and with the database manager disabled nothing needs it.
- **`odoo-admin`** holds the password of Odoo's admin user. The owner's password manager has it too.

## First sync

1. **The Deployment starts Odoo with `--database=credit`.** Odoo creates the database and
   installs the base modules on that first start. Until the next step has run, the admin user
   has Odoo's default password. The UI is on the LAN and the tailnet only.
2. **Once the Deployment is healthy, the `odoo-init` Job runs as an Argo CD PostSync hook.** It
   installs the CRM app and the `credit_desk` module, and sets the admin password from
   `odoo-admin`. It runs again on every sync, which is harmless and keeps the password equal to
   the Secret.

Check it:

```
sudo k3s kubectl -n odoo get pods
sudo k3s kubectl -n odoo logs job/odoo-init --tail=20
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:30084/web/health
```

Then sign in at `http://k8s-01:30084` as `admin`.

## Changing the admin password

1. Type the new password on the Mac, with `az login` done. Run `read -rs P` on its own: it waits
   silently for the password and Enter.

   ```
   read -rs P
   printf %s "$P" | az keyvault secret set --vault-name boomlab-k3s-kv --name odoo-admin-password --file /dev/stdin --encoding utf-8 -o none; unset P
   ```

2. Refresh the Secret, then sync the application, so the Job runs again:

   ```
   ssh k8s-01 'sudo k3s kubectl -n odoo annotate externalsecret odoo-admin force-sync=$(date +%s) --overwrite && sleep 10 && sudo k3s kubectl -n argocd patch application odoo --type merge -p "{\"operation\":{\"sync\":{}}}"'
   ```

A password changed in the UI is overwritten on the next sync.

## The `credit_desk` module

`credit_desk/` is a small Odoo module with what the Credit desk needs in the CRM: the
`Credit applications` sales team, its four stages, the fields on an opportunity for the
applicant, the model's decision, the analyst's decision and the review, and a read-only role. The
`credit-desk` user cannot create any of these, and a module keeps them in Git instead of in the
UI.

Kustomize turns the directory into a ConfigMap that is mounted in Odoo. A change to the module
restarts Odoo, and the `odoo-init` Job then updates the module in the database. A new file has to
be added to `kustomization.yaml`. Between the restart and the end of the Job, pages that use a new
field can fail.

Odoo's own stages (`New`, `Qualified`, `Proposition`, `Won`) are limited to the `Sales` team, so
they do not show in `Credit applications`.

## Demo applications

`seed.py` creates 20 applications in `New`, each with an invented contact. It skips the ones that
exist, so it can run again. It runs on the owner's Mac, with the API key from the Keychain and the
SAS URL from the Secret that Nexus uses. Neither is printed:

```
read -r SEED_EMAIL
SEED_EMAIL="$SEED_EMAIL" \
ODOO_API_KEY="$(security find-generic-password -a credit-desk -s odoo-api-key -w)" \
EXAMPLES_URL="$(ssh k8s-01 "sudo k3s kubectl -n nexus get secret bankml-examples -o jsonpath='{.data.BANKML_EXAMPLES_URL_CREDIT}' | base64 -d")" \
python3 infrastructure/homelab/k3s/odoo/seed.py
```

`SEED_EMAIL` is the mailbox that receives the letters. Contact 3, for example, gets
`name+credit-3@domain`, so the mail provider has to support plus addressing.

## The `credit-desk` user and its API key

The Credit desk uses its own user, never `admin`. It is created by hand in
**Settings → Users & Companies → Users**:

- **Role:** `User`. With `Light`, Odoo limits API keys to one day.
- **Sales:** `User: All Documents`. The other rights stay at `No`.

The API key is created in a session signed in as `credit-desk`, under
**Preferences → Security → New API Key**. A key belongs to whoever is signed in, so one created
from the admin's session has full rights, even on the page of another user. If the form offers
`1 Year` or `Never`, the session is an administrator's.

The longest duration for this user is one month. The current key expires on 2027-01-21. To
replace it, create a new key the same way, store it, then delete the old one.

## The `n8n` user

n8n reports how many applications are waiting and changes nothing, so it has a user of its own.
Two things keep it from writing, and each one is enough:

- **Its role.** Odoo's own sales roles all allow writing. The module adds `Read only` under
  `Credit applications`, which reads the opportunities that have an applicant ID and no others.
- **Its key.** `Create Read-only API Key` makes a key whose calls run in a read-only database
  transaction.

The user is created by hand like `credit-desk`, with these rights:

- **Role:** `User`.
- **Credit applications:** `Read only`.
- **Sales:** empty. A sales role would give the write access back.

Like every internal user, it can also read the contacts.

## Starting again from nothing

The data is invented and the seed script recreates it.

1. Delete the Application in Argo CD.
2. Delete the namespace: `sudo k3s kubectl delete namespace odoo`. With `local-path`, deleting
   the PVCs deletes their data.
3. Argo CD creates the Application, the namespace and the Secrets again.
4. Create the `credit-desk` and `n8n` users and their API keys again, then run `seed.py`.
