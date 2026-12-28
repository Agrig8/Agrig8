# Solution plan: issues #365, #368, #369 and #371

Plan only. No source, test, workflow or other doc was changed, and nothing was built or run.
The text of all four issues was cut off, so this covers the visible part only.

## #371 Refresh architecture diagrams in SYSTEM_ARCHITECTURE.md
**Today:** `docs/SYSTEM_ARCHITECTURE.md` already has a Mermaid "High-Level System Architecture" with clients, wallets, Soroban, API, services, an event pipeline (listener, handlers, `ProcessedEvent` dedup, `ChainEventOutbox`) and a data layer. The doc is therefore partly current. `backend/ARCHITECTURE_AND_DATA_FLOW.md` has its own provider tree and flow sections (trade creation, deposit, delivery, dispute).

**Plan**
1. Diff the existing diagram against the issue's list. Check each of these against code, and add what is missing: evidence/driver-manifest streaming, tranche releases, vaults and savings goals, synthetic probe path, Postgres RLS, observability sinks.
2. Put each diagram in `docs/assets/architecture/*.mmd` (new directory) and embed the same source in the doc, so the file is the editable source.
3. Add sequence diagrams for create, deposit, staged release, dispute/mediation and clawback, taken from ADR-001, ADR-002 and ADR-006 (note two files are numbered ADR-006: the tranche model and the vault design, which should be fixed or at least cited by full name).
4. Pick `SYSTEM_ARCHITECTURE.md` as canonical for diagrams and the backend doc for detail; cross-link both and remove duplicated prose.
5. Reviewer checklist: every box maps to a real service or table.

## #368 Cooperative-facing trade lifecycle explainer
**Today:** no `docs/cooperative-trade-lifecycle.md` and no `docs/assets/lifecycle/`. The README "How It Works" has five steps (initiate, lock, dispatch, verification with success or dispute, settlement). `backend/docs/trade-state-machine-recovery.md` holds the state machine. A trust-score dictionary exists.

**Plan**
1. Write the plain-language doc in the README's step order, then add tranche releases (ADR-006) and partial-loss sharing (ADR-002) as sub-steps, checking the wording against the state machine so the doc doesn't promise states the backend lacks.
2. Mermaid sequence and state diagrams as source files under `docs/assets/lifecycle/`.
3. Glossary: escrow, tranche, mediator quorum, trust score, loss ratio, linking to the trust-score dictionary.
4. Printable one-page form: a print stylesheet or a separate short Markdown file that exports to PDF. The tooling choice is the maintainers'.
5. The README says the driver's phone number is collected, while the PII doc says there is no phone column. Resolve before the explainer repeats it.

## #369 Normalize docs filenames and add a link check
**Today:** the four snake_case files exist: `access_control_tests.md`, `admin_clawback_function.md`, `innov8_contract_overview.md`, `supply_chain_event_schema.md`. `scripts/check-doc-links.mjs` does not exist. A search for references found at least `scripts/simulate-contract-upgrade.sh` (3 hits) but timed out, so the full list of references is unknown.

**Plan**
1. `git mv` the four files to kebab-case. The innov8 file is likely already renamed to Stellin in other forks; confirm its name in this fork first.
2. Find every reference (README files, docs, workflows, scripts) with a repo-wide search run outside the time limit, and update them in the same commit.
3. Write `scripts/check-doc-links.mjs`: walk `*.md`, resolve relative links and images, check anchors, fail on missing targets and on `docs/*.md` names that aren't kebab-case. Existing capitalised files like `SYSTEM_ARCHITECTURE.md` and `DEPRECATION_POLICY.md` need an allow-list or a rename decision.
4. Unit tests in `scripts/__tests__/` for valid link, broken link, anchor, image and bad name. Wire into `ci.yml` as a docs step; CI's workflow-level path filters may stop it running on docs-only PRs, so check that.

## #365 Pilot trade-cap review tooling
**Today:** `backend/src/services/pilot-trade-cap.service.ts` reads one global cap from the `PILOT_MAX_TRADE_AMOUNT_USDC` env value, with a `pilot_trade_cap` feature-flag kill switch that fails closed. Nothing in it is per cooperative or per participant, and there's no stored policy, utilisation figure or audit record. The issue asks for per-cooperative caps, so this is a design change, not a UI over existing data.

**Plan**
1. Decide the model with the maintainers: a table of cap overrides (scope, amount, reason, approver, effective time) read before the env default, with the env value as fallback and the kill switch kept.
2. Admin endpoints: `GET` current policy and utilisation; `POST` a change request with a required reason, written to the admin audit log like other admin mutations. Follow `docs/api/admin.md` and the admin-route guide.
3. Change approval: say who may approve (two-person rule or single admin) and add rollback to the previous value.
4. Frontend panel in the existing admin area: caps, utilisation, request form with reason capture.
5. Docs: pilot trade-cap section in `docs/admin-operations.md`.
6. Tests: at-cap allowed, over-cap rejected, post-change values, audit record written, unauthenticated and non-admin requests rejected. Extend the existing service test.
7. This is the largest item; ship it as backend first, UI second.

## Not verified
Which items from the #371 list are already drawn, the complete list of references to the old filenames, the pilot cap's real consumers, and anything in the cut-off issue text.
