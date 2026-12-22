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

## Secrets, created before the first sync

On `k8s-01`. No value is printed: each one goes from the command that makes it straight into
the Secret.

```
sudo k3s kubectl create namespace odoo
openssl rand -hex 32 | tr -d '\n' | sudo k3s kubectl -n odoo create secret generic odoo-db --from-file=password=/dev/stdin
printf '[options]\nadmin_passwd = %s\n' "$(openssl rand -hex 32)" | sudo k3s kubectl -n odoo create secret generic odoo-conf --from-file=odoo.conf=/dev/stdin
```

- `odoo-db` holds the database password. PostgreSQL sets it on its first start, and Odoo reads
  the same Secret.
- `odoo-conf` holds a master password that nobody keeps. It replaces the default `admin`, and
  with the database manager disabled nothing needs it.

The admin user's password is the one that is kept, in the owner's password manager. It is typed
without being shown:

```
read -rs ODOO_ADMIN_PASSWORD
printf '%s' "$ODOO_ADMIN_PASSWORD" | sudo k3s kubectl -n odoo create secret generic odoo-admin --from-file=password=/dev/stdin
unset ODOO_ADMIN_PASSWORD
```

## First sync

1. **The Deployment starts Odoo with `--database=credit`.** Odoo creates the database and
   installs the base modules on that first start. Until the next step has run, the admin user
   has Odoo's default password. The UI is on the LAN and the tailnet only.
2. **Once the Deployment is healthy, the `odoo-init` Job runs as an Argo CD PostSync hook.** It
   installs the CRM app and sets the admin password from `odoo-admin`. It runs again on every
   sync, which is harmless and keeps the password equal to the Secret.

Check it:

```
sudo k3s kubectl -n odoo get pods
sudo k3s kubectl -n odoo logs job/odoo-init --tail=20
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:30084/web/health
```

Then sign in at `http://k8s-01:30084` as `admin`.

## Changing the admin password

1. Delete the `odoo-admin` Secret and create it again as above.
2. Sync the application, so the Job runs again:
   `sudo k3s kubectl -n argocd patch application odoo --type merge -p '{"operation":{"sync":{}}}'`

A password changed in the UI is overwritten on the next sync.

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

## Starting again from nothing

The data is invented and the seed script recreates it.

1. Delete the Application in Argo CD.
2. Delete the namespace: `sudo k3s kubectl delete namespace odoo`. With `local-path`, deleting
   the PVCs deletes their data.
3. Create the Secrets again and sync.
4. Create the `credit-desk` user and its API key again.
