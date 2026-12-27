# NIS2 control mapping

**Last reviewed:** 2026-12-24

This document maps the lab's security controls to the risk-management measures of the NIS2
Directive, (EU) 2022/2555. Each measure gets two parts: what is in place, with a link to where
the repository shows it, and what is missing.

This is not a compliance claim. A homelab run by one person is neither an essential nor an
important entity under NIS2, and nothing here has been audited. The mapping exists because the
lab is built to the standard a company would apply. NIS2 is a practical checklist for what
that standard covers, and it shows where the gaps are.

## What NIS2 asks for

- **Article 20, governance.** The management body approves the cybersecurity risk-management
  measures, oversees how they are implemented, and is accountable for them.
- **Article 21(2), risk-management measures.** It lists ten measures, (a) to (j). Each one has a
  section below.
- **Article 23, reporting.** A significant incident is reported to the CSIRT or the competent
  authority in three steps:
  - an early warning within 24 hours of becoming aware of it;
  - an incident notification within 72 hours;
  - a final report within one month.

Member states apply the directive through their own national law. In the Netherlands, that law
is the Cyberbeveiligingswet.

## Governance (Article 20)

**In place.**
- One owner approves every change:
  - Every architectural choice with a real alternative is recorded as an ADR, in
    [docs/decisions](../decisions/README.md) and
    [mlops/docs/decisions](../../mlops/docs/decisions/README.md). An accepted ADR is never
    edited. A changed decision gets a new ADR that supersedes the old one.
  - Since 2026-12-21, a ruleset on `main` requires a pull request and a passing secret scan
    before a merge.
- AI-assisted work runs under the same control. Under [CLAUDE.md](../../CLAUDE.md), the coding
  assistant never runs a Git command that changes history or a remote. The owner reviews and
  commits every change by hand.

**Missing.**
- Nothing schedules the review of these measures. This document records the date of its last
  review, but no process triggers the next one.

## (a) Risk analysis and information system security policies

**In place.**
- Every significant decision has an ADR that records the alternatives rejected and the
  consequences accepted. In effect, this is a risk analysis per decision. Some examples:
  - [ADR-0008](../decisions/0008-foundry-and-ai-search-in-spaincentral.md): Entra ID only, no
    API keys for the AI services;
  - [ADR-0009](../decisions/0009-terraform-imports-the-azure-footprint.md): no secret values in
    Terraform state;
  - [ADR-0014](../decisions/0014-incident-copilot-with-its-own-tool-loop.md): a person approves
    every message the incident copilot sends.
- The working conventions are written down, in [CLAUDE.md](../../CLAUDE.md) and the credential
  [handling rules](../runbooks/credentials-and-k8s-01-rebuild.md#handling-rules).

**Missing.**
- There is no single risk register that lists the threats to the lab, their likelihood and
  impact, and who owns them. The risks are spread across the ADRs.

## (b) Incident handling

**In place.**
- **Detection.** Grafana alerts are provisioned from files
  ([ADR-0006](../decisions/0006-grafana-notifications-as-code.md)). They cover:
  - targets that are down, pods that are not running, and Argo CD applications that are
    unhealthy;
  - backups that have not succeeded recently;
  - model drift and stale drift jobs.

  The alerts are sent to Discord.
- **Response.** Each alert links to a runbook in [docs/runbooks/alerts](../runbooks/alerts).
- **Assisted triage.** The incident copilot drafts an analysis from live metrics and the
  runbooks, and a person approves it before it is posted
  ([ADR-0014](../decisions/0014-incident-copilot-with-its-own-tool-loop.md)).
- **Record.** Each work session records the problems it ran into, with the exact error and
  the fix. One example: on 2026-12-20 a storage account key was exposed in a terminal, and it
  was rotated the same day
  ([credentials runbook](../runbooks/credentials-and-k8s-01-rebuild.md#handling-rules)).

**Missing.**
- There is no procedure for classifying an incident as significant or for meeting the Article
  23 deadlines (24 hours, 72 hours, one month), and no contact for a CSIRT.
- There is no post-incident review template separate from the session log.

## (c) Business continuity, backup and disaster recovery

**In place.**
- **MLflow registry:**
  - it is backed up daily to Azure Blob with a write-only SAS token
    ([ADR-0004](../decisions/0004-mlflow-registry-backups.md));
  - an alert fires when no backup has succeeded recently;
  - the restore steps are written down
    ([runbook](../runbooks/mlflow-backup-restore.md)).
- **Terraform state** is kept in a dedicated, versioned storage account
  ([ADR-0005](../decisions/0005-terraform-state-in-azure.md)).
- **Data stores:** the storage account and both Key Vaults carry `prevent_destroy`, and the vaults
  keep deleted secrets for 90 days.
- **The k3s Secrets** are created from a second Key Vault by the External Secrets Operator, so
  losing the cluster does not lose them
  ([ADR-0019](../decisions/0019-k3s-secrets-from-key-vault-with-external-secrets.md)).
- **The BankML API** reads its models from Azure Blob and has no access to the homelab, so it
  starts and answers while the homelab is off
  ([mlops ADR-0030](../../mlops/docs/decisions/0030-serve-models-published-to-blob.md)).
- **k3s workloads** are synced from Git by Argo CD
  ([ADR-0007](../decisions/0007-argocd-gitops-on-k3s.md)). A rebuilt cluster returns to the
  state recorded in the repository, and there is a
  [runbook for rebuilding k8s-01](../runbooks/credentials-and-k8s-01-rebuild.md#rebuilding-k8s-01).

**Missing.**
- Nothing watches the monitoring stack from outside, so an outage of `monitoring-01` alerts
  nobody. This is in the backlog.
- No restore drill is on a schedule.
- Odoo's database and n8n's data are not backed up. They hold demonstration data only.

## (d) Supply chain security

**In place.**
- **Lock files are committed:**
  - `uv.lock` for the Python projects;
  - `package-lock.json` for the Nexus frontend and the Credit desk;
  - `.terraform.lock.hcl` for the Terraform providers.
- **The secret scanner** is downloaded from the gitleaks release and checked against the
  release's published SHA-256, instead of running through a third-party action
  ([secret-scan.yml](../../.github/workflows/secret-scan.yml)).
- **The images of the metrics exporter, Odoo, its PostgreSQL and n8n,** and the base image of
  every Dockerfile, are pinned by digest
  ([azure-metrics-exporter.yaml](../../infrastructure/homelab/k3s/azure-metrics-exporter/azure-metrics-exporter.yaml),
  [odoo](../../infrastructure/homelab/k3s/odoo), [n8n](../../infrastructure/homelab/k3s/n8n),
  [Dockerfile](../../mlops/Dockerfile)). So are the images of the MLflow stack
  ([docker-compose.yml](../../infrastructure/homelab/mlflow/docker-compose.yml)), and the External Secrets
  Operator, whose chart is pinned by version
  ([external-secrets.yaml](../../infrastructure/homelab/k3s/argocd/apps/external-secrets.yaml)).
- **New dependency versions** are adopted only once they are at least two weeks old, so that a
  compromised or broken release has time to be noticed and pulled. uv and
  npm refuse a younger version, also for the packages that come with others
  ([ADR-0029](../decisions/0029-the-package-managers-apply-the-two-week-rule.md)). A security fix
  can go in sooner, as an exception the owner writes down.
- **Dependabot** proposes newer versions once a month for the packages and base images of the four
  applications and for the GitHub Actions. It waits two weeks after a release, and a person merges
  ([ADR-0028](../decisions/0028-dependabot-proposes-updates-once-a-month.md)).
- **The images the lab builds** are scanned by Grype for known vulnerabilities that have a fix, once a
  week and before each release. A critical one fails the run
  ([ADR-0030](../decisions/0030-scan-the-code-and-the-images-that-run.md)).
- **Suppliers.** Each external service is named with what it holds and how the lab reaches it:
  - Azure, GitHub, Tailscale, Cloudflare and Discord appear in the
    [credentials inventory](../runbooks/credentials-and-k8s-01-rebuild.md#inventory);
  - the ADRs record each service's role.
- **Azure Communication Services** sends the Credit desk's letters
  ([ADR-0018](../decisions/0018-credit-applications-from-a-crm-through-a-credit-desk.md)). It
  receives the mailbox address and the text of the letter, which names an invented applicant and
  the reasons for the decision. Its data location is set to Europe. Microsoft retires the service
  on 2028-09-30, so a system in production would need another supplier before then.

**Missing.**
- The images of Prometheus, Pushgateway, Grafana, cAdvisor and kube-state-metrics are pinned by
  tag, not by digest.
- Nothing proposes updates for the third-party images of the homelab or the Terraform providers.
- The third-party images of the homelab are not scanned for vulnerabilities.
- No SBOM is produced for the images built here.

## (e) Security in acquisition, development and maintenance

**In place.**
- **Pull requests and CI.** Changes reach `main` through a pull request. The CI runs the tests
  and linting for the AI layer, BankML, Nexus and the Desk, and the secret scan reads the whole Git
  history on every push and pull request.
- **No secrets in the repository.** `.env`, `config.local` and `*.tfvars` are ignored, and the
  secret scan is a required check.
- **Static analysis.** CodeQL analyses the Python, the TypeScript and the workflows on every pull
  request and once a week ([ADR-0030](../decisions/0030-scan-the-code-and-the-images-that-run.md)).
- **AI-specific controls:**
  - Model output is checked in code before anyone sees it: citations
    ([ADR-0012](../decisions/0012-retrieval-over-the-lab-documentation.md)), decision
    explanations ([mlops ADR-0029](../../mlops/docs/decisions/0029-plain-language-explanations.md))
    and the copilot's drafts
    ([ADR-0014](../decisions/0014-incident-copilot-with-its-own-tool-loop.md)).
  - The evaluation plants a prompt injection in the indexed documentation and checks that it is
    not followed ([ADR-0016](../decisions/0016-evaluate-the-ai-layer-with-checked-cases-in-mlflow.md),
    [fixture](../evaluation/injection-canary.md)).
- **Hardened containers.** The Nexus, metrics exporter, Credit desk, Odoo and n8n pods run as non-root, with a
  read-only root filesystem, all capabilities dropped and the RuntimeDefault seccomp profile.

**Missing.**
- There is no vulnerability disclosure policy (`SECURITY.md`).

## (f) Assessing the effectiveness of the measures

**In place.**
- **The AI layer** is evaluated on demand against cases checked in code, and the results are
  logged to MLflow ([ADR-0016](../decisions/0016-evaluate-the-ai-layer-with-checked-cases-in-mlflow.md)).
- **BankML** measures drift and production performance on a schedule, and alerts on both.
- **The alerts check the controls themselves:** one fires when a backup has not run and another
  when a scrape target is down.

**Missing.**
- No periodic review of this mapping or of the access granted to each identity is scheduled.

## (g) Cyber hygiene and training

**In place.**
- **Credential handling rules are written down and applied in every command:**
  - values are never printed;
  - values are compared by hash prefix;
  - values are moved machine to machine without passing through the screen.
- **What is learned is recorded:** each work session logs the concepts learned and the problems
  met.

**Missing.**
- There is no structured training. The lab has one operator, so this measure applies only in
  part.

## (h) Cryptography and encryption

**In place.**
- **Storage accounts** require TLS 1.2 or later.
- **Azure** encrypts storage, Key Vault and the AI services at rest by default.
- **Remote access** goes through Tailscale, which encrypts traffic between devices with
  WireGuard.
- **The homelab's only public endpoint**, MLflow, goes through a Cloudflare Tunnel gated by
  Cloudflare Access, so no port is open on the LAN. The BankML API on Azure Container Apps is
  public over HTTPS and requires a per-client key.

**Missing.**
- This repository does not set up encryption at rest for k3s Secrets.
- No written policy covers algorithms, key lengths or rotation intervals. Rotation steps exist
  for each credential, but no schedule.

## (i) Human resources security, access control and asset management

**In place.**
- **Identity instead of keys wherever the platform allows it:**
  - Foundry and AI Search have local authentication disabled and accept Entra ID only;
  - the BankML Container App writes to Blob with its managed identity
    ([ADR-0011](../decisions/0011-serving-writes-blob-with-its-managed-identity.md));
  - GitHub Actions deploys through OIDC with no client secret
    ([ADR-0010](../decisions/0010-github-actions-deploys-with-oidc.md));
  - k3s workloads reach Azure with workload identity federation
    ([ADR-0015](../decisions/0015-k3s-workloads-reach-azure-with-workload-identity.md)).
- **Least privilege:**
  - the metrics exporter has `Monitoring Reader` on the Foundry account only;
  - the External Secrets Operator can read the k3s vault, not write to it, and cannot read the
    BankML one;
  - the Tailscale OAuth client has `devices:core:read` only;
  - the Grafana token Nexus uses has the Viewer role;
  - n8n reads the CRM with a read-only role and a read-only key, and a NetworkPolicy limits what it
    can reach;
  - each BankML client has its own API key
    ([mlops ADR-0017](../../mlops/docs/decisions/0017-per-client-api-keys.md)).
- **Sign-in to the lab's applications** with Entra ID
  ([ADR-0022](../decisions/0022-sign-in-with-entra-id.md)):
  - an account alone gives no access. Entra ID refuses anyone without a role, and only the owner
    assigns roles, in Terraform;
  - duties are separate: a credit analyst decides loan applications and cannot open card payments,
    and a fraud analyst the other way round. Only an administrator runs the incident copilot,
    approves its messages and opens MLflow and Prometheus;
  - Nexus and the Credit desk verify the person's token on the server, on every request;
  - the reviewer recorded with a decision is the signed-in person and cannot be typed.
- **Network access.** A firewall on Proxmox admits the VPN to the three VMs, and between them only the
  ports they need from each other
  ([ADR-0021](../decisions/0021-vm-firewall-on-proxmox.md)).
- **Asset inventory.** Terraform describes the Azure footprint
  ([ADR-0009](../decisions/0009-terraform-imports-the-azure-footprint.md)), and the
  [credentials inventory](../runbooks/credentials-and-k8s-01-rebuild.md#inventory) lists every
  credential with where it is stored and where it comes from.

**Missing.**
- The direct ports of MLflow, Prometheus, the Pushgateway and the exporters have no sign-in, because
  machines use them. Any device on the VPN reaches them. All of its devices are the owner's, and its
  policy has to close these ports before anyone else joins.
- Grafana, Argo CD, Odoo, n8n and Proxmox keep accounts of their own, outside the shared sign-in.
- Long-lived keys remain: the storage account key on `docker-01`, and the keys in Key Vault that
  the k3s Secrets are created from. They are replaced by hand.
- The External Secrets Operator can read and change every Secret in the cluster, which makes it the
  most privileged workload after Argo CD.
- The two credentials entered in n8n are in its own encrypted store and have no copy.
- Human resources security does not apply to a one-person lab.

## (j) Multi-factor authentication and secured communications

**In place.**
- **MFA on the lab's sign-in.** The directory's security defaults require a second factor from every
  account. The analyst account had to register one before its first sign-in.
- **Management interfaces are never exposed to the internet.** Grafana, Argo CD, Nexus, Odoo, n8n, the
  Credit desk and SSH to the VMs are reached through the tailnet only, where access is tied to an
  identity ([network topology](../network/network-topology.md)). The Proxmox host's own web interface
  and SSH also answer on the local network, behind their logins.
- **Alerts and the copilot's messages** go to a private Discord channel through webhooks stored
  as Secrets.

**Missing.**
- MFA on the owner's GitHub, Tailscale and Cloudflare accounts is configured in those services and
  not recorded here.
- Odoo, n8n and Argo CD are served over plain HTTP. On the tailnet, WireGuard encrypts the connection.
- There is no secured emergency communication channel separate from the one the alerts use.

## Gaps, in the order they will be addressed

1. Make the BankML API cold-start with the homelab off (Task 8).
2. Write the dependency policy down and add automated vulnerability scanning for dependencies
   and images. Done on 2026-12-27 (ADR-0028, ADR-0029 and ADR-0030).
3. Add a `SECURITY.md` and an incident classification and reporting procedure with the Article
   23 deadlines.
4. Add an external watchdog for the monitoring stack (backlog).
