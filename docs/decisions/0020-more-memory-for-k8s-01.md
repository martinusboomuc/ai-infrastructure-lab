# ADR-0020: Give k8s-01 5 GB of memory

**Status:** Accepted
**Date:** 2026-12-23

## Context

ADR-0002 gave `k8s-01` 4 GB. Since then the cluster has gained Argo CD, the Nexus copilot, Odoo
with PostgreSQL, the Credit desk, n8n and the External Secrets Operator. Measured on 2026-12-23:

- **Without a BankML job running,** about 800 MB is available. The day before, without n8n and the
  operator, it was about 1.2 GB.
- **While `drift-credit` ran,** it fell to 320 MB. ADR-0019 asks for at least 500 MB. That condition
  had been checked with no job running.
- **`drift-fraud` is larger.** It peaked at 849 MB when measured on `docker-01`, and it runs every
  day at 07:00.

The VM has no swap. When memory runs out, the kernel ends the process with the highest score. That
is n8n or Argo CD's controller, not the job that used the memory.

The Proxmox host has 16 GB. The VMs have 10 GB of it, and 3.7 GB is available, with a low of 2.8 GB
in the last 30 days.

## Decision

`k8s-01` gets 5 GB (5120 MB). The other two VMs keep what they have. This changes one number in the
table of ADR-0002; the rest of that decision stands.

Terraform applies it, and the VM restarts once.

## Alternatives considered

**6 GB.**
- It would leave room for more workloads.
- It lost because the host would keep under 2 GB, with a low near 800 MB, and Proxmox needs memory
  of its own for backups and disk cache.

**Swap on `k8s-01`,** which `docker-01` has.
- It costs no memory on the host and needs no restart.
- It lost because the kubelet does not start with swap on unless it is configured to, and the API
  server and its datastore share this VM. Under pressure, all of them would slow down together.

**Suspending `drift-fraud`, or moving the BankML jobs to `docker-01`.**
- Nothing would have to restart.
- Suspending it lost because the fraud model would go without its daily check. Moving the jobs lost
  because `docker-01` has as little memory available, and Argo CD would no longer manage them.

**Removing the External Secrets Operator,** the fallback in ADR-0019.
- It lost because the operator uses about 60 MB. The shortage would remain.

## Consequences

- **The largest job fits.** About 1.8 GB should be available without a job, and about 1 GB while
  `drift-fraud` runs. To be measured after the change.
- **The host has about 2.7 GB left.** That is the last change of this kind on this hardware: the
  next large workload needs something else to leave, or the replacement machine.
- **The restart takes Nexus, Odoo, the Credit desk and n8n down for a few minutes.**
- **The condition of ADR-0019 is checked during a job from now on,** not only at rest.
