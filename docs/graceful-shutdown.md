# Graceful Shutdown

The backend performs an **ordered, logged, bounded** shutdown on `SIGTERM`/`SIGINT`
so that deploys and scale-downs do not drop webhook jobs or miss Soroban events.

Without this, every deployment ran the risk of:

- **Dropped in-flight webhook jobs** — BullMQ workers were cut off mid-job.
- **Event-listener gaps** — the Soroban polling loop was stopped fire-and-forget,
  losing the in-flight poll window and risking missed events between restarts.
- **Abrupt HTTP connection teardown** — in-flight requests were killed instantly,
  producing 5xx spikes during rolling deploys.

## Shutdown sequence

On signal, `ShutdownOrchestrator` (in `backend/src/lib/shutdown.ts`) runs these
steps in order:

1. **Set shutdown flag** — readiness probe (`/health/ready`) immediately returns
   `503`, so the load balancer stops routing traffic to this pod.
2. **Close HTTP server** — stops accepting new connections and **drains in-flight
   requests** up to the drain timeout.
3. **Drain event listener** — `EventListenerService.drain()` stops the poll loop
   and **awaits any in-flight poll** to complete, then logs the last-processed
   ledger cursor. On restart the loop **resumes from that cursor + 1** (no gap).
4. **Drain BullMQ workers** — `WorkerShutdownManager` (in
   `backend/src/jobs/workerShutdown.ts`) first pauses all registered workers
   (`worker.pause(true)`) so no new jobs are claimed, then drains active jobs in
   parallel via `worker.close(false)` bounded by `SHUTDOWN_DRAIN_TIMEOUT_MS`. If
   a worker exceeds the drain budget, it falls back to `worker.close(true)` so
   shutdown still proceeds to close downstream resources cleanly. BullMQ jobs
   remain durable in Redis, so requeued/incomplete jobs resume after restart.
5. **Close dead-letter and producer queue connections** — closes all lazily
   created dead-letter queues (`closeDeadLetterQueues`), all BullMQ producer
   queues (`closeAllQueues`), and all tracked queue Redis connections
   (`closeAllQueueConnections`).
6. **Disconnect Redis** — the shared cache client.
7. **Disconnect Prisma/Postgres**.

Every step is bounded by `SHUTDOWN_DRAIN_TIMEOUT_MS` (default 20s). If an
individual step fails or times out, the error is logged and shutdown continues
closing remaining external resources before exiting with code `1`. A hard
`SHUTDOWN_FORCE_EXIT_TIMEOUT_MS` (default 30s) timer guarantees the process exits
even if a step hangs — the whole sequence is guaranteed `< 30s`.

## Job leadership

When more than one backend replica runs, scheduled workers (outbox scan,
reconciliation, trade expiry, webhook delivery, …) must not execute the same
tick concurrently. Leadership is coordinated through Redis by
`backend/src/lib/jobLeadership.ts` and wired in automatically by
`backend/src/jobs/queue.ts` and `backend/src/jobs/heartbeat-wrapper.ts`, so
individual workers do not need to opt in.

### Semantics

- **One leader per job.** Each job name has its own lock key
  (`job:leadership:<jobName>`). A worker acquires the lock with `SET NX PX`
  before each scheduled run; only the holder executes the tick.
- **Token-issued locks.** Every acquisition generates a unique random token.
  Renewal and release are compare-and-set operations against that token, so a
  worker whose lease expired (and was taken over by another replica) can never
  renew or release someone else's lock.
- **Renewal leases.** While a worker holds leadership it renews the lease on a
  timer at roughly one third of the TTL. If renewal fails (Redis error or the
  key is gone), the worker treats leadership as lost and stops scheduling work
  until it can re-acquire.
- **Fencing tokens.** Each successful acquisition also increments a monotonic
  fencing token stored alongside the lock. The token is passed to the job
  handler and recorded in heartbeat/health state so downstream writes can reject
  stale leaders.
- **Pause on Redis unavailability.** Per `backend/src/lib/redisPolicy.ts` and
  `docs/redis-resilience.md`, workers **pause rather than run leaderless** when
  Redis cannot be reached. A worker that cannot acquire or renew leadership
  skips the tick and logs the reason; it never falls back to running
  uncoordinated. Alerts are registered in `backend/src/config/alertRegistry.ts`
  when leadership is unavailable for longer than the configured threshold.

### Lease durations

| Setting | Default | Description |
|---|---|---|
| `JOB_LEADERSHIP_TTL_MS` | `30000` | Lock lease TTL; also the worst-case takeover window after a crash |
| `JOB_LEADERSHIP_RENEW_INTERVAL_MS` | `10000` | Renewal cadence (must be well below the TTL) |
| `JOB_LEADERSHIP_ACQUIRE_TIMEOUT_MS` | `2000` | Max time to wait for a Redis acquire call before pausing the tick |

### Shutdown hand-off

During graceful shutdown the leader releases its locks in step 5 (above), after
in-flight work is drained and before Redis is disconnected. A follower polling
for leadership then acquires the lock on its next attempt — typically within one
scheduler tick — instead of waiting out the full lease TTL. If the process dies
without running shutdown (e.g. `SIGKILL`), the lease expires after
`JOB_LEADERSHIP_TTL_MS` and a follower takes over.

### Observability

Current leadership per worker (holder instance, fencing token, lease expiry,
and whether the worker is paused) is exposed through
`backend/src/routes/job-health.routes.ts`,
`backend/src/routes/health.detail.routes.ts`, and
`backend/src/services/jobHeartbeat.service.ts`.

## Local development behavior

Sending `Ctrl+C` (SIGINT) or `kill` (SIGTERM) to `npm run dev` triggers the same
ordered sequence. You can observe it in the logs:

```
Shutdown sequence initiated
HTTP server drained
[EventListener] Drained { lastLedger: 12345 }
Service stopped { service: "reconciliation-worker" }
...
Shutdown complete — exiting
```

Because BullMQ jobs live in Redis and the event listener resumes from its cursor,
**no jobs or events are lost** across a local restart.

## Kubernetes behavior

The deployment manifest (`infra/k8s/backend-deployment.yaml`) is wired to the
shutdown sequence:

- **`startupProbe`** → `/health/startup` (critical deps + config + admin key).
- **`livenessProbe`** → `/health/live` (process-only, no I/O).
- **`readinessProbe`** → `/health/ready` (DB + Redis, and returns `503` once
  shutdown begins, de-listing the pod before the drain).
- **`preStop` hook** → sleeps 10s so the readiness probe has time to flip to
  `503` and the pod de-lists from the load balancer **before** SIGTERM fires.
- **`terminationGracePeriodSeconds: 45`** → comfortably covers the preStop sleep
  10s + the bounded `<30s` drain.

This means during a rolling deploy a terminating pod first stops receiving new
traffic (readiness flip), then drains in-flight requests and jobs. The rolling
update (`maxSurge: 1`, `maxUnavailable: 0`) guarantees a replacement pod is up
before the old one drains.

## Configuration

| Env var | Default | Description |
|---|---|---|
| `SHUTDOWN_DRAIN_TIMEOUT_MS` | `20000` | Per-step drain budget |
| `SHUTDOWN_FORCE_EXIT_TIMEOUT_MS` | `30000` | Hard deadline before `process.exit(1)` |
| `JOB_LEADERSHIP_TTL_MS` | `30000` | Job leadership lease TTL (worst-case takeover window) |
| `JOB_LEADERSHIP_RENEW_INTERVAL_MS` | `10000` | Job leadership lease renewal cadence |
| `JOB_LEADERSHIP_ACQUIRE_TIMEOUT_MS` | `2000` | Max wait for a leadership acquire call before pausing |

## Verification

A chaos-style integration test (`backend/src/__tests__/shutdown.graceful.test.ts`)
covers:

- Ordered, logged, bounded shutdown with in-flight services.
- Idempotent shutdown (double SIGTERM doesn't double-run).
- Force-exit when a service hangs.
- Event-listener drain returns the last cursor.
- Resume requests `startLedger = cursor + 1` after restart (no gap).
- The leader releases its job leadership lock during graceful shutdown and a
  follower takes over within the lease window.

Leadership unit tests live in `backend/src/lib/__tests__/jobLeadership.test.ts`
(single-leader election, lease expiry transfer, renewal, token-mismatch release).

Run with `npm test`.
