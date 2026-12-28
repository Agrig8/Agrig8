# Pilot Evaluation: Demo Data (Worked Example)

> **Not a real pilot result.** This example fills in the
> [evaluation template](../governance/pilot-evaluation-template.md) from the demo
> records in [`backend/prisma/seed.ts`](../../backend/prisma/seed.ts). It cannot be
> used to close Phase 4.

## Overview

The demo cohort has one buyer, one seller and one mediator, with one funded and
one disputed trade. The data is too thin to judge, so the decision is **Hold**.

- **Cohort:** Seeded pilot demo (`demo_funded`, `demo_disputed`)
- **Period:** None; seed data covers no real time period
- **Prepared by / reviewed by:** Example only
- **Decision:** Hold

## Feature

### Participation

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Wallets signed in | No data: seeding does not sign in | Pending #361 | Analytics: `auth_event` |
| Wallets with at least one trade | 2 (buyer and seller) | Pending #361 | Trust: `totalTrades` |
| Sign-in failures | No data | Pending #361 | Analytics: `auth_event` |

### Escrow volume

Counts come from the seeded trade records, because seeding does not emit KPI metrics.

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Trades created | 2 | Pending #361 | KPI: `created` |
| Trades funded | 2 (250 and 120 USDC; one later disputed) | Pending #361 | KPI: `funded` |
| Trades released | 0 | Pending #361 | KPI: `released` |
| Settled value (USDC) | 0 | Pending #361 | KPI: `innov8_trade_gmv_usdc_cents` |
| Time to fund and to release | No data: seeded trades have no funding timestamps | Pending #361 | KPI: `innov8_trade_time_to_*_ms` |

### Disputes

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Trades disputed | 1 | Pending #361 | KPI: `disputed` |
| Dispute rate | 50% (1 of 2) | Pending #361 | KPI: disputed / funded |
| Resolution time | No data: none resolved | Pending #361 | Trust: disputes in a final state |
| Unresolved at period end | 1 (under review) | Pending #361 | Trust: disputes not in a final state |

### Loss-ratio usage

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Trades by agreed split | 50/50: 2 | Pending #361 | KPI: `created`, by `buyerLossBps` |
| Disputes settled as a partial loss | 0: none settled | Pending #361 | Trust: disputes in a final state |

### Trust scores

Calculated by hand from the dictionary formula; the seed creates no snapshots.

| Wallet | Start | End | Change | Working |
|---|---|---|---|---|
| Buyer | 50 | 48 | -2 | One dispute opened (-2); none finished; no completed trades |
| Seller | 50 | 50 | 0 | No completed trades and no disputes opened |

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Median change per wallet | -1 | Pending #361 | Trust: `trustScore` |
| Wallets whose score fell | 1 | Pending #361 | Trust: `trustScore` |
| Median `successRate` | No data: not calculated for this example | Pending #361 | Trust: `successRate` |

### Feedback

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Items received / resolved | No data: none seeded | Pending #361 | Feedback (pending #364) |
| SLA breaches | No data | Pending #361 | Feedback (pending #364) |
| Median time to resolve | No data | Pending #361 | Feedback (pending #364) |

### Retention

| Metric | Result | Target (Scope) | Source |
|---|---|---|---|
| Wallets with two or more trades | 2 | Pending #361 | Trust: `totalTrades` |
| Wallets trading in the final 30 days | No data: no real period | Pending #361 | KPI: `created` |
| Funnel drop-off | No data | Pending #361 | Analytics: `funnel_step` |

### Decision

- **Outcome:** Hold
- **Evidence:** No trade was released, the only dispute is unresolved, there is no
  feedback, and the scope targets are not published.
- **Actions:** Publish targets (#361), deliver the feedback report (#364), then
  evaluate a real cohort.
- **Approved by:** Not applicable (example)

### Docs

- `docs/governance/pilot-evaluation-template.md`: the template
- `docs/releases/2026-12-22-pilot-evaluation-example.md`: this example

### Infra & operations

- None

## Verification

- [x] Every slot is filled or marked "no data" with a reason
- [x] The report contains no personal data
- [ ] Results compared with Scope targets (pending #361)
- [ ] Usable for Phase 4 closure (no: demo data)

## Related Issues

- Closes #380
