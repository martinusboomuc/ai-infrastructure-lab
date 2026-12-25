# A daily copy of the three VMs, from the SSD they run on to the hard disk
# (docs/decisions/0023-daily-vm-backups-on-the-hard-disk.md). The storage has to accept backups
# first: README.md, "Backups".
resource "proxmox_backup_job" "vms" {
  id       = "vms-daily"
  schedule = "02:00" # Lisbon time. Before the MLflow dump at 03:30 and the BankML jobs from 05:00.
  storage  = var.hdd_datastore_id
  vmid     = sort([for vm in local.vms : tostring(vm.vm_id)])

  # The VMs keep running. The guest agent makes each one write its files out first.
  mode     = "snapshot"
  compress = "zstd"

  # While a block is waiting to be copied, a VM that changes it would have to wait for the hard
  # disk. With fleecing the old block goes to the SSD instead, and the VM carries on.
  fleecing = {
    enabled = true
    storage = var.ssd_datastore_id
  }

  prune_backups = {
    keep-daily  = "7"
    keep-weekly = "4"
  }

  # The server does not come back by itself after a power cut. A backup missed that way runs as soon
  # as it is on again.
  repeat_missed  = true
  notes_template = "{{guestname}}"
}
