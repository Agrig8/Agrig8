# ADR-008: Renovate for Dependency Updates

## Status

Proposed — 2026-12-23, issue #359

ADR-007 is reserved for the package manager decision in issue #348.

## Context

Every Required Gate installs from a frozen lockfile, so a dependency update has to
change the manifest and the lockfile together. Dependabot was configured for npm, Cargo
and GitHub Actions. It grouped only minor and patch updates, and it did not cover
container images, whose digests are pinned by hand with `scripts/pin-image-digests.sh`.

Each pull request pays the full CI cost, so many small ones are expensive.

## Decision

Renovate (`renovate.json`) handles every dependency except GitHub Actions.

- **One group per stack:** `frontend`, `backend`, `mobile`, `contracts` and
  `infra images`, plus `root tooling`. Updates are opened early on Monday (UTC). Major
  updates get their own pull request per stack, because they usually need code changes.
- **Lockfile maintenance** runs in the same window.
- **Security updates** are not grouped and do not wait for the window.
- **Nothing is merged automatically.** This is also stated explicitly for `contracts/`
  and `backend/`. Prisma is declared in `backend/package.json`, so the rule covers all of
  `backend/`, not only `backend/prisma/`.
- **Images** are pinned as `repo:tag@sha256:<digest>`, the form the pinning script
  writes. Images this project builds itself are excluded; its release process sets them.
- **`routes-d/`** had no automated updates before and still has none.

Dependabot (`.github/dependabot.yml`) keeps GitHub Actions only.

## Alternatives Considered

- **Keep Dependabot and improve its groups:** rejected because it would still leave the
  image pins to a manual script.
- **Run both tools on all dependencies:** rejected because every update would arrive twice.
- **Move GitHub Actions to Renovate too:** rejected for now because the existing setup
  already groups them into one pull request, so moving them gains little.

## Consequences

- Fewer pull requests, each covering one stack.
- One failing package can block its group. Reviewers can ask Renovate to split it out by
  adding a rule for that package.
- Until the `package-lock.json` files are removed (#348), Renovate finds both npm and
  pnpm lockfiles and warns that updating several at once is deprecated.

## Security Review

The Renovate GitHub App needs write access to branches and pull requests in this
repository. Install it for this repository only. It has no access to deployment secrets,
and branch protection still applies to its pull requests. Security updates rely on GitHub's
Dependabot **alerts**, which must stay on.

## Migration

Do these in order. If this change is merged first, npm and Cargo updates stop until the
app is installed.

1. An admin installs the Renovate GitHub App for this repository.
2. Merge the change that adds `renovate.json`.
3. Turn off "Dependabot security updates" in the repository settings, or security fixes
   will arrive from both tools. Keep "Dependabot alerts" on.
4. Close any open Dependabot pull requests for npm and Cargo.
5. Check that the first grouped pull requests pass every Required Gate.

## Reversal

Restore the previous `.github/dependabot.yml` from git history, delete `renovate.json`,
and uninstall the app. No data is involved.

## References

- Issues #359 and #348
- [Dependency vulnerability triage](../dependency-vulnerability-triage.md)
- [Security scanning](../security-scanning.md)
