# ADR-0024: Measure PostgreSQL through an exporter whose user can read no table

**Status:** Accepted
**Date:** 2026-12-25

## Context

MLflow keeps its experiments and model versions in a PostgreSQL database on `docker-01`. The lab
knows that the container runs and how much memory it uses. It does not know the size of the database,
how many connections are open, or whether reads are served from memory.

Nexus is getting a page for PostgreSQL, as it has for Docker and k3s. Those two read from Prometheus,
so Nexus holds no access to what they show.

The database has one user, its owner, whose password is in MLflow's `.env`.

## Decision

1. **`postgres_exporter` runs in MLflow's Compose stack** and Prometheus reads it once a minute.
   Nexus reads Prometheus.
2. **It signs in as its own user, `metrics`,** which has PostgreSQL's built-in role
   `pg_read_all_stats` and nothing else. It sees sizes and counters. A read of a table is refused.
3. **The password is generated on `docker-01`** by a script that writes it to `.env` and never shows
   it.
4. **The exporter has no sign-in, so its port is closed to people.** It listens on the local
   network's address, where the firewall (ADR-0021) admits only `monitoring-01`.

## Alternatives considered

**Nexus asks the database.**
- It needs no new container.
- It lost because Nexus would hold a database password and need a way through the firewall, and
  Prometheus would have no history of the numbers. The other pages of this kind hold no access.

**The exporter signs in as the owner.**
- The password already exists.
- It lost because the exporter would then be able to read and delete every run and model version.

**`pg_monitor`, the wider built-in role most guides use.**
- It adds the write-ahead log's files and every setting.
- It lost because nothing here reads those.

**A script that sends a few numbers to the Pushgateway, as the backup does.**
- It opens no port.
- It lost because the numbers would stay on the Pushgateway after the database stopped, and look
  alive. From an exporter they stop with it.

## Consequences

- A stopped exporter fires the existing alert for a target that is down. A stopped database does not,
  because the exporter still answers. Nexus shows it, from the state of its container.
- One more container to update on `docker-01`, limited to 64 MB of memory.
- **Row counts are not shown.** PostgreSQL's statistics have them only as an estimate, which starts
  again from zero after a crash. Exact counts would need a user that can read the tables.
- Query texts are not collected. They can contain values.
- Odoo's database, inside the cluster, is still not measured.
