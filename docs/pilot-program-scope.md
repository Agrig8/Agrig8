# Pilot Program Scope and Success Metrics

Issue: #361. **Status: draft.**

> **Every number on this page is proposed and needs approval** from the pilot owner:
> cohort sizes, durations, targets and thresholds. None comes from real usage yet.

This page covers what the pilot is, how it grows, and how we decide whether it worked.
Setting up participants is covered in [Pilot Onboarding](./pilot-onboarding.md).

## Who takes part

| Profile | Region | Crops | Members | First cohort |
|---|---|---|---|---|
| A. Grain cooperative | Kano, Nigeria | Maize, sorghum, millet | 50–200 | 1 |
| B. Root and tuber cooperative | Benue, Nigeria | Yam, cassava | 50–300 | 2 |
| C. Vegetable cooperative | Kaduna or Plateau, Nigeria | Tomato, pepper, onion | 30–150 | 3 |

Grain comes first because it keeps well, so a slow payment or dispute does not spoil the
goods. Perishable crops come last.

A cooperative needs a named coordinator, at least one regular buyer, and members with
phones or shared devices that can run a Stellar wallet.

## Cohorts

| | Cohort 1 | Cohort 2 | Cohort 3 |
|---|---:|---:|---:|
| Cooperatives | 1 | 3 | 8 |
| Sellers | 10 | 30 | 80 |
| Buyers | 3 | 10 | 25 |
| Mediators | 2 | 3 | 6 |
| Length | 4 weeks | 6 weeks | 8 weeks |
| Profiles | A | A, B | A, B, C |

Each cohort starts only after the one before it passes its review. Earlier cooperatives
stay in the pilot and count towards the next cohort's totals.

## Trades that are excluded

- Above the pilot limit, proposed at 500 USDC per trade. The backend enforces it through
  `PILOT_MAX_TRADE_AMOUNT_USDC`.
- Across a national border.
- Where the buyer and seller are the same person or business.
- Where a mediator is a relative, employee or business partner of either party.
- Perishable crops before cohort 3.
- Goods that are illegal or need a licence the seller does not hold.
- Involving anyone who has not finished [onboarding](./pilot-onboarding.md).

Only the first exclusion is enforced in software. The coordinator checks the others.

## Success metrics

Each metric is measured from the first to the last day of a cohort. The baseline is zero
because there is no earlier usage, except for trust score, which starts at 50.

| # | Metric | Baseline | Cohort 1 target | Cohort 2 target | Cohort 3 target |
|---|---|---:|---:|---:|---:|
| M1 | Escrows created and funded | 0 | 20 | 100 | 400 |
| M2 | Escrow volume released, USDC | 0 | 4,000 | 25,000 | 100,000 |
| M3 | Dispute rate (disputed ÷ funded) | none | ≤ 10% | ≤ 10% | ≤ 8% |
| M4 | Median time to resolve a dispute | none | ≤ 72 hours | ≤ 72 hours | ≤ 48 hours |
| M5 | Median change in seller trust score | 0 (from 50) | +10 | +10 | +15 |
| M6 | Disputes settled as a partial loss | 0 | 1 | 5 | 15 |

**M2 in XLM:** report the USDC total converted at the rate on the cohort's last day.
There is no separate XLM metric.

**M5:** also report the lowest, 25th percentile, 75th percentile and highest change. A
completed trade adds 5 points, so +10 is about two completed trades.

### Go/no-go

Between "go" and "no-go", extend the cohort by two weeks and review again.

| # | Go | No-go |
|---|---|---|
| M1 | ≥ 80% of target | < 50% of target |
| M2 | ≥ 80% of target | < 50% of target |
| M3 | At or below target | > 20% |
| M4 | At or below target | > 120 hours |
| M5 | At or above target | Median below 0 |
| M6 | Every partial settlement paid the amounts the contract calculated | Any payment was wrong |

If there are no disputes, M4 and M6 count as "go". Run a practice dispute before the next
cohort so the process has still been tested.

**Move to the next cohort when** all of these are true:

- No metric is at "no-go", and at least five of the six are at "go".
- No participant has lost funds through a fault in Amana.
- No SLO has used up its error budget ([SLO policy](./slo.md)).
- The next cohort's mediators have finished onboarding.

**Stop new trades straight away** if funds are lost or paid to the wrong person. Restart
only after a written review.

## Where the numbers come from

| # | Source | Notes |
|---|---|---|
| M1 | `innov8_trades_total{event="funded"}`, on the [Pilot Coverage dashboard](./dashboards.md#pilot-coverage-dashboard) | Don't use `event="created"`: it counts a trade when it is saved and again when it is confirmed |
| M2 | `innov8_trade_gmv_usdc_cents_sum{outcome="released"}`, on the same dashboard | Leaves out refunded and open trades. See the [KPI catalog](../backend/docs/business-kpi-metrics.md) |
| M3 | `innov8_trades_total`, `event="disputed"` ÷ `event="funded"` | See the [KPI catalog](../backend/docs/business-kpi-metrics.md) |
| M4 | Time between the `DisputeInitiated` and `DisputeResolved` contract events for each trade ([event schema](./event-schema.md)) | Worked out by hand; no dashboard panel yet |
| M5 | `GET /users/{address}/reputation` ([API](./api/reputation.md)) | Scores are only saved when viewed. Request each seller's score on the first and last day |
| M6 | `innov8_settlement_outcomes_total`, split settlements on the Pilot Coverage "Settlement mix" panel | Check amounts against the `DisputeResolved` event |

The KPI catalog and SLO policy write these metrics with an `amana_` prefix. The backend
exports them as `innov8_`.

The metrics cover the whole deployment. Run the pilot on its own deployment, or other
activity will be counted too.

### Pilot metrics are not SLOs

[SLOs](./slo.md) ask whether the system is working. Pilot metrics ask whether it is useful
to cooperatives. The system can meet every SLO while the pilot fails, and the reverse.

They also treat disputes differently. A dispute counts against the payout SLO, but a
dispute settled fairly is a good result for the pilot.

## Gaps to close before cohort 1

- [ ] Approve the numbers on this page and name a pilot owner.
- [ ] Add a dashboard panel for dispute resolution time (M4).
- [ ] Schedule trust-score snapshots so M5 does not rely on someone viewing profiles.
- [ ] Complete the backend tasks in
      [Pilot Onboarding](./pilot-onboarding.md#follow-up-backend-tasks).
