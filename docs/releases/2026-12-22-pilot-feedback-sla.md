# Release Note — Pilot Feedback SLA Monitoring

## Overview

Flags pilot feedback that has been open longer than its SLA (7 days by default) and
alerts through the existing alert service, so pilot participants are not left
without an answer. This note replaces `PILOT_FEEDBACK_SLA_IMPLEMENTATION.md`, which
was in the repository root. It is dated when it was moved here; the feature shipped
earlier.

## Feature

### Admin features

- None. There are no feedback endpoints yet.

### Contract changes

- None.

### Backend changes

- `PilotFeedback` model (migration `pilot_feedback`) with an `OPEN`, `RESOLVED` or
  `CLOSED` status, resolution notes, and `slaViolationAlertSentAt`. Indexed on
  `(status, createdAt)` and `(submittedBy, createdAt)`.
- `PilotFeedbackSLAService.checkSLAViolations()` finds `OPEN` items past the SLA
  that have not been processed, dispatches an alert for each, marks them, and
  returns `{ alerted, errors }`.
- Alert type `pilot_feedback_sla_violation`, routed as a `ticket`.
- Queue `pilot-feedback-sla-check` and its worker, which logs and rethrows errors.

### Docs

- `docs/releases/2026-12-22-pilot-feedback-sla.md` — this release note
- `docs/pilot-feedback-pipeline.md` — the full pipeline, including known limits
- `backend/docs/pilot-feedback-taxonomy.md` — feedback categories

### Infra & operations

- Deployment: backend service, with the `pilot_feedback` database migration
- Schedule: 06:00 and 18:00 UTC, started with the backend
- Configuration: alerts are sent only when `ALERT_WEBHOOK_URL` is set
- Known limit: an item can be marked as alerted when its alert was not delivered;
  see `docs/pilot-feedback-pipeline.md` section 5

## Verification

Tests that cover this feature:

- `backend/src/services/__tests__/pilotFeedbackSla.service.test.ts`
- `backend/src/__tests__/pilotFeedbackSla.worker.test.ts`
- `backend/src/__tests__/alertRegistry.test.ts`

`backend/scripts/verify-pilot-feedback-sla.js` checks that the parts are in place.

## Related Issues

- #364 — moved this note from the repository root
