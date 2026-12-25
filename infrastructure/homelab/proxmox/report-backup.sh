#!/bin/sh
# /usr/local/sbin/report-backup.sh on pve01, run by vzdump at every step of a backup (`script:` in
# /etc/vzdump.conf). When the copy of a VM is complete it tells the Pushgateway, so the alert "Backup
# has not succeeded recently" covers the VMs too (docs/decisions/0023).
#
# Arguments: phase, mode, VM id. vzdump passes the VM's name and the file in HOSTNAME and TARGET, and
# clears the rest of the environment.
PATH=/usr/sbin:/usr/bin:/sbin:/bin

[ "$1" = "backup-end" ] || exit 0

size=$(stat -c %s "$TARGET" 2>/dev/null || echo 0)
# An empty or missing file is not a backup: say nothing, and the alert will.
[ "$size" -gt 0 ] || exit 0

curl --fail --silent --show-error --max-time 10 --retry 3 --data-binary @- \
  "http://monitoring-01:9091/metrics/job/backup/target/$HOSTNAME" <<METRICS || true
# TYPE backup_last_success_timestamp_seconds gauge
backup_last_success_timestamp_seconds $(date +%s)
# TYPE backup_size_bytes gauge
backup_size_bytes $size
METRICS

# vzdump counts a hook that fails as a failed backup. The copy exists, whatever happened here.
exit 0
