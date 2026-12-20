# ADR-0011: The serving API writes to Blob with its managed identity, not the account key

**Status:** Accepted
**Date:** 2026-12-20

## Context

The BankML API appends every prediction to a daily append blob in the `predictions` container of
`bankmldvcstore` (`mlops/src/bankml/serving/prediction_log.py`). It authenticated with
`AZURE_STORAGE_CONNECTION_STRING`, a Key Vault secret holding the account key.

The account key grants everything on the account: every container, every blob, and the ability
to sign SAS tokens. The API needs to append to one container. On 2026-12-20 the key was exposed in
a session's output and rotated (`docs/runbooks/credentials-and-k8s-01-rebuild.md`); every place
that holds it has to be updated on each rotation.

The same key is used outside Azure, where no managed identity exists:

- `docker-01`: the MLflow artifact store, DVC, and the backup SAS signed with it;
- k3s: the drift CronJobs and the replay, through the `bankml/azure-storage` Secret;
- the Nexus test bench SAS URLs, signed with it.

## Decision

1. **The Container App authenticates to Blob with its system-assigned identity.**
   - It gets `Storage Blob Data Contributor` on the `predictions` container only, not the
     account.
   - Its configuration holds `AZURE_STORAGE_ACCOUNT_URL`, the public blob endpoint, which is not
     a secret. `AZURE_STORAGE_CONNECTION_STRING` and its Key Vault reference are removed from it.
2. **One client factory for both credentials**, `mlops/src/bankml/storage.py`.
   - With an account URL it uses `DefaultAzureCredential`. In the Container App that resolves to
     the managed identity, and on the Mac to `az login`.
   - With a connection string it uses the key, as the homelab consumers still do.
   - The URL wins when both are set, so a consumer moves by gaining the URL, before its
     connection string is removed.
3. **The credential is created once per process.** It caches its token, so a prediction does
   not pay a round trip to the identity endpoint.
4. **The homelab consumers keep the account key for now.** Moving them needs an Entra ID
   identity that can be used from outside Azure, which is its own decision.
5. **The Key Vault secret `azure-storage-connection-string` is deleted** once the Container App
   no longer references it. Key Vault then holds no storage credential.

## Alternatives considered

**Keep the connection string in Key Vault.**
- It already worked, with no code change.
- It lost because the API would keep a credential for the whole account to do one append, and
  Key Vault would stay one of the places a rotation has to reach.

**A SAS token for the `predictions` container.**
- It narrows the scope without an identity.
- It lost because it is still a secret, it expires, and it is signed with the account key, so it
  dies with every rotation.

**`ManagedIdentityCredential` instead of `DefaultAzureCredential`.**
- It goes straight to the managed identity, with no credential chain to try first.
- It lost because the same code then needs a second branch for the Mac. The chain finds the
  managed identity on the first credential that applies, and the token is cached after that.

**`Storage Blob Data Contributor` on the account.**
- One assignment would cover any future container.
- It lost because the API writes only to `predictions`. A container added later gets its own
  assignment when something needs it.

## Consequences

- **The Container App holds no storage secret**, and a storage key rotation no longer touches it
  or Key Vault.
- **The account key cannot be disabled yet.** `shared_access_key_enabled = false` would break
  MLflow, DVC, the backups, the drift jobs and the test bench. That waits for the homelab
  consumers.
- **A new role assignment takes minutes to apply.** During that window the API's Blob appends
  fail and are logged, while the local copy is still written. The role is therefore created
  before the configuration switch.
- **The identity cannot read the other containers.** Code in the API that later needs `replay`
  or `mlflow-artifacts` needs its own role assignment first.
