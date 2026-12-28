# Admin Clawback Function Specification

Implements emergency clawback helper for administrative asset recovery.

## Interaction with an in-flight dispute

`admin_clawback` and the timelocked `queue_clawback` / `execute_clawback`
pair are **allowed** on a `Disputed` trade. Eligibility (`Funded` or
`Disputed`) is enforced when the clawback is executed, not when it is queued.

| Situation | Result |
|-----------|--------|
| Partial clawback while `Disputed` | Trade stays `Disputed` on the reduced `amount`; the mediator can still `resolve_dispute`, which distributes only the remaining escrow. |
| Full clawback while `Disputed` | Trade becomes `Cancelled` with `amount == 0`; the dispute is closed and `resolve_dispute` is rejected afterwards. |
| Clawback queued while `Funded`, trade disputed before execution | Executes against the `Disputed` trade as above. |
| Clawback queued, trade resolved (`Completed`) before execution | `execute_clawback` is rejected with "Trade must be in Funded or Disputed status for clawback"; nothing is transferred and the operation stays unexecuted. |

These rules are enforced by `execute_clawback` / `admin_clawback` in
`contracts/amana_escrow/src/lib.rs` and covered by the tests in
`contracts/amana_escrow/tests/partial_clawback_tests.rs`.

## Emitted events (Issue #277)

Every clawback lifecycle transition now emits exactly one structured, decodable event. The table below maps each contract function to its primary event topic.

| Function | Topic | Event struct | Key fields |
|---|---|---|---|
| `set_clawback_enabled(true/false)` | `CLWCHG` | `ClawbackEnabledChangedEvent` | `enabled`, `admin`, `timestamp`, `schema_version` |
| `queue_clawback(trade_id, amount, dest)` | `CLWQUE` | `ClawbackQueuedEvent` | `operation_id`, `trade_id`, `clawback_amount`, `destination`, `queued_at`, `execute_after`, `admin` |
| `cancel_queued_operation(op_id)` (clawback) | `CLWCAN` | `ClawbackCancelledEvent` | `operation_id`, `trade_id`, `cancelled_at`, `admin` |
| `execute_clawback(op_id)` (timelocked) | `CLWBCK` | `ClawbackExecutedEvent` | `trade_id`, `clawback_amount`, `remaining_amount`, `destination`, `admin`, `schema_version` |
| `admin_clawback(trade_id, amount, dest)` | `CLWBCK` + `ADMEXE` | `ClawbackExecutedEvent` + `AdminClawbackExecutedEvent` | same as above; `ADMEXE` adds `partial` flag |

> **Note on `cancel_queued_operation`:** the generic `TimelockOperationCancelled` (`TLKCAN`) event is still emitted for all operation types. The `ClawbackCancelledEvent` (`CLWCAN`) is additionally emitted only when the cancelled operation is a clawback, so subscribers can filter without inspecting the full operation payload.

> **Backward compatibility:** `CLWBCK` and the legacy `stream_clawback` symbol alias continue to map to `EventType.StreamClawback` in the backend decoder. The new `ADMEXE` topic provides a richer subscription path for the immediate admin-clawback path specifically.
