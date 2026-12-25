# ADR-0023: Back up the three VMs daily to the server's hard disk

**Status:** Accepted
**Date:** 2026-12-25

## Context

The three VMs live on one SSD. Only MLflow's database is copied anywhere (ADR-0004). If the SSD
failed, Terraform and Argo CD would bring back the VMs and the workloads, and these would be lost:

- Odoo's database, with the credit applications and the decisions;
- n8n's accounts and history, while its workflow is in the repository;
- everything on the VMs that was installed or configured by hand;
- 30 days of metrics, and what was changed in Grafana by hand.

The server also has a hard disk of 1 TB, put there for bulky data (ADR-0002). It is empty. The disk
that ADR-0002 meant for Prometheus was created on it and never mounted.

The VMs use about 63 GB of the SSD in total. The host has about 3 GB of memory free.

## Decision

1. **Proxmox backs up the three VMs every day at 02:00, to the hard disk.** The job is in Terraform
   (`infrastructure/homelab/backup.tf`).
2. **The VMs keep running.** The guest agent has each one write its files out before the copy starts.
   A database is copied as after a power cut, which PostgreSQL recovers from by itself.
3. **The SSD absorbs the difference in speed.** With Proxmox's fleecing, a VM that writes during the
   backup never waits for the hard disk.
4. **Seven daily and four weekly copies are kept.** At a worst case of 63 GB each, with no
   compression, that is 693 GB of the 916.
5. **A missing backup alerts.** A hook on the host pushes the time of each VM's last good copy to the
   Pushgateway. The rule from ADR-0004 already reads that metric for every target, and tells Discord
   when one is more than 36 hours old.
6. **A restore is tested before this counts as done,** following
   [the runbook](../runbooks/vm-backup-restore.md).

## Alternatives considered

**Copy the VMs to Azure Blob.**
- It would survive the loss of the whole server, which this does not.
- It lost on size. Eleven copies of three VMs are hundreds of gigabytes, sent every night over a home
  connection and paid from a student credit. A small copy of Odoo's and n8n's databases would fit,
  as MLflow's does, and can be added without changing this.

**Proxmox Backup Server.**
- It stores only what changed, and checks its copies.
- It lost because it is one more server to run and update, on a host with 3 GB of memory free. The
  hard disk holds the plain copies without it.

**Dump each database from inside its VM.**
- The copies would be small and each would be consistent for its application.
- It lost as the first step because it leaves out everything installed by hand, and every new service
  would need its own script. MLflow keeps its own dump.

## Consequences

- The failure of the SSD now costs at most one day.
- **The copies are in the same machine.** A fire, a theft or a power surge that takes the server
  takes them too. MLflow's database is the only one with a copy elsewhere.
- **The hard disk is not new.** It reports itself healthy, with 8 sectors already replaced after 6,130
  hours. If it fails the VMs are not affected, except the unused disk of `monitoring-01`, and the
  alert fires.
- The copies hold every secret on the VMs, as the SSD does. Neither disk is encrypted. The folder is
  closed to every user of the host except root.
- The hard disk now has a purpose, so moving Prometheus to it, as ADR-0002 decided, stays open.
