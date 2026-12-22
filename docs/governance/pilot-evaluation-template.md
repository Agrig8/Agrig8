# Pilot Evaluation Template

Use this template to report on one pilot cohort. A completed evaluation is the
evidence for closing the README's Phase 4 pilot item.

1. Copy everything below the line into `docs/releases/YYYY-MM-DD-pilot-evaluation-<cohort>.md`.
2. Fill every slot. If a source has no data, write "no data" and say why. Do not estimate.
3. Report totals only. Leave out names, wallet addresses and quotes that identify a participant.

See the [worked example](../releases/2026-12-22-pilot-evaluation-example.md).

**Data sources**

| Key | Source |
|---|---|
| KPI | [business-kpi-metrics.md](../../backend/docs/business-kpi-metrics.md). It lists metrics as `amana_*`; the backend emits them as `innov8_*`, the names used here |
| Analytics | [METRICS.md](../METRICS.md) |
| Trust | [trust-score-data-dictionary.md](../trust-score-data-dictionary.md) |
| Feedback | Pilot feedback report, `docs/pilot-feedback-pipeline.md` (pending, issue #364). Until then, query the `PilotFeedback` table |
| Scope | Targets in `docs/pilot-program-scope.md` (pending, issue #361) |

Until the scope document exists, write "pending #361" in every Target cell. A
report with pending targets cannot support an **Expand** decision.

---

# Pilot Evaluation: <cohort>

## Overview

<!-- Two sentences: who took part, and the decision. -->

- **Cohort:**
- **Period:** YYYY-MM-DD to YYYY-MM-DD
- **Prepared by / reviewed by:**
- **Decision:** Expand / Hold / Remediate

## Participation

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Wallets signed in | | | Analytics: `auth_event`, status `success` |
| Wallets with at least one trade | | | Trust: `totalTrades` > 0 |
| Sign-in failures | | | Analytics: `auth_event`, status `failed` |

## Escrow volume

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Trades created | | | KPI: `innov8_trades_total{event="created"}` |
| Trades funded | | | KPI: `innov8_trades_total{event="funded"}` |
| Trades released | | | KPI: `innov8_trades_total{event="released"}` |
| Settled value (USDC) | | | KPI: `innov8_trade_gmv_usdc_cents`, sum / 100 |
| Time to fund (p50 / p95) | | | KPI: `innov8_trade_time_to_fund_ms` |
| Time to release (p50 / p95) | | | KPI: `innov8_trade_time_to_release_ms{outcome="released"}` |

## Disputes

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Trades disputed | | | KPI: `innov8_trades_total{event="disputed"}` |
| Dispute rate | | | KPI: disputed / funded |
| Resolution time (p50 / p95 / max) | | | Trust: disputes in a final state; time is `resolvedAt` minus `createdAt` on `Dispute` |
| Unresolved at period end | | | Trust: disputes not in a final state |

## Loss-ratio usage

Partial loss is a dispute settled with a split other than 0/100 or 100/0.

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Trades by agreed split (50/50, 70/30, other) | | | KPI: `created` trades, grouped by `buyerLossBps` on `Trade` |
| Disputes settled as a partial loss | | | Trust: disputes in a final state; split from the on-chain resolution |

## Trust scores

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Median `trustScore`, start and end | | | Trust: `ReputationScoreSnapshot` |
| Median change per wallet | | | Trust: last minus first snapshot in the period |
| Wallets whose score fell | | | Trust: negative change |
| Median `successRate` | | | Trust: `successRate` |

Wallets start at 50. The formula counts every finished dispute as lost by the
wallet that opened it, so a drop is not proof of bad conduct.

## Feedback

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Items received / resolved | | | Feedback: `status` |
| SLA breaches (open more than 7 days) | | | Feedback: `slaViolationAlertSentAt` is set |
| Median time to resolve | | | Feedback: `resolvedAt` minus `createdAt` |

| Theme | Items | Example (anonymised) | Follow-up issue |
|---|---|---|---|
| | | | |

## Retention

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Wallets with two or more trades | | | Trust: `totalTrades` >= 2 |
| Wallets trading in the final 30 days | | | KPI: `created` trades, by wallet on `Trade` |
| Funnel drop-off | | | Analytics: `funnel_step` |

## Decision

Choose one and cite the row or link behind each required item.

| Outcome | Choose when | Required evidence |
|---|---|---|
| **Expand** | Every target is met and nothing blocks a larger cohort | Results against every Scope target; no unresolved disputes past target; no open feedback SLA breach; no open P0 or P1 incident |
| **Hold** | Data is missing or inconclusive | The missing or missed metrics; what will be measured; a new review date |
| **Remediate** | A target was missed for a known cause, or funds or safety were at risk | The missed metrics; root cause or [postmortem](../postmortems/README.md); fix issues with owners; the check that will prove each fix |

- **Outcome:**
- **Evidence:**
- **Actions, owners and dates:**
- **Approved by:**

## Closure checklist

- [ ] Every slot is filled or marked "no data" with a reason
- [ ] Every result cites its source and its Scope target
- [ ] The report contains no personal data
- [ ] The decision cites all evidence required for its outcome
- [ ] The report is stored under `docs/releases/`

To close Phase 4, the same pull request must also:

- [ ] Attach a completed evaluation of a **real** cohort (the worked example does not count)
- [ ] Record an **Expand** decision
- [ ] Check the public pilot item in the [README roadmap](../../README.md#phase-4-mainnet--scale) and link the evaluation
