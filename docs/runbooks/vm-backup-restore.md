# VMs: backups and restore

Why backups work this way is in
[ADR-0023](../decisions/0023-daily-vm-backups-on-the-hard-disk.md). Proxmox copies the three VMs from
the SSD to the hard disk every day at 02:00. It keeps seven daily and four weekly copies.

Every command here runs from the Mac, with Tailscale on.

## Setting it up

Once per host, before `terraform apply`. The first command lets the storage hold backups, and makes
Proxmox check that the disk is mounted: without that check, a disk that failed to mount would send
the copies to the SSD. The second closes the folder to everyone but root, because the copies hold the
secrets of the VMs. The other two install the hook that reports each copy. Terraform cannot set the
hook, because Proxmox accepts it from root only and not from an API token.

```bash
cd infrastructure/homelab
ssh pve01 'pvesm set hdd-storage --content images,iso,backup --is_mountpoint yes'
ssh pve01 'install -d -m 700 /mnt/hdd-storage/dump'
ssh pve01 'cat > /usr/local/sbin/report-backup.sh && chmod 755 /usr/local/sbin/report-backup.sh' < proxmox/report-backup.sh
ssh pve01 'grep -q "^script:" /etc/vzdump.conf || echo "script: /usr/local/sbin/report-backup.sh" >> /etc/vzdump.conf'
```

## Checking that backups run

The Grafana alert "Backup has not succeeded recently" fires when the last copy of any VM is more than
36 hours old. To look by hand:

```bash
ssh pve01 'pvesm list hdd-storage --content backup'
ssh pve01 'pvesh get /nodes/$(hostname)/tasks --typefilter vzdump --limit 5'
```

To take a copy now, open Proxmox, Datacenter, Backup, select the job and choose Run now.

## Testing a restore

This restores `monitoring-01`, the smallest, as a new VM with the id 9003 and its network cable
unplugged, so it cannot answer in place of the real one. It needs 1 GB of memory on the host.

The copy is restored to the hard disk and not to `local-lvm`. The three VMs run from the SSD, and a
restore writes to it faster than it can keep up with.

```bash
ssh pve01 'qmrestore $(ls -t /mnt/hdd-storage/dump/vzdump-qemu-8003-*.vma.zst | head -1) 9003 --storage hdd-storage --unique'
ssh pve01 'qm set 9003 --name restore-test --memory 1024 --onboot 0 --net0 "$(qm config 9003 | sed -n "s/^net0: //p"),link_down=1"'
ssh pve01 'qm start 9003'
```

Give it three minutes: without a network it starts slowly. The answer must list Prometheus' and Grafana's containers:

```bash
ssh pve01 'qm guest exec 9003 -- docker ps --format "{{.Names}} {{.Status}}"'
```

Then remove the test VM. Check the id: this deletes a VM and its disks.

```bash
ssh pve01 'qm stop 9003 && qm config 9003 | grep name && qm destroy 9003'
```

The first test was on 25 December 2026, with that morning's copy. Prometheus, Grafana and the
Pushgateway started by themselves, and the last measurement was from 02:06 UTC, when the copy was
made. That test restored to the SSD: it took five minutes, the VMs waited for the disk, and Grafana
sent false alerts from 11 rules because it could not read its own database.

## Restoring a VM for real

The other VMs are slow while this runs, and Grafana may send alerts that are not true. They stop when
the restore ends.

1. If the VM still exists, stop it: `ssh pve01 'qm stop 8001'`. The ids are 8001 for `k8s-01`, 8002
   for `docker-01` and 8003 for `monitoring-01`.
2. List the copies and choose one: `ssh pve01 'ls -lh /mnt/hdd-storage/dump/*8001*.zst'`.
3. Restore over the same id. `--force` replaces the VM's current disks, so whatever was written after
   the copy is lost:
   `ssh pve01 'qmrestore /mnt/hdd-storage/dump/<file> 8001 --storage local-lvm --force'`.
4. Start it: `ssh pve01 'qm start 8001'`.
5. Run `terraform plan`. It must not propose to replace the VM.

If the SSD itself failed, Proxmox has to be installed again first. The hard disk is then mounted at
`/mnt/hdd-storage` and added as a storage, and the steps above bring each VM back.

`docker-01` returns with MLflow's database as it was at 02:00. A newer copy may be in Azure:
[MLflow registry: backups and restore](mlflow-backup-restore.md).
