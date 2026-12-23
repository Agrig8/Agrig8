# Solution plan: issues #372 to #375 (docs/product)

Plan only. No source, test, workflow or doc outside this file was changed, and nothing was built or run.
The text of #372, #373 and #375 was cut off in the issues as given, so this covers the visible part only.

## #372 Complete the trust-score data dictionary
**Today:** `docs/trust-score-data-dictionary.md` (40 lines) lists inputs (`completedCount`, `totalTrades`, `disputesInitiated`, `disputesLost`), the formula and three outputs (`trustScore`, `successRate`, `history`). Source of truth is `backend/src/services/reputation.service.ts`. It lacks type, producing service/event, update frequency, retention, consumers, privacy class, provenance links and a change-control note.

**Plan**
1. Re-read `reputation.service.ts` and the `ReputationScoreSnapshot` model; list every field, including snapshot fields (`createdAt`, `totalTrades`, `successRate`).
2. Rebuild the tables with the columns the issue asks for. Producer = service function or event name from `docs/event-schema.md` (generated from `schemas/events/amana_escrow.events.json`). Update frequency: computed per call, snapshot stored per call. Consumers from `docs/api/reputation.md` and the frontend reputation surfaces.
3. Privacy column using `docs/pii-encryption.md` classes. Wallet addresses are pseudonymous, not encrypted by design; manifest fields are encrypted PII. Trust-score fields are likely "internal" or "public" depending on the public endpoint, which needs a maintainer decision. Cross-check against `backend/docs/pii-log-scanning.md`.
4. Retention: the repo states none for snapshots. Record "not defined" and ask the maintainers, rather than inventing a period.
5. Add the change-control note (update in the same PR as schema or scoring changes). Optional: a small test that every key in the service's returned object appears in the dictionary.

## #373 Unify error-code references
**Today:** three unlinked sources. `docs/api/errors.md` (about 30 codes, table generated from `backend/src/errors/errorCatalog.ts` by `scripts/generate-error-catalog.ts`, drift-tested). `docs/contract-error-codes.md` (panic-message strings such as `CLAWBACK_UNAUTHORIZED`, plus non-coded panics like "Evidence limit per party exceeded"). Mobile has `mobile/src/api/errors.ts`; the frontend has an i18n module under `frontend/src/lib/i18n`. No column maps contract error to backend code to message key.

**Plan**
1. Add `docs/api/error-code-mapping.md`: per domain, contract string, backend `ErrorCode`, HTTP status, message key. The clawback rows can be filled now from the existing mapping table.
2. Audit frontend and mobile catalogs; unmapped codes are added or listed "technical-only".
3. Link from `docs/contract-error-codes.md` and `docs/api/errors.md`; add the same references to OpenAPI error responses in `backend/src/docs/openapi.yaml`.
4. Drift test: extend or sit beside `scripts/check-openapi-types-drift.mjs`, which already compares OpenAPI against `frontend/src/lib/api/types.ts`. Fails when a code exists in one source and not the mapping.
5. Open question: some contract panics have no code string, so they need either a code or a documented "unmapped".

## #374 Enforce the deprecation policy
**Today:** `docs/DEPRECATION_POLICY.md` already defines stages and notice periods (API 90 days) and requires `Deprecation`/`Sunset` headers, but the surface register says "None currently deprecated" and a repo search found no header middleware in `backend/src` (the grep hit a time limit, so confirm).

**Plan**
1. Add `docs/api/deprecations.json` as the single source: route, announced, deprecated, sunset dates, replacement.
2. Middleware that adds `Deprecation` and `Sunset` (RFC 8594) from that file, with a `Link` header to the successor when given.
3. Generate `deprecated: true` and date extensions into `openapi.yaml`/`openapi.json`; add a drift check in the style of the existing OpenAPI scripts.
4. Tests: deprecated route returns both headers with the right dates; a current route returns neither; sunset date earlier than notice period fails validation.
5. Update `DEPRECATION_POLICY.md` and `docs/api-versioning.md`. Since nothing is deprecated today, ship with one fixture entry used only in tests.

## #375 Extend changelog automation to all four stacks
**Today:** `scripts/generate-changelog.mjs` groups PRs by label (breaking, feature, fix, docs, ci) and leaves unlabelled PRs under "Needs Review". `changelog-draft.yml` is manual (`workflow_dispatch`), just uploads an artifact, and has no per-stack output, fragment check or template check.

**Plan**
1. Classify by conventional-commit scope from the PR title (`backend`, `frontend`, `mobile`, `contracts`), with a label fallback; add per-stack subsections in the render step. Keep output deterministic and extend the existing unit tests.
2. Fragment format: decide location (for example `changelog.d/<pr>.md`) and add a PR check that requires one or the `skip-changelog` label. This needs a new PR-triggered workflow, since the current one is manual only.
3. Template check: compare headings of a generated release note with `docs/releases/release-note-template.md` (Overview, Feature with Admin features, Contract changes, Docs, Infra & operations, Verification) using `2026-08-28-admin-clawback.md` as the reference. Note the template still says "innov8".
4. Update `docs/changelog-automation.md` with scopes, fragment format and label exemption.

## Not verified
Scoring inputs against current code, the exact message catalogs on both clients, whether any deprecation middleware exists, and everything the cut-off issue text may have asked for.
