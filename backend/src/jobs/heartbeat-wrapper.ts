/**
 * Job Heartbeat Wrapper
 * 
 * Decorates job processors to automatically ping heartbeats
 * before/after execution and handle failures gracefully
 */

import { Job } from "bullmq";
import { jobHeartbeatService, JobType, HeartbeatPingData } from "../services/jobHeartbeat.service";
import { appLogger } from "../middleware/logger";
import { jobLeadership, LeadershipUnavailableError } from "../lib/jobLeadership";

export type JobProcessor<T = any> = (job: Job<T>) => Promise<any>;

/**
 * Result returned when a job run is skipped because this instance does not
 * hold (or could not acquire) leadership for the job type.
 */
export interface LeadershipSkippedResult {
  skipped: true;
  reason: "not_leader" | "leadership_unavailable";
  jobType: JobType;
}

function isLeadershipSkipped(result: unknown): result is LeadershipSkippedResult {
  return (
    typeof result === "object" &&
    result !== null &&
    (result as LeadershipSkippedResult).skipped === true
  );
}

/**
 * Acquire leadership for a job type, returning null when this instance should
 * not run the job (another instance is leader or Redis is unavailable).
 */
async function tryAcquireLeadership(
  jobType: JobType,
  jobId?: string,
): Promise<{ token: string; fencingToken: number } | null> {
  try {
    const lease = await jobLeadership.acquire(jobType, { jobId });
    if (!lease) {
      appLogger.info(
        { jobType, jobId },
        "[JobLeadership] Not leader for job type; skipping run",
      );
      return null;
    }
    return { token: lease.token, fencingToken: lease.fencingToken };
  } catch (err) {
    if (err instanceof LeadershipUnavailableError) {
      appLogger.warn(
        { jobType, jobId, error: err.message },
        "[JobLeadership] Leadership unavailable (Redis); pausing job run",
      );
      return null;
    }
    throw err;
  }
}

async function releaseLeadership(
  jobType: JobType,
  token: string,
  jobId?: string,
): Promise<void> {
  try {
    await jobLeadership.release(jobType, token);
  } catch (err) {
    appLogger.warn(
      { jobType, jobId, error: (err as Error).message },
      "[JobLeadership] Failed to release leadership",
    );
  }
}

/**
 * Wraps a job processor to add automatic heartbeat pinging
 * 
 * Usage:
 * const processor = withHeartbeat(
 *   JobType.RECONCILIATION,
 *   async (job) => {
 *     // Your job logic here
 *   }
 * );
 */
export function withHeartbeat(
  jobType: JobType,
  processor: JobProcessor,
): JobProcessor {
  return async (job: Job) => {
    const startTime = Date.now();
    let result: any;
    let error: Error | null = null;

    // Acquire leadership before doing any work. If another instance is leader
    // or Redis is unavailable, pause instead of running leaderless.
    const lease = await tryAcquireLeadership(jobType, job.id);
    if (!lease) {
      const skipped: LeadershipSkippedResult = {
        skipped: true,
        reason: "not_leader",
        jobType,
      };
      await jobHeartbeatService.ping(jobType, {
        status: "skipped",
        leadership: { isLeader: false, fencingToken: null },
      });
      return skipped;
    }

    try {
      // Ping job start
      await jobHeartbeatService.ping(jobType, {
        status: "started",
        leadership: { isLeader: true, fencingToken: lease.fencingToken },
      });

      // Execute job processor
      result = await processor(job);

      // Ping job completion
      const duration = Date.now() - startTime;
      await jobHeartbeatService.ping(jobType, {
        status: "completed",
        result,
        duration,
        leadership: { isLeader: true, fencingToken: lease.fencingToken },
      });

      appLogger.info(
        { jobType, jobId: job.id, durationMs: duration },
        "[JobHeartbeat] Job completed successfully",
      );

      return result;
    } catch (err) {
      error = err as Error;
      const duration = Date.now() - startTime;

      // Ping job failure
      await jobHeartbeatService.ping(jobType, {
        status: "failed",
        error: error.message,
        duration,
        leadership: { isLeader: true, fencingToken: lease.fencingToken },
      });

      appLogger.error(
        {
          jobType,
          jobId: job.id,
          durationMs: duration,
          error: error.message,
        },
        "[JobHeartbeat] Job failed",
      );

      throw error;
    } finally {
      await releaseLeadership(jobType, lease.token, job.id);
    }
  };
}

/**
 * Class decorator for job handlers
 * Usage:
 * @JobHeartbeatDecorator(JobType.RECONCILIATION)
 * class ReconciliationWorker {
 *   async process(job: Job) { ... }
 * }
 */
export function JobHeartbeatDecorator(jobType: JobType) {
  return function (constructor: Function) {
    const originalProcess = constructor.prototype.process;

    constructor.prototype.process = async function (job: Job) {
      const startTime = Date.now();

      const lease = await tryAcquireLeadership(jobType, job.id);
      if (!lease) {
        const skipped: LeadershipSkippedResult = {
          skipped: true,
          reason: "not_leader",
          jobType,
        };
        await jobHeartbeatService.ping(jobType, {
          status: "skipped",
          leadership: { isLeader: false, fencingToken: null },
        });
        return skipped;
      }

      try {
        await jobHeartbeatService.ping(jobType, {
          status: "started",
          leadership: { isLeader: true, fencingToken: lease.fencingToken },
        });

        const result = await originalProcess.call(this, job);

        const duration = Date.now() - startTime;
        await jobHeartbeatService.ping(jobType, {
          status: "completed",
          result,
          duration,
          leadership: { isLeader: true, fencingToken: lease.fencingToken },
        });

        return result;
      } catch (error) {
        const duration = Date.now() - startTime;
        await jobHeartbeatService.ping(jobType, {
          status: "failed",
          error: String(error),
          duration,
          leadership: { isLeader: true, fencingToken: lease.fencingToken },
        });
        throw error;
      } finally {
        await releaseLeadership(jobType, lease.token, job.id);
      }
    };

    return constructor;
  };
}
