# Solution plan: issues #340, #342, #343, #344 (mobile)

Plan only. No source, test or config files change in this PR. Findings are from reading `mobile/` and `backend/docs/` at commit 3417ce43; nothing was built or run. The pasted text of #340, #342, #343 and #344 is cut off mid-sentence in places; the plan covers what is visible and says where something is missing. Issue #341 was not part of the request.

## #340 Cursor pagination for the trade list

**This issue is blocked on a backend decision.** `backend/docs/cursor-pagination.md` lists only `GET /api/admin/audit` and `GET /webhooks/:id/logs` as migrated. It says `GET /trades` is intentionally **not** migrated: `TradeService.listUserTrades` merges the caller's watchlisted trades ahead of the rest in memory, which is not cursor-compatible. Fixing that is a product decision (a stored sort key per trade, or dropping watchlist-first ordering), not a mobile task. A mobile client that sends `cursor` to `/trades` today would get offset results and no `pageInfo`.

**Also from the code.**
- `mobile/src/api/trade.ts` `listTrades` sends `status`, `page`, `limit`, and returns `TradeListResult` (`trades`, `total`, `page`, `limit`). The documented cursor envelope uses `items` and `pageInfo` (`nextCursor`, `hasNextPage`, `limit`), so the response key also differs.
- `tradeStore.ts` has `fetchTrades` and `refreshTrades` (with `isRefreshing`) and no `loadMore`. `TradeListScreen.tsx` has a `RefreshControl` but no `onEndReached`, so there is no paging today at all.

**Recommended split.**
1. **Now, mobile only, works on the current offset API.** Add `loadMore` to `tradeStore`: request the next `page`, append, and de-duplicate by `id` (this alone fixes the duplicate-row symptom under concurrent inserts). Stop when `trades.length >= total`. Wire `onEndReached` in `TradeListScreen`. `refreshTrades` resets to page 1 and clears the accumulated list.
2. **Cursor-ready types.** Extend `TradeListResult` with an optional `pageInfo` and the request params with an optional `cursor`. `loadMore` uses `pageInfo.nextCursor` when the server sends it and falls back to `page` otherwise. The cursor is passed back unmodified and never built on the client.
3. **Backend ticket** (outside this repo's mobile work): decide the watchlist ordering, migrate `GET /trades`, then delete the offset fallback in the store.

**Tests** (`tradeStore.test.ts` exists): `loadMore` appends and de-duplicates; it stops when there are no more pages; a refresh mid-pagination discards stale pages; a failed page leaves the loaded rows in place and sets the load error.

**Dropped rows.** Offset paging can also skip a row when an earlier one is deleted. Only the cursor migration removes that; say so in the PR so the acceptance criteria are not over-promised.

## #342 Admin action history screen

**Where it stands.**
- `adminActionHistoryStore.ts` holds `AdminActionRecord { actionType, streamId, timestamp }`, newest first, capped at 50, with `addAction` and `clearHistory`. **There is no outcome field**, although the issue wants one shown. `addAction` is called in one place, `AdminStreamsOverviewScreen.tsx` (line 85), only on completion.
- `AdminActionType` is `'Clawback' | 'Lock' | 'Terminate'`, declared in `AdminActionSuccessScreen.tsx`; the store imports that type back from the screen (a circular, type-only import).
- `AdminActionSuccessScreen.tsx` already renders the history inline (`HistoryRow`).
- Navigation is a lazy-loaded stack in `AppNavigator.tsx` with route types in `src/types/navigation.ts`.
- `adminApi` has `lockStream` and `unlockStream`. I found no reverse call for Clawback or Terminate.

**Steps.**
1. Move `AdminActionType` into the store or a shared types file to remove the circular import.
2. Add `outcome: 'success' | 'failed'` to `AdminActionRecord`, defaulting existing callers to `'success'`, and record failed attempts too if the call site can (decide whether failures belong in an audit view).
3. Add `AdminActionHistoryScreen.tsx` (newest-first list, empty state), register it in `AppNavigator.tsx` and `navigation.ts`, and link to it from `AdminActionSuccessScreen` and `AdminFeaturesScreen`.
4. Undo: only Lock is reversible today (`unlockStream`). Show an Undo button on Lock rows only, behind a confirmation, and record the undo as its own history entry. Clawback and Terminate get no button. The rest of the issue's undo text was cut off, so confirm the intended rule with the maintainers.

**Tests:** empty state; newest-first order; outcome shown; Undo present only for Lock; Undo calls `unlockStream` and adds an entry; navigation links.

**Risk.** History is in memory and session-only, so "audit view" is limited to the current session. Say so in the screen copy.

## #343 E2E: create-trade and dispute-evidence flows

**Where it stands.** `mobile/e2e/` has `smoke.e2e.ts`, `walletConnect.e2e.ts`, `helpers/auth.ts` (`mockAuthLaunchArgs`) and `helpers/mockServer.ts` (fixtures `TRD-E2E-0001`, `TRD-E2E-0002`, a `GET /trades` route). Detox is `20.51.4` with `test:e2e:ios` and `test:e2e:android` scripts.

**A blocker to fix first.** `CreateTradeScreen.tsx`, `EvidenceCaptureScreen.tsx` and `DisputeDetailScreen.tsx` contain **zero `testID` props**. Detox `by.id()` selectors cannot target these screens. Either add stable `testID`s to the inputs, buttons and error text of those three screens, or match by visible text (more brittle, breaks on copy changes or translation).

**Steps.**
1. Add the `testID`s (small source change, its own commit).
2. Extend `mockServer.ts`: `POST /trades` returning a trade id and unsigned XDR, a rejected case for validation, `GET /trades/:id` for the created trade, and the dispute and evidence upload routes.
3. `createTrade.e2e.ts`: fill the form, client validation errors (bad amount, missing counterparty), submit, land on trade detail showing the created trade's metadata.
4. `disputeEvidence.e2e.ts`: open a disputed trade, capture or select evidence, submit, see the confirmation. The camera and picker are native, so decide whether Detox can drive them on both platforms or the flow injects a fixture file; the rest of the issue text was cut off here.
5. Follow the existing files: launch with `mockAuthLaunchArgs`, start and stop the mock server in `beforeAll`/`afterAll`, same `jest.config.js`.

**Risk.** E2E runs need an emulator or simulator and a built app, so they cannot be checked in a plain CI job. Say which CI job runs them.

## #344 `adminSigning` unit coverage

**Where it stands.** `adminSigning.ts` is 41 lines: `SigningError`, `buildSep7Uri` (`web+stellar:tx?xdr=` + `encodeURIComponent`) and `submitAndConfirm`. The existing test file already covers: one `buildSep7Uri` case, the `SigningError` class, confirm-on-first-poll, a `failed` status, a propagated submit rejection, network failures on submit and while polling, a timeout, and `timeoutMs: 0`.

**A mismatch in the issue.** `submitAndConfirm` takes an *already signed* XDR and never throws a `SigningError` with reason `'rejected'`. That reason is declared in the type but only appears as a UI state in `AdminContractScreen.tsx` (line 29, set at line 87) when the wallet hand-off fails. So "rejected by wallet" cannot be tested against `submitAndConfirm`. Test it at the call site in `AdminContractScreen`, or add a thrown `rejected` error to the service first and test that. Decide which.

**Steps.**
1. Golden fixtures for `buildSep7Uri`: fixed XDR strings, including `+`, `/` and `=` (expected `%2B`, `%2F`, `%3D`), with the full URI asserted exactly.
2. Fill the branch gaps: assert the `SigningError` reason and message for `failed` and `timeout`, and that polling stopped (the poll mock's call count stays flat after the error, with fake timers).
3. Log check: the service contains no logging at all (no `console` or logger calls), so a test that spies on `console.*` and the logger and asserts neither XDR string appears is cheap and guards future changes.
4. Use `jest.useFakeTimers()` for the polling loop rather than real waits.

**Risk.** Very low; tests only.

## Order
1. #344: smallest, independent.
2. #342: independent, but settle the `outcome` field first.
3. #340 steps 1 and 2: mobile only; step 3 waits for the backend decision.
4. #343 last: needs the `testID` change in the same screens other work touches.

## Not verified
Nothing was built or run. The claims about `/trades` not being migrated come from `backend/docs/cursor-pagination.md`; check `backend/src` before relying on them, since the doc may be out of date.
