# Architecture Decision Records

Lab-wide decisions — infrastructure, networking, conventions that apply across projects. See
`mlops/docs/decisions/` for BankML-specific decisions; that series is independent (ADR-0001
there scopes BankML as its own project root precisely so the two series don't collide).

Every choice with a defensible alternative is recorded here. The value is not the decision — it
is the alternative that was rejected and the reason it lost.

Decisions are immutable once accepted. A changed mind produces a **new** ADR that supersedes the
old one; the old one stays, marked as superseded.

## Index

| # | Decision | Status |
|---|---|---|
| [0001](0001-hybrid-infrastructure.md) | Hybrid infrastructure: homelab for self-hosted services, cloud for managed ones | Accepted |
| [0002](0002-proxmox-vm-layout.md) | Proxmox VM layout: three VMs split by role | Accepted |
| [0003](0003-nexus-on-k3s.md) | Run Nexus on k3s, reading tailnet presence through the Tailscale API | Accepted |
| [0004](0004-mlflow-registry-backups.md) | Back up the MLflow registry daily to Azure Blob with a write-only token | Accepted |
| [0005](0005-terraform-state-in-azure.md) | Keep Terraform state in a dedicated, versioned Azure storage account | Accepted |
| [0006](0006-grafana-notifications-as-code.md) | Provision Grafana's contact points and notification policy from files | Accepted |
| [0007](0007-argocd-gitops-on-k3s.md) | Sync the k3s workloads from Git with Argo CD | Accepted |
| [0008](0008-foundry-and-ai-search-in-spaincentral.md) | Run the AI layer on Foundry and AI Search Free in spaincentral, with Entra ID only | Accepted; decision 6 superseded in part by 0012 |
| [0009](0009-terraform-imports-the-azure-footprint.md) | Import the Azure footprint into Terraform, with no secret values in state | Accepted |
| [0010](0010-github-actions-deploys-with-oidc.md) | Deploy from GitHub Actions with OIDC through a user-assigned identity | Accepted |
| [0011](0011-serving-writes-blob-with-its-managed-identity.md) | The serving API writes to Blob with its managed identity, not the account key | Accepted |
| [0012](0012-retrieval-over-the-lab-documentation.md) | Answer questions from the lab's own documentation, with citations checked in code | Accepted |
| [0013](0013-mcp-server-over-stdio-through-nexus.md) | Serve the lab's tools over MCP from the Mac, through Nexus, with no credential of its own | Accepted |
| [0014](0014-incident-copilot-with-its-own-tool-loop.md) | Run the incident copilot as a bounded tool-calling loop in the Nexus backend, with a human approving every Discord message | Accepted |
| [0015](0015-k3s-workloads-reach-azure-with-workload-identity.md) | k3s workloads reach Azure with workload identity federation, not a client secret | Accepted |
| [0016](0016-evaluate-the-ai-layer-with-checked-cases-in-mlflow.md) | Evaluate the AI layer with cases checked in code, run on demand and logged to MLflow | Accepted |
| [0017](0017-llm-usage-from-azure-monitor-through-an-exporter-on-k3s.md) | Read LLM usage from Azure Monitor through an exporter on k3s | Accepted |
| [0018](0018-credit-applications-from-a-crm-through-a-credit-desk.md) | Decide credit applications held in a CRM through a Credit desk app, with letters sent by Azure Communication Services | Accepted |
| [0019](0019-k3s-secrets-from-key-vault-with-external-secrets.md) | Create the k3s Secrets from Key Vault with the External Secrets Operator | Accepted |
| [0020](0020-more-memory-for-k8s-01.md) | Give k8s-01 5 GB of memory | Accepted |
| [0021](0021-vm-firewall-on-proxmox.md) | Filter the VMs' local network at Proxmox, and admit only the VPN and each other | Accepted |
| [0022](0022-sign-in-with-entra-id.md) | Sign in to the lab's applications with Entra ID, with roles only the owner assigns | Accepted |
| [0023](0023-daily-vm-backups-on-the-hard-disk.md) | Back up the three VMs daily to the server's hard disk | Accepted |
| [0024](0024-postgresql-measured-by-a-user-that-reads-no-table.md) | Measure PostgreSQL through an exporter whose user can read no table | Accepted |
| [0025](0025-nexus-reads-the-waiting-cases-from-the-credit-desk.md) | Nexus reads how many cases wait from the Credit desk, with the viewer's own session | Accepted |
| [0026](0026-one-desk-for-credit-and-fraud.md) | One desk for credit and fraud, with fraud cases in a database of its own | Accepted |
| [0027](0027-questions-about-the-lab-in-nexus.md) | Questions about the lab in Nexus, with a limit for each person and day | Accepted |
| [0028](0028-dependabot-proposes-updates-once-a-month.md) | Dependabot proposes updates once a month, two weeks after a release | Accepted |
| [0029](0029-the-package-managers-apply-the-two-week-rule.md) | The package managers apply the two-week rule | Accepted |
| [0030](0030-scan-the-code-and-the-images-that-run.md) | Scan the code with CodeQL and the images that run with Grype | Accepted |

## Template

```markdown
# ADR-NNNN: <title>

**Status:** Proposed | Accepted | Superseded by [ADR-NNNN](...)
**Date:** YYYY-MM-DD

## Context
What situation forces a decision. Facts and constraints, no conclusions.

## Decision
What was decided, stated in the active voice.

## Alternatives considered
Each option, and the specific reason it lost.

## Consequences
What this makes easier, what it makes harder, and what it commits us to.
```
