# ADR-0031: One image for the API and one for the daily jobs

**Status:** Accepted
**Date:** 2026-12-26

## Context

The API scales to zero, so Azure pulls its image at almost every start. The image is 621 MB
compressed, and 556 MB of that are Python packages.

- **The pull is most of the wait, and it varies.** In the 25 pulls before this one it took between
  24 and 38 seconds, and twice about two minutes. On 2026-12-26 it took 391 seconds, and the API
  answered seven minutes after it was asked. The Desk gives up after five.
- **Most packages are not for the API.** It imports about 100 of the 273. The others train models,
  version data, run flows and detect drift: DVC, Prefect, Evidently, the full MLflow and what they
  bring.
- **A saved model can need a package the API never imports.** pandas keeps text in PyArrow where it
  is installed, so a model saved by training does not open without it.
- **The same image runs the daily jobs on k3s,** and those do need Evidently and the full MLflow.

## Decision

1. **`dependencies` in `pyproject.toml` is what the API needs,** with `mlflow-skinny` in place of
   `mlflow`. Everything else is in a group named `training`, which `uv sync` installs by default, so
   nothing changes for training or development.
2. **One Dockerfile builds two images.** `bankml-serving` holds the API and its packages.
   `bankml-jobs` holds everything, as the only image did until now.
3. **The API's tests run twice in CI:** once with everything installed, and once with the packages of
   its image alone. The first run trains and saves a real scorecard and a real LightGBM model, and
   the second opens and asks those same two. PyArrow was found that way, and stays in the API's image.
4. **A pull request builds both images and starts each one,** so a broken Dockerfile is found before
   the merge.

By the package sizes in `uv.lock`, the API's image should be about two thirds of what it was.

## Alternatives considered

**One replica always on.**
- Nobody would wait for a start, and the image could stay as it is.
- It lost as the everyday setting because it costs about 16 USD a month, against a budget of 10 EUR
  (ADR-0030). It is still what the day of the demo uses.

**Keep one image, and install Evidently when a job starts.**
- There would be a single image to build.
- It lost because every job would then depend on PyPI at the hour it runs, with packages that were
  not in the image CI tested.

**Replace the scorecard library in the API.**
- optbinning brings solvers it uses to fit bins and not to apply them, about 100 MB. A small function
  could apply the bins.
- It lost because the API would score with other code than training did, which is what ADR-0006
  exists to prevent.

**A registry in the same Azure region.**
- The pull would be short and would not depend on GitHub.
- It lost because the subscription does not allow Azure Container Registry (ADR-0010).

## Consequences

- **A start is shorter, and a slow pull is still possible.** A smaller image takes less of a bad day,
  and does not prevent one.
- **A new import in the API needs its package in `dependencies`.** If it is only in `training`, the
  second test run fails.
- **There are two images to release.** The API's rolls out on merge, as before. The jobs' changes when
  a commit changes its tag in `deploy/k8s/kustomization.yaml`.
- **The API can no longer open a local MLflow registry.** It never did in production (ADR-0030).
