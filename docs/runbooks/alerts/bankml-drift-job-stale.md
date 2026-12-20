# Runbook: BankML drift job has not run recently

**Alert:** `bankml-drift-job-stale`, severity info, in
`infrastructure/homelab/monitoring/grafana/provisioning/alerting/drift.yaml`.
**Fires when:** a domain's last successful drift run pushed its timestamp more than 2 days ago,
for 5 minutes, or no timestamp exists at all (no data counts as alerting on purpose).
**Fired** once by 2026-12-21.

## What it means

Nothing is watching that domain for drift. The drift CronJobs on `k8s-01` (`drift-credit` at
06:00, `drift-fraud` at 07:00) push `bankml_drift_last_run_timestamp_seconds` to the Pushgateway
on `monitoring-01` (`http://192.168.1.136:9091`) after every run. A run with too little traffic to
compare (fewer than 500 predictions in the window) still pushes a heartbeat, so this alert means
the job did not run or did not reach the Pushgateway, not that traffic was low.

## First checks

From the Mac:

```bash
ssh k8s-01
```

On `k8s-01`:

```bash
sudo k3s kubectl -n bankml get cronjob drift-credit drift-fraud
sudo k3s kubectl -n bankml get jobs --sort-by=.metadata.creationTimestamp | tail -6
```

- **`SUSPEND` is `True`:** someone paused it. Resume it in Git (`mlops/deploy/k8s`), since Argo CD
  owns the CronJob.
- **Recent jobs failed:** read the last one's log.

  ```bash
  sudo k3s kubectl -n bankml logs job/<job name> --tail=50
  ```

  A failed pod also fires `homelab-k3s-pod-not-running`; see
  [that runbook](homelab-k3s-pod-not-running.md).
- **Jobs succeed but the alert stays:** the push did not land. Check the Pushgateway from
  `k8s-01` with `curl -s http://192.168.1.136:9091/metrics | grep bankml_drift_last_run`.

## Common causes

- **MLflow unreachable.** The job loads the production model's reference from MLflow on
  `docker-01` (`http://192.168.1.115:5000`). If `docker-01` or the MLflow container is down, the
  job fails. Fix MLflow first; see [homelab-target-down](homelab-target-down.md) for the host.
- **Missing storage credential.** The job reads the prediction log from Blob with the
  `bankml/azure-storage` Secret. After a key rotation that skipped it, the job fails to
  authenticate; see `docs/runbooks/credentials-and-k8s-01-rebuild.md`.
- **`k8s-01` was off at the scheduled time.** The CronJob starts a missed run when the node comes
  back the same morning (`startingDeadlineSeconds`), but not after several days off.

## Run it now

On `k8s-01`:

```bash
sudo k3s kubectl -n bankml create job drift-manual --from=cronjob/drift-credit
sudo k3s kubectl -n bankml wait --for=condition=complete job/drift-manual --timeout=600s
sudo k3s kubectl -n bankml logs job/drift-manual --tail=20
sudo k3s kubectl -n bankml delete job drift-manual
```

## Resolved when

A run succeeds and pushes a fresh timestamp. The alert returns to Normal within a few minutes.
