# ADR-007: Package Manager Unification

## Status

Proposed — 2026-12-22, issue #348

## Context

CI installs every stack with `pnpm install --frozen-lockfile`, but the repository also
tracked npm lockfiles at the root and in `backend/`, `frontend/`, `mobile/` and
`routes-d/`. The npm and pnpm lockfiles could disagree, and only the pnpm ones were
checked. The staging and SBOM workflows still used npm.

`package.json` at the root already pinned pnpm through `packageManager`, but the root
had no pnpm lockfile.

## Decision

- **pnpm is the only package manager.** The version is pinned once, in the root
  `package.json`. Corepack and `pnpm/action-setup` both read it.
- **Each directory stays a separate project with its own `pnpm-lock.yaml`:** the root,
  `backend/`, `frontend/`, `mobile/` and `routes-d/`. There is no `pnpm-workspace.yaml`.
- **The root package holds only what `scripts/` needs,** which is `jest`.
  `@types/yamljs` is removed because no root script uses it, and the backend declares
  its own types.
- **`scripts/check-npm-lockfiles.sh` fails if a `package-lock.json` appears** outside
  `node_modules`. `scripts/pr-preflight.sh` and CI both run it.

## Alternatives Considered

- **One pnpm workspace with a single root lockfile:** rejected because every CI job
  installs from its own directory and caches on that directory's lockfile. All of those
  jobs would have to change together, and a change to one stack would invalidate the
  cache for all of them. It can still be done later.
- **A separate `scripts/package.json`:** rejected because `jest.scripts.config.mjs` and
  the `test:scripts` command live at the root, so it would add a project for one
  dependency.
- **Standardise on npm:** rejected because the required gates, audit checks and
  overrides already use pnpm.

## Consequences

- There is one lockfile per project, and it is the one CI checks.
- Contributors need to run `corepack enable` once.
- SBOMs are now generated with `cdxgen`, because `cyclonedx-npm` cannot read a pnpm
  lockfile. Component lists may differ slightly from earlier releases.
- Shared dependencies are still declared separately in each stack.
- Some files under the root `node_modules/` are tracked in git. This decision does not
  change them.

## Security Review

Dependency audits and SBOMs now describe the same lockfiles that CI installs from. The
`packageManager` pin includes a hash, so Corepack rejects a tampered pnpm download.
No secrets, personal data or permissions are affected.

## Migration

1. Run `corepack enable`.
2. Delete `node_modules` in any directory that was installed with npm.
3. Run `pnpm install` there.

Nothing changes for deployed services or data. To verify, run
`pnpm install --frozen-lockfile` at the root and in each stack.

## Reversal

Revert the commit that introduced this ADR. That restores the npm lockfiles and the
previous workflows. No data needs to be recovered.

## References

- Issue #348, and issue #346 for the removal of `routes-d/`
- [`CONTRIBUTING.md`](../../CONTRIBUTING.md)
- [`docs/sbom.md`](../sbom.md)
- [`docs/security-scanning.md`](../security-scanning.md)
