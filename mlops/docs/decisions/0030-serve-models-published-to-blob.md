# ADR-0030: The API serves models published to Blob, not read from MLflow

**Status:** Accepted
**Date:** 2026-12-23

## Context

When it starts, the API asks MLflow which version of each model has the `production` alias, reads
that run's threshold and model type, and downloads the model. MLflow runs on `docker-01`. The API
scales to zero after five minutes without requests, so it starts many times a day. **While the
homelab is off, or its internet connection is down, it cannot start.** Task 8 of the
[AI layer roadmap](../../../docs/roadmap/ai-layer.md) asks for a decision and an explanation from a
cold API with the homelab off.

Everything else the API needs is already in Azure: Key Vault, Foundry, and the Blob containers it
writes predictions and explanations to.

Measured on 2026-12-23:

- **The production models are small.** The credit scorecard is 48 KB and the fraud model 355 KB.
- **MLflow keeps the files in Blob already.** Only the registry, which says what is in production,
  is on `docker-01`.
- **Both load from a folder,** with no MLflow server to answer.
- **A cold start takes about a minute.** For the replica of 18:47 UTC, in seconds:

  | Step | Time |
  | --- | --- |
  | Schedule the replica | 2 |
  | Pull the image, 940 MB compressed | 28 |
  | Create the container | 7 |
  | Import the Python packages | 13 |
  | Load the two models | 6 |

So where the models come from decides whether the API starts. It is not what makes it slow.

## Decision

1. **Promotion publishes the model.** `bankml.registry.promote` copies the version to a new Blob
   container, `serving-models`, under `<domain>/<version>/`: the model's files, and a
   `serving.json` with the version, run, model type, threshold, category levels and the SHA-256 of
   each file.
2. **`<domain>/production.json` names the version to serve,** and is written last. If publishing
   fails halfway, the API keeps serving the version it had. A separate command publishes again
   whatever `production` points to, which also covers a rollback.
3. **MLflow stays the registry.** The gate, the aliases and the promotion rules (ADR-0019) do not
   change. The container holds a copy of the result, never a second place to decide.
4. **The API reads that container only,** with its managed identity and `Storage Blob Data Reader`
   on it. It checks every hash before it loads a model. There is no fallback to MLflow: one path,
   used at every start, is a path known to work.
5. **The API loses its access to MLflow:** the tracking URL and the two Cloudflare Access values
   leave the Container App.

Two things are done with it, and are not part of the decision. The image is made smaller, because
its Dockerfile stores the Python environment twice. And one replica is kept running on the day of
the demo, so that nobody waits for a cold start.

## Alternatives considered

**The models inside the image.**
- The API would depend on nothing but its image, and each image would hold a known model.
- It lost because every promotion and rollback would need a new image and a deploy, when today it is
  one command. The build would also need credentials for MLflow, and the image is public, so the
  models would be too.

**One replica always on.**
- It needs no code, and there would be no cold starts.
- It lost because it hides the problem: any restart, deploy or move to another node with the homelab
  off still fails. It would also cost about 0.52 USD a day while idle, or 16 USD a month, against a
  budget of 10 EUR.

**MLflow first, and Blob when it does not answer.**
- The API would always see the newest alias.
- It lost because the fallback would run only during an outage, which is the worst time to find
  that it does not work. Every start would also wait for MLflow's timeout first.

**Moving the MLflow server to Azure.**
- Nothing in the API would change.
- It lost because it needs a server and a database that are always on, for a registry that is
  written to a few times a month (ADR-0013).

## Consequences

- **The API starts without the homelab.** Nexus and the Credit desk still need it: they run on
  `k8s-01`.
- **Production is recorded in two places.** If a publish fails, MLflow names the new version and the
  API serves the old one. The command fails with an error, and the health check of Task 8 compares
  the two.
- **The API holds two secrets fewer,** and the registry can be upgraded or restarted without
  touching it.
- **Whoever can write to the container can run code in the API,** because a model is a Python
  pickle. The hashes catch an incomplete copy, not an attacker. Today, the holders of the storage
  account key can already do the same through MLflow's own container.
- **A promoted model reaches the API at its next start,** as today.
