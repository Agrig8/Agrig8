# Pilot Feedback Pipeline

How pilot feedback is recorded, categorised, tracked against its SLA and reported
back to cooperatives. The code is the source of truth; this page describes it.

| Part | Source |
|---|---|
| Categories | [`pilotFeedbackTaxonomy.ts`](../backend/src/services/pilotFeedbackTaxonomy.ts), described in [pilot-feedback-taxonomy.md](../backend/docs/pilot-feedback-taxonomy.md) |
| SLA check | [`pilotFeedbackSla.service.ts`](../backend/src/services/pilotFeedbackSla.service.ts) |
| Scheduled job | [`pilotFeedbackSla.worker.ts`](../backend/src/jobs/workers/pilotFeedbackSla.worker.ts) |
| Alert routing | [`alertRegistry.ts`](../backend/src/config/alertRegistry.ts) |

## 1. Intake

**There is no feedback API or form yet.** No route creates, lists or resolves
feedback, so there is nothing to document in `docs/api/` or
`backend/src/docs/openapi.yaml`. Add both when an endpoint ships.

Until then, a pilot operator collects feedback from calls, messages and field
visits, and a backend maintainer adds each item to the `PilotFeedback` table. The
submitter must already have an account, because `submittedBy` references a user's
wallet address.

Leave phone numbers, ID numbers and other personal details out of `title` and
`content`. The title and the submitter's wallet address are included in SLA alerts.

## 2. Record shape

| Field | Meaning |
|---|---|
| `id` | Item number |
| `submittedBy` | Submitter's wallet address, lowercase |
| `title`, `content` | The feedback; categories are derived from both |
| `status` | `OPEN` (default), `RESOLVED` or `CLOSED` |
| `resolutionNotes` | What was done, optional |
| `createdAt` | When the SLA clock starts |
| `resolvedAt` | Set when the item is resolved or closed |
| `slaViolationAlertSentAt` | Set once the breach has been processed |
| `updatedAt` | Last change |

Deleting a user also deletes their feedback.

## 3. Categories

Categories are worked out from keywords and not stored. An item can have several.
Items matching none are reported as `uncategorized`; review those and extend the
keywords.

### Triage matrix

| Category | Covers | Proposed routing owner | SLA target | Escalation |
|---|---|---|---|---|
| `usability` | Confusing screens, navigation, onboarding | Frontend maintainers | 7 days (168 hours) | Pilot lead at the weekly review |
| `logistics` | Delivery, transport, storage, farm operations | Pilot operator | 7 days (168 hours) | Pilot lead at the weekly review |
| `contract` | Escrow, payment, release, refunds, disputes | Contract maintainers | 7 days (168 hours) | [incident-response.md](./runbooks/incident-response.md) at once if funds may be at risk |
| `uncategorized` | No keyword matched | Pilot operator | 7 days (168 hours) | Categorise by hand at the weekly review |

The code has one SLA for every category and does not route by category. The owners
are a proposal for the pilot lead to confirm; maintainer groups are defined in
[pr-review-ownership.md](./governance/pr-review-ownership.md). An item with several
categories goes to the first match in this order: `contract`, `logistics`,
`usability`.

## 4. SLA clock

- The clock starts at `createdAt` and runs in calendar time, including weekends.
- Only `OPEN` items are checked. Changing the status is what stops the clock;
  adding `resolutionNotes` alone does not.
- An item is in breach once it has been open for more than **168 hours**. This is
  the default in `PilotFeedbackSLAService`; no environment variable changes it.
- The check runs at **06:00 and 18:00 UTC**, so a breach can go unnoticed for up
  to 12 hours.
- Each item is processed once. Reopening it does not trigger another alert unless
  `slaViolationAlertSentAt` is cleared.

## 5. Breach alerts and reporting

A breach sends a `pilot_feedback_sla_violation` alert, routed as a `ticket` with a
link to [incident-response.md](./runbooks/incident-response.md#severity-levels). It
contains `feedbackId`, `title`, `submittedBy`, `ageHours` and `slaHours`.

Each run logs `{ alerted, errors }`: items processed, and items that failed.

### Alerts can be missed

An item is marked as alerted even when no alert was delivered. This happens when:

- several items breach together: repeat alerts of one type are suppressed for
  `ALERT_COOLDOWN_MS` (5 minutes by default), so normally only the first is sent;
- `ALERT_WEBHOOK_URL` is not set; or
- the alert webhook returns an error or cannot be reached.

So `alerted` is not a count of delivered alerts. **Use the weekly query below, not
alerts, as the full list of overdue items.**

## 6. Weekly pilot-review artifact

The pilot operator prepares this for the weekly review in
[pilot-telemetry-plan.md](./pilot-telemetry-plan.md#review-cadence) and posts it in
the weekly pilot-review issue. No job generates it yet.

List overdue items with:

```sql
SELECT id, title, "createdAt", "slaViolationAlertSentAt"
FROM "PilotFeedback"
WHERE status = 'OPEN' AND "createdAt" < NOW() - INTERVAL '168 hours'
ORDER BY "createdAt";
```

Get the category counts by passing the week's items to
`aggregateFeedbackReport(items)`, which returns `total`, `byCategory`,
`uncategorized` and `itemIds`. An item in two categories counts in both, so the
category counts can add up to more than `total`.

```markdown
## Pilot feedback: week of YYYY-MM-DD

- New: _ | Resolved or closed: _ | Still open: _ | Past SLA: _
- By category: usability _, logistics _, contract _, uncategorized _

| Item | Category | Age | Owner | Next step |
|---|---|---|---|---|

Cooperatives to reply to this week:
Keywords to add:
```

## 7. Closing the loop

1. Tell the cooperative what was decided, through the channel they used.
2. Then set `resolutionNotes`, `resolvedAt` and `status`: `RESOLVED` if something
   was done, `CLOSED` if no action will be taken.

## Reviewer checklist

When this page or the feedback code changes, check that:

- [ ] the categories match `FEEDBACK_CATEGORIES`, plus `uncategorized`;
- [ ] the SLA matches the `slaHours` default in `PilotFeedbackSLAService`;
- [ ] the schedule matches `startPilotFeedbackSLACron()` in `backend/src/index.ts`;
- [ ] the alert type and routing match `alertRegistry.ts`; and
- [ ] any new endpoint is in `docs/api/` and `openapi.yaml`, and
      `node scripts/check-openapi-types-drift.mjs` passes.
