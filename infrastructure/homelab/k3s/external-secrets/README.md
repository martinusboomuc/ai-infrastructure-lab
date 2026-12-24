# External Secrets on k8s-01

The operator reads Key Vault `boomlab-k3s-kv` and creates k3s Secrets from it
([ADR-0019](../../../../docs/decisions/0019-k3s-secrets-from-key-vault-with-external-secrets.md)).
Argo CD installs the chart and this directory together, from
[`../argocd/apps/external-secrets.yaml`](../argocd/apps/external-secrets.yaml).
It signs in as the Entra ID identity `k3s-external-secrets`, which can read that vault and nothing
else.

`store.yaml` is the vault connection: the service account the operator signs in with, the one
permission it needs for that, and the store. The store only serves the namespaces it lists, so a
new application that needs a Secret is added there first.

## Checking it

Check that it runs and can sign in:

```bash
sudo k3s kubectl -n external-secrets get pods
sudo k3s kubectl get clustersecretstore key-vault
```

The store shows `Ready` as `True`.

Each application's `external-secrets.yaml` has one `ExternalSecret` per Secret, which names the
vault entries it is made from. This shows whether each one could be read, without showing any
value:

```bash
sudo k3s kubectl get externalsecrets -A
```

`SecretSynced` means the Secret matches the vault. A failed read shows as `SecretSyncedError`, and
Argo CD reports the application as `Degraded`.

## Changing a value

To change a value, write it to the vault from the Mac, with `az login` done. The value comes from
the command that produces it, never from the command line:

```bash
<command that prints the value> | tr -d '\n' | az keyvault secret set --vault-name boomlab-k3s-kv --name <entry> --file /dev/stdin --encoding utf-8 -o none
```

The Secret follows within an hour, or at once with the command below. Running pods keep the old
value until they restart.

```bash
sudo k3s kubectl -n <namespace> annotate externalsecret <name> force-sync=$(date +%s) --overwrite
```

A Secret changed with `kubectl` is set back to the vault's value at the next refresh.
