/**
 * Job Heartbeat Integration Guide & Example
 * 
 * This file demonstrates how to integrate job heartbeat monitoring
 * into existing and new job workers
 */

import { Job } from "bullmq";
import { jobHeartbeatService, JobType } from "../../services/jobHeartbeat.service";
import { withHeartbeat } from "../../jobs/heartbeat-wrapper";
import { appLogger } from "../../middleware/logger";

/**
 * OPTION 1: Using the withHeartbeat wrapper function
 * 
 * This is the simplest approach - wrap your existing processor
 */
export async function exampleReconciliationWorker(job: Job): Promise<void> {
  // Your existing job logic
  appLogger.info("[ReconciliationWorker] Starting reconciliation");
  // ... do work ...
  appLogger.info("[ReconciliationWorker] Reconciliation complete");
}

export const wrappedReconciliationWorker = withHeartbeat(
  JobType.RECONCILIATION,
  exampleReconciliationWorker,
);

/**
 * OPTION 2: Manual heartbeat calls in your processor
 * 
 * Use this if you need fine-grained control over heartbeat timing
 */
export async function exampleTradeExpiryWorker(job: Job): Promise<void> {
  const startTime = Date.now();

  try {
    // Ping job start
    await jobHeartbeatService.ping(JobType.TRADE_EXPIRY, {
      status: "started",
    });

    // Your job logic
    appLogger.info("[TradeExpiryWorker] Scanning for expired trades");

    const expiredCount = 42; // Result of your work

    // Ping job completion
    const duration = Date.now() - startTime;
    await jobHeartbeatService.ping(JobType.TRADE_EXPIRY, {
      status: "completed",
      result: { expiredTradesProcessed: expiredCount },
      duration,
    });

    appLogger.info(
      { expiredCount, durationMs: duration },
      "[TradeExpiryWorker] Complete",
    );
  } catch (error) {
    // Ping job failure
    const duration = Date.now() - startTime;
    await jobHeartbeatService.ping(JobType.TRADE_EXPIRY, {
      status: "failed",
      error: String(error),
      duration,
    });

    appLogger.error(
      { error, durationMs: duration },
      "[TradeExpiryWorker] Failed",
    );

    throw error;
  }
}

/**
 * OPTION 3: Class-based with decorator
 * 
 * Use this for OOP-style job handlers (future enhancement)
 */
export class WebhookJobHandler {
  async process(job: Job): Promise<void> {
    appLogger.info("[WebhookJobHandler] Processing webhook delivery");
    // ... webhook logic ...
  }
}

/**
 * INTEGRATION CHECKLIST FOR EXISTING JOB WORKERS
 * 
 * For each existing job worker, follow these steps:
 * 
 * 1. Identify the job type (reconciliation, trade-expiry, webhook, etc.)
 *    - Find the corresponding JobType enum in jobHeartbeat.service.ts
 * 
 * 2. Add heartbeat pinging:
 *    a) Add "started" ping at the beginning:
 *       await jobHeartbeatService.ping(JobType.YOUR_JOB, { status: "started" });
 * 
 *    b) Add "completed" ping on success:
 *       await jobHeartbeatService.ping(JobType.YOUR_JOB, {
 *         status: "completed",
 *         result: { /* your result data */ },
 *         duration: Date.now() - startTime,
 *       });
 * 
 *    c) Add "failed" ping on error:
 *       await jobHeartbeatService.ping(JobType.YOUR_JOB, {
 *         status: "failed",
 *         error: error.message,
 *         duration: Date.now() - startTime,
 *       });
 * 
 * 3. Test by running the job and verifying heartbeat in DB:
 *    SELECT * FROM JobHeartbeat WHERE jobType = 'your-job-type';
 * 
 * 4. Verify heartbeat dashboard shows the job:
 *    GET /health/jobs
 * 
 * EXAMPLE: Updating reconciliation.worker.ts
 * ============================================
 * 
 * Before:
 * ```
 * export async function processReconciliationJob(
 *   job: Job<ReconciliationJobData>,
 * ): Promise<ReconciliationResult> {
 *   const result = performReconciliation();
 *   return result;
 * }
 * ```
 * 
 * After:
 * ```
 * export async function processReconciliationJob(
 *   job: Job<ReconciliationJobData>,
 * ): Promise<ReconciliationResult> {
 *   const startTime = Date.now();
 * 
 *   try {
 *     // Ping job start
 *     await jobHeartbeatService.ping(JobType.RECONCILIATION, {
 *       status: "started",
 *     });
 * 
 *     // Your existing logic
 *     const result = performReconciliation();
 * 
 *     // Ping job completion
 *     await jobHeartbeatService.ping(JobType.RECONCILIATION, {
 *       status: "completed",
 *       result: { 
 *         discrepancies: result.discrepancies.length,
 *         resolved: result.resolved 
 *       },
 *       duration: Date.now() - startTime,
 *     });
 * 
 *     return result;
 *   } catch (error) {
 *     // Ping job failure
 *     await jobHeartbeatService.ping(JobType.RECONCILIATION, {
 *       status: "failed",
 *       error: error.message,
 *       duration: Date.now() - startTime,
 *     });
 *     throw error;
 *   }
 * }
 * ```
 * 
 * MONITORING
 * ==========
 * 
 * 1. Health dashboard: GET /health/jobs
 * 2. Specific job: GET /health/jobs/{jobType}
 * 3. Detailed analytics: GET /health/jobs/dashboard
 * 4. Manual reset failures: POST /health/jobs/{jobType}/reset-failures
 * 
 * ALERTING
 * ========
 * 
 * The system will automatically trigger alerts when:
 * - A job misses its heartbeat by more than the grace period (5 minutes)
 * - A job has 3+ consecutive failures
 * - A scheduler is detected as dead (all jobs stale)
 * - Leadership for a job cannot be acquired because Redis is unavailable
 *   (see "LEADERSHIP" below and docs/redis-resilience.md)
 * 
 * LEADERSHIP (SINGLETON EXECUTION ACROSS REPLICAS)
 * ================================================
 * 
 * When the backend runs more than one replica, every scheduled worker must
 * execute at most once per tick across all instances. This is enforced by
 * the distributed lock helper in backend/src/lib/jobLeadership.ts, which is
 * wired into backend/src/jobs/queue.ts and backend/src/jobs/heartbeat-wrapper.ts.
 * 
 * Automatic participation
 * -----------------------
 * You do NOT need to call the leadership helper from individual workers.
 * Any processor registered through the queue or wrapped with `withHeartbeat`
 * automatically:
 * 
 *   1. Attempts to acquire the leadership lock for its JobType before the
 *      scheduled tick runs.
 *   2. Renews the lease while the tick is in progress.
 *   3. Releases the lock on completion, or during graceful shutdown via
 *      backend/src/lib/shutdown.ts.
 * 
 * If a worker is not the leader for the current tick, the tick is skipped
 * (the processor is not invoked) and a "skipped" heartbeat is recorded.
 * 
 * Lease, renewal and fencing semantics
 * ------------------------------------
 * - Locks are issued with a random owner token (per instance + per worker).
 *   Only the holder of the token may renew or release the lock; a release
 *   with a mismatched token is rejected.
 * - Each lock carries a lease TTL (default: JOB_LEADERSHIP_LEASE_MS, 30s).
 *   If the leader crashes or stops renewing, the lease expires and another
 *   instance can acquire leadership on the next tick.
 * - While a tick is running, the leader renews the lease at roughly one
 *   third of the TTL so leadership is not lost mid-run.
 * - Every acquisition returns a monotonically increasing fencing token.
 *   The token is recorded in heartbeats and job health responses so stale
 *   leaders (whose lease expired) can be detected and their writes fenced.
 * - On graceful shutdown the leader stops renewing and releases its lock
 *   immediately, allowing a follower to take over without waiting for the
 *   full lease window (see docs/graceful-shutdown.md).
 * 
 * Redis unavailability
 * --------------------
 * Leadership requires Redis. Per backend/src/lib/redisPolicy.ts and
 * docs/redis-resilience.md, workers PAUSE rather than run leaderless when
 * Redis is unavailable:
 * 
 * - If the lock cannot be acquired because Redis is down or unreachable,
 *   the tick is skipped and a "paused" heartbeat is recorded.
 * - No worker falls back to running without a lock, so work is never
 *   duplicated across replicas.
 * - An alert is registered in backend/src/config/alertRegistry.ts
 *   (job_leadership_unavailable) so operators are notified.
 * - Once Redis recovers, leadership is re-acquired automatically on the
 *   next scheduled tick.
 * 
 * Leadership in heartbeats and job health
 * ---------------------------------------
 * Heartbeats written through jobHeartbeatService include leadership state:
 * 
 *   {
 *     "status": "completed",
 *     "leadership": {
 *       "isLeader": true,
 *       "fencingToken": 42,
 *       "leaseExpiresAt": "2024-01-01T00:00:30.000Z",
 *       "instanceId": "backend-7f9c"
 *     }
 *   }
 * 
 * The job health endpoints expose the same information per worker:
 * 
 * - GET /health/jobs            -> leadership block per jobType
 * - GET /health/jobs/{jobType}  -> current leader, fencing token, lease expiry
 * - GET /health/detail          -> aggregated leadership summary
 * 
 * A job whose leadership is "paused" (Redis unavailable) or whose lease is
 * held by another instance will report `isLeader: false`; this is expected
 * on followers and is not an error.
 */

/**
 * Example: How to verify heartbeat in production
 */
export async function verifyHeartbeatIntegration(): Promise<void> {
  // Get all job health statuses
  const allHealth = await jobHeartbeatService.getAllJobHealth();

  console.log("Job Health Report:");
  console.log("==================");

  allHealth.forEach((job) => {
    const icon =
      job.status === "healthy"
        ? "✅"
        : job.status === "stale"
          ? "⚠️ "
          : "❌";

    console.log(`${icon} ${job.jobType}`);
    console.log(`   Status: ${job.status}`);
    console.log(`   Last Beat: ${job.lastHeartbeat.toISOString()}`);
    console.log(`   Next Expected: ${job.nextExpectedAt.toISOString()}`);
    console.log(`   Time Since: ${Math.floor(job.timeSinceLastBeat / 1000)}s`);
    console.log(`   Failures: ${job.failureCount}`);
    console.log();
  });
}

/**
 * Startup checklist
 * ================
 * 
 * In your backend/src/index.ts, add this during initialization:
 * 
 * // 1. Initialize job heartbeat registry
 * await jobHeartbeatService.initializeJobRegistry();
 * appLogger.info("[App] Job heartbeat registry initialized");
 * 
 * // 2. Start the job watchdog (runs every 2 minutes)
 * if (process.env.JOB_WATCHDOG_ENABLED !== "false") {
 *   await jobWatchdogQueue.add(
 *     "continuous",
 *     { checkInterval: 120000 },
 *     {
 *       repeat: {
 *         every: 120000, // Every 2 minutes
 *       },
 *     }
 *   );
 *   appLogger.info("[App] Job watchdog started");
 * }
 * 
 * // 3. Register the health routes
 * app.use("/health", createJobHealthRoutes());
 * appLogger.info("[App] Job health routes registered");
 * 
 * // 4. Leadership is acquired automatically by the queue/heartbeat wrapper.
 * //    Ensure graceful shutdown releases leadership locks:
 * //    registerJobLeadershipShutdown() is called by backend/src/lib/shutdown.ts.
 */
