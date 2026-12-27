# AI Infrastructure Lab

Hybrid infrastructure for machine learning in production: a self-hosted Proxmox homelab for the
services worth running myself, and Azure for the managed ones. Everything here is deployed and
running, not mocked. Each design decision is recorded as an architecture decision record (ADR),
and known limitations are written down rather than left out.

![Nexus: a globe with the homelab in Portugal, Azure in Spain, a laptop connected over the VPN, and the outside services the lab uses](docs/images/nexus-globe.webp)

The images in this repository are of the running lab. The people in them are invented and the card
payments are simulated.

The lab contains five projects. Each one is documented on its own and can be read on its own.

| Project | What it is | What it demonstrates |
| --- | --- | --- |
| [BankML Platform](mlops/) | MLOps platform for banking ML, live on Azure | The full model lifecycle, from point-in-time-correct features to drift-triggered retraining, built so that a second domain plugs in without rewriting the core |
| [AI layer](ai-layer/) | Decision explanations, documentation search, an MCP server and an incident copilot, on Microsoft Foundry | Language models used with no keys, checked in code and evaluated on fixed cases, with a person approving what is sent |
| [Homelab](infrastructure/homelab/) | Proxmox host with three VMs, provisioned by Terraform | Infrastructure as code, Kubernetes, observability, and private networking on real hardware |
| [Nexus](nexus/) | One page for the whole lab: where it runs, what runs on it, and the way into each service | A full-stack application (FastAPI, React, three.js) that reads the same live sources as the monitoring stack |
| [Desk](credit-desk/) | Where analysts decide the loan applications and card payments that the models only estimate | A TypeScript and Next.js application that integrates Odoo, PostgreSQL, a model API, Azure email and n8n, with a person making every decision and one role per area |

## Architecture

```text
                      Tailscale mesh (WireGuard, nothing exposed publicly)
   MacBook ────────────────────────┬───────────────────────────────── iPhone
                                   │
   ┌───────────────────────────────┴─────────────────────────────────────────┐
   │ pve01: Proxmox VE (Terraform, cloud-init)                               │
   │                                                                         │
   │  k8s-01             docker-01                     monitoring-01         │
   │  k3s                MLflow + Postgres             Prometheus            │
   │  Nexus              BankML training               Grafana               │
   │  Credit desk        cAdvisor                      Pushgateway           │
   │  Odoo (CRM), n8n                                                        │
   │  kube-state-metrics                                                     │
   │                                                                         │
   │  node_exporter on every host  →  Prometheus  →  Grafana  →  Discord     │
   └────────────────────────────┬────────────────────────────────────────────┘
                                │ HTTPS, opened from the lab
   ┌────────────────────────────┴────────────────────────────────────────────┐
   │ Azure                                                                   │
   │  Container Apps: BankML serving API (image from GHCR)                   │
   │  Foundry: chat and embedding models                                     │
   │  AI Search: index of this repository's documentation                    │
   │  Blob Storage: DVC data, MLflow artifacts, the models the API serves,   │
   │    prediction log                                                       │
   │  Key Vault: secrets of the API and of the k3s cluster                   │
   │  Communication Services: the Credit desk's letters                      │
   └─────────────────────────────────────────────────────────────────────────┘

   GitHub Actions: lint and test pull requests · scan for secrets · build, push
   and deploy BankML serving · build and push the Nexus and Credit desk images
```

One homelab address is public: MLflow, through a Cloudflare Tunnel that admits only a service token.
Nothing in the lab uses it today.

The split between self-hosted and managed services is decided in
[ADR-0001](docs/decisions/0001-hybrid-infrastructure.md). The hardware and VM layout are in
[homelab-architecture.md](docs/architecture/homelab-architecture.md), and the network, including
what is still undecided, is in [network-topology.md](docs/network/network-topology.md).

## BankML Platform

A Credit Risk model, a WoE scorecard champion with a LightGBM challenger, is served from Azure
Container Apps. Every decision it returns carries SHAP-derived reason codes. The API reads its
models from Blob Storage and does not depend on the homelab. The platform covers:

- Point-in-time-correct feature construction, enforced by a leakage test
- Pandera data contracts at every pipeline boundary
- Experiment tracking and a model registry in a self-hosted MLflow
- An evaluation gate that decides promotion on its own merits
- Drift detection with Evidently, alerting through Prometheus, Grafana and Discord
- Retraining triggered by drift, which the gate can still refuse to promote

Fraud Detection was added afterwards as the portability test. All fraud-specific logic lives in
one config file, one feature module and one validation schema. The one change it forced in the
core, a third model type, is documented in [ROADMAP.md](mlops/ROADMAP.md) rather than hidden.
Thirty-one ADRs record the reasoning: [mlops/docs/decisions](mlops/docs/decisions/).

## AI layer

Four features use a language model on Microsoft Foundry: plain-language explanations of BankML's
decisions, answers from this repository's documentation with their sources, an MCP server that gives
Claude Code tools over the lab, and a copilot that diagnoses a firing alert.

![The Ask page of Nexus: an answer with a source number after each statement, and the sections it rests on](docs/images/nexus-ask.webp)

- **No keys.** Every caller signs in with its own Entra ID identity and the roles it needs.
- **Checked in code.** An answer with a statement that cites nothing is rejected, and so is an
  explanation that names a factor the model was not given.
- **Approved by a person.** The model cannot send anything.
- **Evaluated.** 28 fixed cases are scored in code and logged to MLflow, two of them prompt
  injections. A full run costs about 0.024 USD.

The architecture, the security model and the cost are in [ai-layer/README.md](ai-layer/).

## Homelab

A repurposed desktop runs Proxmox VE: Intel Core i5 (5th generation), 16 GB RAM, an SSD pool for
VM root disks and an HDD pool for bulk data. Terraform
([`bpg/proxmox`](https://registry.terraform.io/providers/bpg/proxmox/latest/docs)) and cloud-init
provision the three VMs. Prometheus scrapes every host and the hypervisor itself. Alert rules
cover unreachable targets, sustained CPU and memory pressure, full disks and failed pods, and
route to Discord.

The VMs admit the VPN and each other, and nothing else from the local network. The lab's applications
share one sign-in with Entra ID, with three roles that only the owner assigns
([ADR-0021](docs/decisions/0021-vm-firewall-on-proxmox.md),
[ADR-0022](docs/decisions/0022-sign-in-with-entra-id.md)).

Problems solved on this hardware, each documented with the exact error and the cause:

- A KVM-only guest kernel panic, isolated to the CPU's ACPI C-states and fixed with a kernel boot
  parameter applied to both GRUB configurations of a UEFI install
- A cloud-init override that silently dropped hostname and user provisioning
- Wake-on-LAN failing from macOS because of limited versus directed broadcast

## Nexus

One page for the whole lab. It opens on a globe that shows where the lab runs: the homelab in
Portugal, Azure in Spain, and the devices on the VPN, each of which appears within seconds of
connecting. The homelab opens into its three machines with their live load, and each machine into
its services. A Services page lists all 25 services with their status, their page and their README.
Other pages follow a case from its arrival to its decision, show the models with cases to try, show
the alerts with the incident copilot, and answer questions from the lab's documentation.

![The Decisions page of Nexus: the five steps of a loan application and how many wait at each](docs/images/nexus-decisions.webp)

A FastAPI backend combines Tailscale presence with Prometheus health, using the same PromQL as the
Grafana dashboards so the two never disagree. The frontend is React with three.js, and everything
in it can be reached as plain text and links. Nexus runs on the k3s cluster on `k8s-01`, deployed
from Kustomize manifests with images built by CI ([ADR-0003](docs/decisions/0003-nexus-on-k3s.md)).
Argo CD keeps the cluster in sync with `main`, so a release is a single commit
([ADR-0007](docs/decisions/0007-argocd-gitops-on-k3s.md)).
Details: [nexus/README.md](nexus/).

## Desk

Loan applications wait in Odoo, a self-hosted CRM. A credit analyst opens one in the Desk, gets
BankML's risk estimate with the reasons behind it, and grants or declines the credit. The decision
goes back to the CRM and the applicant gets a letter by email. The model never decides, and every
decision is stored with the model version and the name of the reviewer. n8n tells the analysts on
Discord when applications are waiting. The applicants are invented, on anonymised cases.

![A loan application in the Desk: the estimate, what moved it, and the letter with the analyst's decision](docs/images/desk-credit.webp)

Card payments that the fraud model stops wait in the same application, in an area that only fraud
analysts open. They release or block each one, and the decision is stored the same way. The payments
come from a simulator.

![A stopped card payment in the Desk: the card's last 30 days, the estimate and what moved it](docs/images/desk-fraud.webp)

The design is [ADR-0018](docs/decisions/0018-credit-applications-from-a-crm-through-a-credit-desk.md)
and [ADR-0026](docs/decisions/0026-one-desk-for-credit-and-fraud.md), and the demo is described in
[credit-desk/README.md](credit-desk/README.md).

## How the work is done

- **Decisions:** 61 ADRs across the lab and BankML, each written before or alongside the change
  it justifies.
- **CI/CD:** GitHub Actions lints and tests every pull request that touches BankML (43 pytest
  modules), and builds, pushes and deploys the image of the API. Others test the Desk and the AI layer
  on every pull request that touches them, and build the Nexus and Desk images.
- **Security checks:** gitleaks reads the whole Git history for secrets, CodeQL analyses the code, and
  Grype scans the images that run
  ([ADR-0030](docs/decisions/0030-scan-the-code-and-the-images-that-run.md)).
- **Commits:** small, one logical change each, with plain imperative messages.
- **Learning log:** every working session is recorded with the problems hit, the exact error
  messages, and why each fix worked. A one-way sync (`scripts/sync_notion.py`) publishes project
  state from this repository to that log, never the reverse.

## Known limitations

- The homelab is a single consumer machine with no RAID. Nothing irreplaceable lives only on it:
  BankML's data remote and model artifacts are on Azure, and the MLflow registry is dumped there
  daily ([ADR-0004](docs/decisions/0004-mlflow-registry-backups.md)). Terraform state is in a
  versioned Azure account ([ADR-0005](docs/decisions/0005-terraform-state-in-azure.md)).
  Grafana's alerting is provisioned from files, so its database holds nothing that cannot be
  rebuilt ([ADR-0006](docs/decisions/0006-grafana-notifications-as-code.md)). The values
  of the cluster's Secrets are in Azure Key Vault
  ([ADR-0019](docs/decisions/0019-k3s-secrets-from-key-vault-with-external-secrets.md)).
- The CRM is not backed up. It holds invented applications, which a script creates again.
- The KVM boot-parameter fix reduces the guest panic rate rather than eliminating it. An
  occasional VM still needs one restart after a fresh host boot.
- The LAN has no static addressing plan, no firewall rules beyond "nothing exposed publicly", and
  no VLAN segmentation. All three are recorded as open in network-topology.md.
- BankML's data is a static public dataset (Home Credit, and Sparkov for fraud), so there is no
  live ingestion. Drift is tested by injecting it.
