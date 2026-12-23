# ADR-0019: Create the k3s Secrets from Key Vault with the External Secrets Operator

**Status:** Accepted
**Date:** 2026-12-23

## Context

The workloads on `k8s-01` read their credentials from twelve k3s Secrets with 17 values, in five
namespaces: `bankml`, `credit-desk`, `n8n`, `nexus` and `odoo`. They were created by hand. For most
of the values the Secret is the only copy, and the cluster's datastore is not backed up. If the VM
is lost, each one has to be generated again and entered in the system it belongs to. This is the
open item of Task 2 in the [AI layer roadmap](../roadmap/ai-layer.md), and the second gap in the
[NIS2 mapping](../security/nis2-control-mapping.md).

What constrains the choice:

- **The repository is public,** and Argo CD syncs everything else from it (ADR-0007).
- **The cluster can already sign in to Azure without a stored credential** (ADR-0015).
- **Memory is short.** `k8s-01` has 4 GB and no swap, with about 930 MB available on 2026-12-23.
  Updating Odoo's module takes part of that for a minute or two.
- **`bankml-kv` belongs to the BankML API.** It holds every BankML client's key and the MLflow
  access token, and its role assignments cover the whole vault.
- **The Azure budget is 10 EUR a month.**

## Decision

1. **A second Key Vault, `boomlab-k3s-kv`, is where these values live.** It has RBAC only, 90 days
   of soft delete, and purge protection, so a deleted value can be recovered. Terraform creates the
   vault and never holds a value, as in ADR-0009. The owner writes the values.
2. **The External Secrets Operator creates the Secrets.** Version 2.15.0, of 2026-11-10, deployed
   by Argo CD. One `ExternalSecret` per Secret names the vault entries it is made from. Those
   manifests go in the repository, and no value does.
3. **It signs in with workload identity,** as a new identity `k3s-external-secrets` with
   `Key Vault Secrets User` on this one vault. It cannot write to the vault or read `bankml-kv`.
4. **It runs with less than the chart's defaults:**
   - no webhook and no certificate controller, which leaves one pod;
   - no `PushSecret`, `ClusterExternalSecret` or generators;
   - it can request tokens for its own service account only, not for every one in the cluster;
   - its one `ClusterSecretStore` accepts the five namespaces above and no others.
5. **The names and keys of the Secrets do not change,** so no workload changes.
6. **A Secret outlives its `ExternalSecret`** (`creationPolicy: Orphan`). Removing a manifest by
   mistake does not take a running application's credentials away.
7. **The move goes one namespace at a time.** The current values are copied from the cluster to the
   vault without being shown, and compared by hash before the operator takes a Secret over.

Left out:

- Argo CD's and k3s's own Secrets, which each of them generates again.
- The two credentials stored inside n8n.
- The credential files on `docker-01` and `monitoring-01`.

**Condition.** The pod gets a memory limit of 128 MiB. If it does not stay within it, or
`k8s-01` is left with less than 500 MB available, the operator is removed and the script below is
used with the same vault.

## Alternatives considered

**A script that copies the values from Key Vault to the cluster,** run by the owner.
- It uses no memory and adds no software with access to the Secrets.
- It lost because nothing notices when the vault and the cluster differ, and a rebuild depends on
  someone remembering to run it. It is the fallback.

**The Secrets Store CSI Driver with its Azure provider.**
- Microsoft maintains the provider, and values can reach a pod as files without a k3s Secret.
- It lost because the workloads read environment variables. That needs its option to copy into k3s
  Secrets, which exist only while a pod mounts the volume, and every Deployment and CronJob would
  have to change.

**Encrypted Secrets in Git,** with Sealed Secrets or SOPS.
- They fit GitOps and work without Azure.
- They lost because the repository is public. Every value would be published in encrypted form for
  good, protected by one private key that itself needs a backup.

**A self-hosted vault,** such as OpenBao.
- Nothing would leave the lab.
- It lost because it would run on the same machine whose loss is the problem, and it needs its own
  backup, unsealing and memory.

**Using `bankml-kv`.**
- There would be no new vault.
- It lost because the operator's identity would then read every BankML client's key, unless each
  entry got its own role assignment.

## Consequences

- **A rebuilt cluster gets its Secrets back by itself,** once its new signing keys are published
  (ADR-0015).
- **The operator can read and change every Secret in the cluster.** Kubernetes has no narrower
  permission that covers five namespaces with one installation. It is the most privileged
  workload after Argo CD, so its version is pinned and its advisories are followed.
- **Whoever can write to the vault controls the cluster's credentials.** That is the owner only.
- **A change in the vault reaches the Secret within an hour, but not the running pods.** They read
  it when they start, so a rotation still ends with a restart.
- **Azure is not needed for the applications to run.** While it is unreachable, the Secrets stay as
  they are.
- **BankML client keys are in two vaults:** in the list the API reads, and in the entry its client
  reads. A rotation changes both.
- **It costs a few cents a month.** 17 values read every hour are about 12,000 operations, at 0.03
  USD per 10,000.
