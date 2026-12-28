# Solution plan: issues #346, #347, #349, #350 (infra/ci)

Plan only. No source, workflow, script or manifest files change in this PR. Findings are from reading this fork at commit cf45abc4; nothing was built or run. The pasted text of #347, #349 and #350 is cut off in places (the end of each "What needs to be built" or "Test scenarios" list), so the plan covers what is visible and says where something is missing. #348 was not part of the request.

## #346 Remove the stray `routes-d/` package and add a root-package guard

**Where it stands.**
- `routes-d/` holds `package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts`, five route files (`stellar.ledger`, `stellar.payment.strictReceive`, `stellar.payment.strictSend`, `stellar.payments`, `stellar.trustline`) and five matching tests.
- A search of the whole repo (excluding `node_modules`, `.git` and `routes-d/` itself) found **no reference to `routes-d`** in workflows, compose, `infra/k8s/` or docs. The root `package.json` has no `workspaces` entry.
- `backend/src/routes/` has other `stellar.*` routes (`stellar.account.balance`, `stellar.account.create`, `stellar.asset`, `stellar.fees`, `stellar.tx.status`) but none of the five in `routes-d/`. `backend/src/services/pathPayment.service.ts` and its tests mention strict-send, so some of this logic may live there already. **Before deleting, compare these five files and their tests with the backend** and record in the PR whether the code is duplicated, superseded or unique. If any of it is unique and wanted, move it into `backend/` with its tests; otherwise delete.
- Root directories that could trip the guard: I checked `archive`, `k6`, `schemas`, `scripts`, `shared-test-fixtures`, `slo-snapshots`, `docs`, `infra`, `.codex`, `.githooks` and `.vscode`. None contains a `package.json`, so the guard passes on the post-cleanup tree once `routes-d/` is gone.

**Steps.**
1. Do the comparison above and write the findings in the PR description (the issue asks for this).
2. Delete `routes-d/`, or relocate anything worth keeping.
3. `scripts/check-no-root-packages.mjs`: list root directories, skip `frontend`, `backend`, `mobile`, `contracts`, `node_modules` and dot-directories, and exit 1 naming any directory that holds a `package.json`. Export the check as a function that takes a root path so the test can point it at a temp directory.
4. `scripts/__tests__/check-no-root-packages.test.mjs` (picked up by `jest.scripts.config.mjs`, whose `testMatch` is `scripts/__tests__/**/*.test.mjs`): passes on a clean temp layout, fails when a temp root directory contains `package.json`, and ignores the excluded names.

**The CI requirement cannot be met as written.** The issue asks for a job in `ci.yml` that "always runs, independent of path filters". `ci.yml` has workflow-level `on.push.paths` and `on.pull_request.paths` (`backend/**`, `frontend/**`, `mobile/**`, `contracts/**`, `scripts/**`, `infra/**`, workflow files and some lockfiles). A job cannot override that: a PR that only adds `routes-d/package.json` never starts the workflow, so the guard would never run on exactly the change it exists to catch. Options:
- **A.** Remove the workflow-level `paths` from `ci.yml` and rely on the existing `changes` job (`dorny/paths-filter`) plus the "Skip note" steps, which already make each gate pass when its stack is untouched. This also covers the issue's scenario "a PR touching only root files".
- **B.** Put the guard in its own small workflow with no path filter, for example `repo-layout.yml`. This leaves `ci.yml` alone but does not meet "wire into ci.yml".
- Recommended: A, because it fixes the same gap for #347.

**Check.** Confirm what the branch-protection required checks are called today. A required check that never runs is reported as pending and blocks the merge, which is the most likely way option A or B goes wrong.

## #347 Archive loose summary files and add a repo-layout lint

**Where it stands.** The issue lists 11 files. In this fork's root only these remain: `ISSUE_67_IMPLEMENTATION.md`, `ISSUE_72_IMPLEMENTATION.md`, `ISSUE_75_IMPLEMENTATION.md`, `PILOT_FEEDBACK_SLA_IMPLEMENTATION.md`, `PR_SUMMARY_ISSUE_39.md`, `PR_SUMMARY_ISSUE_40.md` and `STELLAR_WAVE_IMPLEMENTATION.md`. The other four (`ACCESSIBILITY_ISSUES_124_127_IMPLEMENTATION.md`, `ISSUES_112-115.md`, `ISSUES_116-119.md`, `ISSUES_120_123_IMPLEMENTATION.md`) are gone from this fork but exist in another copy of the repo (`product-labo/Agrig8` at 3417ce43), so the forks have diverged. `docs/releases/` has `2026-08-28-admin-clawback.md` and `release-note-template.md`; `docs/postmortems/` has only a `README.md` (format: `YYYY-MM-DD-short-slug.md`, template at `docs/runbooks/postmortem-template.md`). There is also a root `archive/` directory with its own pile of loose files (`BACKEND_HARDENING_PR.md`, `COMPLETION_SUMMARY.md` and so on).

**Steps.**
1. Read each remaining file and decide: feature summary (move to `docs/releases/<date>-<slug>.md`, using the file's last commit date), incident write-up (`docs/postmortems/`), or obsolete (`archive/`). Use `git mv` so history follows. Do not guess dates; take them from `git log`.
2. `scripts/check-repo-layout.mjs`: fail on root files matching `ISSUE*IMPLEMENTATION*.md`, `ISSUES_*.md`, `PR_SUMMARY_*.md` and `*_IMPLEMENTATION.md`, with an allowlist. The issue's allowlist names `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` and `DISTRIBUTED_TRACING_GUIDE.md`, but none of those is in this fork's root (only `README.md` and `SECURITY.md` are). An allowlist entry for a file that does not exist is harmless; say so in a comment.
3. Add a test in `scripts/__tests__/` using the same temp-directory pattern as #346.
4. CI: add it to the same root job as #346 (the sentence is cut off in the pasted issue). It has the same path-filter problem, so both guards should share one job once that is settled.
5. Add the names of the two guards to the contributing docs, so contributors know why a new loose file fails.

## #349 Scheduled validation of the Docker Compose staging configuration

**Where it stands.**
- `docker-compose.yml` has three profiles: `dev`, `staging`, `test`. `docs/docker-profiles.md` documents them.
- That doc tells readers to run `./scripts/test-compose-profiles.sh`, but **that script does not exist** in `scripts/`. The doc itself needs fixing, or the script needs writing; the profile assertions in this issue are a good reason to write it.
- `scripts/staging-validate.sh` is not a configuration check. It runs `psql` against a live staging database and checks seed data. The scheduled job runs without a database, so the new checks must not be bolted onto the existing psql flow. Add a separate mode or a new script (`scripts/validate-compose-config.sh`) and call it from both places.
- `.github/workflows/staging.yml` triggers on `workflow_dispatch`, push and pull request to `develop`. It has **no `schedule`**.
- Compose references these variables: `POSTGRES_*`, `REDIS_PORT`, `STAGING_POSTGRES_*`, `STAGING_REDIS_PASSWORD`, `STAGING_REDIS_PORT`, `TEST_POSTGRES_PORT`, `TEST_REDIS_PORT`. `.env.staging.example` has 48 lines and `backend/.env.staging.example` has 98, and they overlap (the root file also lists `NODE_ENV`, `JWT_SECRET` and similar).

**Two issues with the variable check as written.**
- Rule (a) "referenced in compose but missing from `.env.staging.example`" would flag every `dev` and `test` variable, because that file only holds staging ones. Scope the check to the `staging` profile's services, or to variables with no `:-default`.
- Rule (b) "unknown or undeclared variables in either example file" needs a definition of "known". The natural source is the backend env schema behind `docs/env-validation.md`; find that schema first, or the rule cannot be implemented.

**Steps.**
1. For every profile named in `docs/docker-profiles.md`, run `docker compose --profile <p> config --quiet` with a throwaway env file built from the example, so unset variables do not turn into noise.
2. Parse `${VAR}` and `${VAR:-default}` references from compose and compare them with the staging example files under the scoped rules above.
3. Parse the profile list out of `docs/docker-profiles.md` and fail when it disagrees with the profiles in `docker-compose.yml`.
4. Add `schedule: cron` (weekly) to `staging.yml`, with the new job running independently of the deploy jobs and without secrets.
5. Document the contract in `docs/staging-smoke-testing.md` and `docs/env-validation.md`.

## #350 Kubernetes manifest validation with PDB, HPA and digest assertions

**Where it stands.**
- CI **already has** a `validate-k8s-manifests` job (`ci.yml`, line 831): it installs kubeconform from the `latest` release URL (unpinned) and runs `-strict -kubernetes-version 1.29.0` over `infra/k8s/*.yaml`. It is not path-gated, and `staging.yml` does not validate manifests.
- Workloads: Deployments `backend`, `frontend` and `redis`, and a StatefulSet for Postgres. PDBs exist only for backend and frontend (`backend-pdb`, `frontend-pdb`). `hpa.yaml` has `backend-hpa` and `frontend-hpa`, each with a `scaleTargetRef` to the matching Deployment.
- I found no templated placeholders (`{{ }}`, `${ }`) in `infra/k8s/`, so there is nothing to exclude today; the script should still print any skipped file explicitly.
- Images: `kingfrankhood/innov8-backend:latest`, `kingfrankhood/innov8-frontend:latest`, `ghcr.io/kingfrankhood/innov8/db-backup:latest` (three times in the cron job), `postgres:17-alpine` and `redis:7-alpine`. **None is digest-pinned.**
- `scripts/pin-image-digests.sh --check` exits 1 if any reference is unpinned, and the digest resolution is only needed in rewrite mode, so `--check` should work offline (confirm that).

**Consequences for the assertions.**
- "Every Deployment/StatefulSet has a PDB" **fails today** for `redis` and for the Postgres StatefulSet. Either add PDBs for them (a single-replica PDB with `minAvailable: 1` blocks node drains, so this needs a decision) or keep an explicit, commented exception list.
- "Every image is digest-pinned" **fails today for all six references**, so it cannot be a blocking check until a maintainer runs `pin-image-digests.sh` with registry access and commits the result. Land the assertion as non-blocking or behind the pinning commit.

**Steps.**
1. `scripts/validate-k8s-manifests.sh`: pin the kubeconform version and checksum (replace the `latest` download), run it with `-strict` over every file in `infra/k8s/`, and print any skipped file by name.
2. Coverage assertions with `yq` or `kubeconform -output json`: every workload has a PDB selecting its labels (match on selector, not on the `<name>-pdb` naming convention), and the backend and frontend Deployments are each the `scaleTargetRef` of an HPA.
3. Digest assertion: call `scripts/pin-image-digests.sh --check` and fail with the unpinned list.
4. Replace the inline kubeconform step in `ci.yml` with the script, and gate it on `infra/k8s/**` through the existing `changes` filter (add a `k8s` filter there). The issue asks for "path-aware, consistent with the existing skip-note behavior": add the same skip-note step.
5. Run the script in `staging.yml` before the deploy step.
6. The "Test scenarios" list was cut off; add tests with deliberately broken manifests in a temp directory (no PDB, no HPA, unpinned image).

## Order
1. #346 first (deletion plus the first guard), and settle the `ci.yml` path-filter question there; #347 reuses the answer.
2. #347, then #350 (small and independent of the other two), then #349 (largest, needs the missing profile script and the env-schema decision).

## Not verified
Nothing was built or run. The "no references to `routes-d`" result is from a text search, and the claim that `pin-image-digests.sh --check` works offline is from reading the script only. This fork is at a different commit from `product-labo/Agrig8`, so the file lists in #347 differ between them.
