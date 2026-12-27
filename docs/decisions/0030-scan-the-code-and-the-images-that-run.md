# ADR-0030: Scan the code with CodeQL and the images that run with Grype

**Status:** Accepted
**Date:** 2026-12-27

## Context

Two checks look for security problems today. gitleaks reads the Git history for secrets, and
Dependabot's alerts compare the lock files with the published advisories
([ADR-0028](0028-dependabot-proposes-updates-once-a-month.md)).

Neither looks at two things the lab depends on:

- **The code itself.** The linters look for style and common mistakes, not for a request that
  reaches a file path or a query.
- **The base images.** Each image brings a Linux distribution with packages of its own. No lock file
  names them, so no alert covers them. An image can also gain a known vulnerability without changing,
  when one is published.

The NIS2 mapping lists both as missing
([sections (d) and (e)](../security/nis2-control-mapping.md)).

## Decision

1. **CodeQL analyses the code** (`.github/workflows/codeql.yml`): Python, TypeScript and the
   workflows themselves. It runs on every pull request, on `main` and once a week.
2. **Grype scans the five images the lab builds, at the tags that run**
   (`.github/workflows/image-scan.yml`). The tags come from the Kubernetes manifests. The BankML
   API's comes from the last merge that deployed it.
3. **A release is scanned before it runs.** A release is a pull request that changes a tag, so the
   scan runs there. It also runs once a week, for what was published since.
4. **Only a vulnerability that has a fix is reported,** and only a critical one fails the run.
5. **The findings go to the repository's Security tab,** which is not public. The log of a run is, so
   it shows only how many there are.
6. **Grype is downloaded from its release and checked against a fixed SHA-256,** as gitleaks is.

## Alternatives considered

**Trivy for the images.**
- It is the best-known scanner, and it also reads Terraform and Kubernetes files.
- It lost because of March 2026, when an attacker published a malicious release and moved almost
  every tag of its GitHub Action to code that stole credentials
  ([GHSA-69fq-xp46-6x23](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)).
  A fixed checksum would have protected this lab, and the project has published clean releases since.
  Grype does what is needed here without that history.

**CodeQL's default setup, switched on in the repository's settings.**
- It needs no file and GitHub maintains it.
- It lost because the configuration would not be in the repository, where the rest is.

**Scan in the workflows that build the images, before the push.**
- A bad image would never reach the registry.
- It lost because it finds only what was known on the day of the build. A scan of what runs covers
  that day and every later one.

**Fail on high severity as well.**
- More would be fixed sooner.
- It lost for now. The fix is often a new base image, and that waits two weeks
  ([ADR-0028](0028-dependabot-proposes-updates-once-a-month.md)), so releases would stop for reasons
  they cannot solve. The findings are still in the Security tab.

## Consequences

- A critical vulnerability published about a base image turns the next release red until the image is
  updated. The owner can still merge, and decides whether to.
- A vulnerability without a fix is not reported by the scan. Dependabot's alerts still show those in
  the packages of a lock file.
- The same package can appear twice, once from its lock file and once from the image.
- The third-party images, such as Odoo, n8n and Grafana, are not scanned.
- Grype's version is updated by hand, with its checksum. Its database of vulnerabilities is
  downloaded on each run.
