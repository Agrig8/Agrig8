# Solution plan: issues #351, #352, #353, #355 (infra/ci)

Plan only. No rule, dashboard, script, workflow or doc file other than this one changes in this PR. Findings are from reading this fork at commit 3417ce43; nothing was built or run. The pasted text of #351, #352, #353 and #355 is cut off at the end of the "Test scenarios" lists, so those are not covered here. #354 was not part of the request.

## #351 Prometheus rule linting and unit tests for the SLO alerts

**Where it stands.**
- `infra/prometheus/` has `slo-alerting-rules.yml`, `slo-recording-rules.yml` and `alertmanager-slo.yml`. There is no `infra/prometheus/tests/`.
- `slo-alerting-rules.yml` defines eight alerts, `SLOPE_BudgetBurn_Fast_S1` to `_S4` (severity `page`, `for: 10m`) and `SLOPE_BudgetBurn_Slow_S1` to `_S4` (severity `ticket`, `for: 2h`). The same file also holds the `record:` rules that turn a good ratio into a burn rate: `(1 - good_ratio) / budget`.
- `.github/workflows/slo-fault-test.yml` **already** installs promtool 2.47.1 and runs `promtool check rules` on both rule files. It does not check the Alertmanager config, and a step that copies the three files into `/tmp/slo-rules` is never used. `ci.yml` has no promtool step.

**A likely bug the tests will expose.** The fast-burn alerts fire at `>= 1200`. The burn rate is `(1 - good_ratio) / budget`, and `good_ratio` lies between 0 and 1, so the highest value it can reach is `1 / budget`:

| SLO | Budget in the rule | Highest possible burn rate | Fast threshold |
|---|---|---|---|
| S1 | 0.001 | 1000 | 1200 |
| S2 | 0.05 | 20 | 1200 |
| S3 | 0.005 | 200 | 1200 |
| S4 | 0.05 | 20 | 1200 |

On this reading, **none of the four fast-burn page alerts can ever fire**, even at a 100% error rate. The comment in the rules file also says 1200x would exhaust a 28-day budget "in <= 1 hour"; 28 days is 672 hours, so exhausting it in an hour is a 672x burn, not 1200x. The slow threshold (9.3x) is reachable for all four. This comes from reading the expressions, not from running them. A `promtool test rules` case that drives the series to 100% errors and expects the fast alert to fire will confirm or refute it, and is the first test to write. If confirmed, the thresholds need a decision (the usual multi-window pair is about 14.4x for 1h and 6x for 6h on a 30-day window), and `docs/slo.md` must change with them.

**Other points.**
- `promtool check config` validates a *Prometheus* config. The Alertmanager file needs `amtool check-config`. Install `amtool` next to `promtool` (same release tarball family) and use it for `alertmanager-slo.yml`.
- `alertmanager-slo.yml` has a default route (`group_by: [slo, alertname]`, `group_wait: 30s`, `group_interval: 5m`, `repeat_interval: 4h`) and two child routes. The `page` route sets `group_wait: 0s` and `repeat_interval: 1h` but no `group_interval`; the `ticket` route sets only `group_wait: 5m`, so it inherits the 4h repeat. The issue asks for explicit `group_*` and `repeat_interval` values on every route; add `group_interval` to both and `repeat_interval` to `ticket`. The routes use the older `match:` syntax, which still works.
- **The proposed doc check fails on day one.** `docs/alert-routing-policy.md` and `docs/alert-review-log.md` each contain zero mentions of `SLOPE_`. The review log is a dated changelog ("2026-08 — Initial baseline review"), so "has an entry per alert" needs a format decision (a table of alerts in the policy doc, and one line per alert in the baseline entry). The policy doc also mentions an `ALERT_REGISTRY` in the backend; check whether it should be the source of truth for names.

**Steps.**
1. Write `infra/prometheus/tests/slo-alerts.test.yml` (promtool unit-test format) with one firing case and one non-firing case per alert, using `input_series` that sit just above and just below each threshold. Start with the unreachable-threshold check above.
2. `scripts/lint-prometheus-rules.sh`: `promtool check rules` on both rule files, `promtool test rules` on the tests, `amtool check-config` on the Alertmanager file. Use it from `slo-fault-test.yml` (replacing its inline steps) and from a new `ci.yml` job gated on `infra/prometheus/**`.
3. Add the missing explicit route timings.
4. A drift check in the style of `scripts/check-flag-catalog-drift.ts` that reads alert names from the rules file and fails when one is absent from either doc. Write the doc entries in the same PR.

## #352 Grafana dashboard validation

**Where it stands.**
- Three dashboards in `infra/grafana/dashboards/`: `business-metrics.json` (3 panels), `golden-signals.json` (12 or so) and `pilot-coverage.json` (8). `datasources.yaml` provisions one datasource, `Prometheus` (default).
- The issue says to resolve `${DS_*}` variables. **The dashboards do not use that pattern.** Every panel uses `"datasource": "${datasource}"`, a template variable named `datasource` of `type: datasource` with `query: prometheus` (confirmed in `golden-signals.json`), plus Grafana's built-in `"-- Grafana --"` annotation source. The validator must resolve `${datasource}` through each dashboard's `templating.list` and check that the variable's `query` type matches a provisioned datasource type, and must allow the built-in annotation source.
- **Titles do not match `docs/dashboards.md` exactly.** The doc says "Trades created and settled", the dashboard says "Trades created and settled (per hour)"; the doc has one row "Trades funded / created (24h)" where the dashboard has two panels, "Trades funded (last 24h)" and "Trades created (last 24h)"; and "Settlement mix (24h)" versus "Settlement mix (last 24h)". A literal title comparison fails on the current tree. Either normalise (strip the trailing parenthetical) and map one doc row to several panels, or fix the docs. Decide which before writing the check; the issue's "passes on all three current dashboards" depends on it.

**Steps.**
1. `scripts/validate-grafana-dashboards.mjs`: parse each file; assert unique panel ids (including panels nested in rows), non-empty titles, a valid `time` range, at least one datasource reference; resolve datasource variables as above; compare panel titles with the tables in `docs/dashboards.md`.
2. Error messages name the file and panel id.
3. Tests in `scripts/__tests__/` (Jest, matched by `jest.scripts.config.mjs`) with minimal fixture dashboards for each failure.
4. CI: add an `infra/grafana/**` filter to the existing `changes` job in `ci.yml` and run the validator when it matches, with a skip-note step like the other gates.

## #353 Per-endpoint k6 thresholds in nightly CI

**Where it stands.**
- `k6/options.js` defines three profiles (`loadOptions`, `soakOptions`, `stressOptions`) with only global thresholds (`http_req_duration`, `http_req_failed`).
- `k6/load-test.js` makes six calls: `POST /trades`, `GET /trades?page=1&limit=10`, `POST /trades/4294967297/deposit`, `/confirm` and `/dispute`, and `GET /health`. **None carries a tag.** It uses `group()`, custom trends (`tradeCreateTrend`, `tradeListTrend`, `depositTrend`) and an `errorRate` metric.
- **Three calls cannot pass on a fresh stack.** Deposit, confirm and dispute use the hard-coded id `4294967297` and assert status 200. Unless a trade with that id exists in the target database, they fail, so per-endpoint error thresholds on them would fail from the first run. Seed that trade in the staging profile, or create a trade earlier in the same iteration and use its id.
- No workflow runs k6. `nightly-e2e-lifecycle.yml` runs nightly at 02:00 UTC with a 30-minute timeout, and is about the Stellar testnet trade lifecycle, not load testing. A separate job (or workflow) is cleaner than adding to it.
- `slo-snapshots/` exists with `slo-snapshot.jsonl`, so `k6-baselines.jsonl` follows an existing pattern. `docs/slo.md` already has a "Weekly SLO snapshot" section for the schema note. `k6/README.md` exists.
- A threshold on a tagged sub-metric that no request emits can pass without data, which is why the issue asks for a key-versus-tag assertion. I have not verified this k6 behaviour; the assertion is worthwhile either way.

**Steps.**
1. Tag every request, for example `tags: { endpoint: 'trades_create' }` (and `name` to keep dynamic paths from creating one series each).
2. Add per-endpoint thresholds to each profile in `options.js`, with values taken from a measured baseline, not guessed.
3. A small script (`scripts/check-k6-threshold-tags.mjs`, with a test) that extracts `endpoint:` keys from the thresholds and tags from `load-test.js` and fails on any mismatch; run it in CI.
4. A nightly job: start the compose `staging` profile with `scripts/staging-up.sh` on the runner, run `k6 run k6/load-test.js` and `k6/stellar-sim.js`, fail on threshold breaches. State whether "staging" means the compose profile on the runner or a deployed environment; the issue's two test scenarios use both wordings.
5. Write per-endpoint p95, p99 and error rate as JSON lines into `slo-snapshots/k6-baselines.jsonl` (use `--summary-export`), and commit them the way the existing snapshot workflow does (check `slo-snapshot.yml`). Document the schema in `docs/slo.md` and the procedure in `k6/README.md`.
6. `stellar-sim.js` talks to the public testnet RPC, which is rate-limited and not under your control; consider keeping it out of the failing gate.

## #355 Backup and restore round-trip in weekly CI

**Where it stands.**
- `scripts/db-backup.sh` runs `pg_dump | gzip`, encrypts with GPG (`GPG_RECIPIENT`), and uploads to S3 (`S3_BUCKET`, optional `S3_ENDPOINT`, `S3_PREFIX`). Output file name: `amana-<type>-<timestamp>.sql.gz.gpg`. `scripts/db-restore.sh` downloads from S3, decrypts and restores. Both need an S3 bucket and read `.env` from the repo root. There is no local-directory mode, so a CI run needs a disposable S3-compatible service (MinIO via `S3_ENDPOINT`) or a new `BACKUP_DIR` option; the issue's "output directory via environment variables" points at the latter.
- A GPG key must exist on the runner for both encrypt and decrypt; the job has to generate a throwaway key and set `GPG_RECIPIENT`.
- `backend/prisma/schema.prisma` has 35 models. `backend/prisma/__tests__/seed.pilot-demo.test.ts` exists. The Backend gate in `ci.yml` uses Postgres on port 5433 with `DATABASE_URL=postgresql://postgres:password@localhost:5433/amana_test` and runs `pnpm` commands; check how it applies migrations and reuse the exact steps.
- `backend/.env.example` and `docs/env-reference.md` document `DATABASE_URL` but not the backup variables; `docs/runbooks/database-migration.md` mentions backups but has no restore-verification procedure.
- There is no `backup-restore-verification.yml`.

**Steps.**
1. Add optional `BACKUP_DIR` (local file output and input) to both scripts, leaving the S3 path as the default so production behaviour is unchanged. Document the new variables in `backend/.env.example` and `docs/env-reference.md`.
2. `.github/workflows/backup-restore-verification.yml`: weekly `schedule` plus `workflow_dispatch`; a `postgres` service container; apply migrations as the Backend gate does; seed with the pilot demo data; back up; drop and recreate the database (a fresh service container or `DROP DATABASE`); restore; compare.
3. Comparison script: row counts per table for all Prisma models (derive the list from the database's `information_schema`, not by hand) and a checksum over the money columns, for example `md5(string_agg(amount::text, ',' ORDER BY id))`. Find the actual money columns in `schema.prisma` first.
4. Negative test (the visible part of the second scenario): truncate the backup file mid-way and expect the restore step to fail loudly. For that, the restore script must fail on a gzip or GPG error; check that `set -euo pipefail` actually catches a failure inside a pipeline there.
5. Record the procedure and expected timings in `docs/runbooks/database-migration.md` after the first run, from real numbers.

## Order
1. #351 first, because its test may show that the fast-burn page alerts are broken, which matters more than anything else here.
2. #352 (small), then #353 (needs measured baselines and the trade-seeding fix), then #355 (largest, changes production scripts).

## Not verified
Nothing was built or run. The unreachable-threshold finding in #351 is arithmetic on the rule expressions, and the k6 failures for deposit, confirm and dispute are from reading the test file; both need a real run to confirm.
