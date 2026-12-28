# Pilot Telemetry Plan

Which existing metrics and events feed the pilot review, where to see them, who
checks them and how often. It adds no metrics; anything missing is in the
[gap list](#gap-list).

The pilot success metrics belong in `docs/pilot-program-scope.md` (#361), which
does not exist yet. Until it does, this plan covers the signals named in #363.

## Metric names

The backend emits `innov8_*` names, defined in
[`backend/src/lib/metrics.ts`](../backend/src/lib/metrics.ts).
[business-kpi-metrics.md](../backend/docs/business-kpi-metrics.md) and
[slo.md](./slo.md) still use `amana_*` for the same trade metrics. That is a doc
bug: query the `innov8_*` names below.

[METRICS.md](./METRICS.md) covers frontend analytics events only. Backend metrics
are listed in [dashboards.md](./dashboards.md).

## Metric-to-dashboard map

| Signal | Metric or event | Dashboard panel | Status |
|---|---|---|---|
| Escrows created | `innov8_trades_total{event="created"}`; contract event `TradeCreated` (`TRDCRT`) | Pilot Coverage: *Trades funded / created (24h)*, *Activation funnel (per hour)* | Covered. Counts both the database creation and the on-chain confirmation, so it is higher than the number of trades |
| Escrows funded | `innov8_trades_total{event="funded"}`; `TradeFunded` (`TRDFND`) | Pilot Coverage: same panels | Covered |
| Deposit latency | `innov8_trade_time_to_fund_ms` | None | **Gap G1** |
| Release latency | `innov8_trade_time_to_release_ms{outcome}` | None | **Gap G1** |
| Disputes raised | `innov8_trades_total{event="disputed"}`; `DisputeInitiated` (`DISINI`) | Business Metrics: *Disputes opened and resolved* | Covered |
| Disputes resolved | `innov8_trades_total{event="dispute_resolved"}`; `DisputeResolved` (`DISRES`) | Business Metrics: *Disputes opened and resolved* | Covered |
| Trade volume | `innov8_trade_gmv_usdc_cents_sum` | Pilot Coverage: *Transaction volume (USDC)* | Covered for released trades |
| Settlement mix | `innov8_settlement_outcomes_total{outcome,source}` | Pilot Coverage: *Settlement mix (24h)* | Covered |
| Evidence uploads | `evidence_uploads_total{outcome}` | Pilot Coverage: *Evidence upload outcomes* | Covered |
| Trade-cap hits | API error `TRADE_AMOUNT_EXCEEDS_PILOT_CAP`; the frontend `api_failure` event records only a status and endpoint | None | **Gap G2** |
| Trust-score updates | `ReputationScoreSnapshot` table | None | **Gap G3** |
| Feedback intake volume | `PilotFeedback` table | None | **Gap G4** |

The contract events are defined in
[`schemas/events/amana_escrow.events.json`](../schemas/events/amana_escrow.events.json);
see [event-schema.md](./event-schema.md).

## Review cadence

### Daily: pilot operator, about 10 minutes

1. Check alerts since yesterday, routed as described in
   [alert-routing-policy.md](./alert-routing-policy.md). Follow the runbook link
   in each `page` alert; triage each `ticket` alert the same or next business day.
2. On the Pilot Coverage dashboard, check that trades are being created and
   funded and that evidence uploads are succeeding.
3. On the Business Metrics dashboard, check for new disputes.

### Weekly: pilot lead, operator, and one backend maintainer

Hold it on Monday, after the automated
[SLO snapshot](./slo.md#weekly-slo-snapshot). Agenda:

1. Trades created, funded and released against the previous week.
2. Disputes opened, resolved and still open.
3. The feedback report from
   [pilot-feedback-pipeline.md](./pilot-feedback-pipeline.md#6-weekly-pilot-review-artifact).
4. SLO budget status and any alerts that fired.
5. Progress on the gap list.

Record decisions and owners in the weekly pilot-review issue.

### Escalation

| What you see | What to do |
|---|---|
| Funds at risk, or trades failing for many users | Start an incident now: [incident-response.md](./runbooks/incident-response.md) (P0 or P1) |
| A `page` alert | Follow its runbook, then the [escalation matrix](./runbooks/incident-response.md#escalation-matrix) |
| A `ticket` alert, or a non-core feature degraded | Triage as P2 or P3 |
| SLO budget running low | Follow [slo.md](./slo.md#what-burning-the-budget-triggers) |
| Trades created but none funded for a day | Check event-processing lag (S4) first, then the traces below |

## Diagnosing slow pilot trades

1. Check *Stellar RPC call duration p95 by method* and *API latency p95/p99* on
   the Golden Signals dashboard.
2. Open the trace. Release, deposit and dispute routes are always sampled; other
   healthy traffic is sampled at 10% by default. See
   [tail-based-trace-sampling.md](../backend/docs/tail-based-trace-sampling.md).

`DISTRIBUTED_TRACING_GUIDE.md`, which #363 and the README refer to, is not in the
repository. Until it is restored, use the sampling guide above and the
[tracing notes in the admin API docs](./api/admin.md#distributed-tracing-integration).

## Gap list

No tickets have been filed for these yet. Add the issue number to each row when
one is.

| Gap | Why it is missing | Suggested ticket | Issue |
|---|---|---|---|
| G1 Deposit and release latency | Both histograms are defined, but no code records a value | Record time to fund and time to release in `eventHandlers.ts`, then add two panels | To file |
| G2 Trade-cap hits | Rejections return an error but increment no metric | Count `TRADE_AMOUNT_EXCEEDS_PILOT_CAP` rejections and add a panel | To file |
| G3 Trust-score updates | A snapshot is saved when a profile is viewed, not when a score changes | Emit a metric when a score changes | To file |
| G4 Feedback intake volume | Items are stored but not counted, and there is no intake endpoint | Count new items by category and add a panel | To file |
| G5 Pilot success metrics | `docs/pilot-program-scope.md` does not exist | Map each metric from #361 into this plan | #361 |

## Keeping this current

Change this file in the same pull request as any metric, panel or alert it names.
Reviewers check that each metric exists in `metrics.ts` or the event schema, and
that each panel exists in `infra/grafana/dashboards/`.
