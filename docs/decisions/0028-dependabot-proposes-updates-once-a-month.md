# ADR-0028: Dependabot proposes updates once a month, two weeks after a release

**Status:** Accepted; points 2 and 3 superseded in part by [ADR-0029](0029-the-package-managers-apply-the-two-week-rule.md)
**Date:** 2026-12-27

## Context

Every dependency of the lab is pinned: Python and npm packages by a lock file, and the base image of
every Dockerfile by digest. A build is repeatable that way, and it also stops receiving fixes. Until
now nothing said when a newer version existed, so an update depended on somebody looking.

The lab adopts a version only once it is at least two weeks old, so that a compromised or broken
release has time to be noticed. The rule was followed but written down only for Argo CD
([ADR-0007](0007-argocd-gitops-on-k3s.md)).

Pull requests that touched Nexus ran no tests. They ran only after the merge, in the workflow that
builds its images.

## Decision

1. **Dependabot opens the pull requests,** configured in `.github/dependabot.yml`. It covers the npm
   and Python packages of the four applications, their base images, and the GitHub Actions.
2. **A version waits 14 days** (`cooldown`) before it is proposed. This is the two-week rule for
   every dependency Dependabot covers.
3. **A security fix does not wait.** Dependabot proposes it as soon as an advisory names a version in
   use. The owner decides whether it goes in before the two weeks.
4. **At most five pull requests a month,** one for each group: the actions, the npm packages, the
   Python packages of Nexus and the AI layer, those of BankML, and the base images.
5. **Major versions are not proposed,** except for GitHub Actions, which are named by major version
   only. A major version is a migration and is planned as one.
6. **What a saved model needs stays as it is:** scikit-learn, LightGBM, OptBinning and PyArrow change
   together with a newly trained model. MLflow's client changes together with its server.
7. **Nothing merges by itself.** The owner reads and merges each one.
8. **A pull request that touches Nexus now runs its tests** and builds and starts both images
   (`.github/workflows/nexus-ci.yml`), as those of BankML and the Desk already did.

## Alternatives considered

**Renovate.**
- It has more options, and could also update the MLflow stack's two PostgreSQL references together.
- It lost because it is another application with write access to the repository. Dependabot is part
  of GitHub, which already holds the code.

**Merging by itself when the checks pass.**
- Patches would arrive without any work.
- It lost because a merge that touches `mlops/` deploys the BankML API. The checks also do not cover
  everything: they do not open the models in production, or run the workflows that deploy.

**Every week, one pull request for each package.**
- A failure would name its package at once.
- It lost because one person reviews them, and the pull requests would pile up until nobody read
  them.

**The homelab's third-party images and the Terraform providers as well.**
- They need fixes as much as the rest.
- They lost for now because no check tests them in a pull request, and Argo CD applies a merged
  manifest to the cluster within minutes. Dependabot's documentation also lists Terraform up to
  1.15, and the lab uses 1.16.

## Consequences

- A group fails as a whole. When one package breaks the tests, the others wait until it is excluded
  or fixed.
- Odoo, n8n, PostgreSQL, the monitoring images and the Terraform providers are still checked by hand.
- The workflows that deploy run only after a merge, so a new version of an action used there is first
  tried on `main`.
- Dependabot's alerts and security updates are switched on in the repository's settings, not in a
  file.
