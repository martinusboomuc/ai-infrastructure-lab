# ADR-0029: The package managers apply the two-week rule

**Status:** Accepted
**Date:** 2026-12-27

## Context

[ADR-0028](0028-dependabot-proposes-updates-once-a-month.md) says that Dependabot's `cooldown` is the
two-week rule for every dependency it covers. That is wrong. `cooldown` holds back only the packages
an application names itself. The packages those bring with them are not checked, which is a known gap
in Dependabot for Python
([dependabot-core 16854](https://github.com/dependabot/dependabot-core/issues/16854)) and for npm
([16492](https://github.com/dependabot/dependabot-core/issues/16492)).

It showed in the first pull request for BankML. The packages it named were 15 days old or more, and
it brought `pydocket` at 6 days, OpenTelemetry at 10 and `redis` at 13. An attack through a package
nobody chose directly is one the rule is meant to give time to notice.

The lab had broken its own rule by hand as well: BankML's lock file held `jiter` 0.21.0, 10 days old.

## Decision

1. **The package managers refuse a version younger than 14 days,** whoever asks for it: `exclude-newer`
   in the `[tool.uv]` section of the three Python projects, and `min-release-age` in the `.npmrc` of
   the two npm projects. Both cover the packages that come with others.
2. **Dependabot keeps its `cooldown`,** so that it does not propose what the package manager would then
   refuse. It is still the only check for base images and GitHub Actions.
3. **A security fix younger than two weeks needs an exception,** written in the same file by the owner:
   `exclude-newer-package` for uv, `min-release-age-exclude` for npm. This replaces point 3 of
   ADR-0028.
4. **`jiter` goes back to 0.19.0,** the newest version the rule allows.

## Alternatives considered

**A check in CI that reads the date of every package in the lock files.**
- It would cover any tool that writes a lock file, and fail with the name of the package.
- It lost because it says no after the work is done, and it would be code to maintain for what both
  package managers already do.

**Waiting for Dependabot to close the gap.**
- Nothing to change here.
- It lost because the requests are open with no date, and because the rule also has to hold for a
  lock file updated by hand.

**Reading the dates in each pull request.**
- It is how the gap was found.
- It lost because it depends on somebody remembering, for hundreds of packages.

## Consequences

- A lock file updated by hand follows the rule too.
- Dependabot cannot open a pull request for a security fix in its first two weeks
  ([16984](https://github.com/dependabot/dependabot-core/issues/16984)). The alert still appears in the
  repository's Security tab, and the exception is then a decision with a name on it.
- An install from a lock file does not check the age again, so a build does not change with the date.
- Whether Dependabot follows `min-release-age` is not confirmed yet. The next npm pull request will
  show it.
