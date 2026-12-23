import { Queue, Worker, type Processor } from 'bullmq';
import IORedis from 'ioredis';
import { appLogger } from '../middleware/logger';
import {
  acquireLeadership,
  releaseLeadership,
  type JobType,
  type LeadershipHandle,
} from '../lib/jobLeadership';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

const queueConnections: IORedis[] = [];

/**
 * Queue resilience: BullMQ connections auto-reconnect with exponential backoff.
 * Consumers resume cleanly after reconnect — jobs are durable in Redis and
 * workers re-attach. See docs/redis-resilience.md#queue-consumers
 */
export function createQueueConnection(): IORedis {
  const conn: IORedis = new IORedis(REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    // Reconnect strategy: exponential backoff up to 5s, 20 retries then error
    retryStrategy(times: number) {
      if (times > 20) {
        appLogger.error({ times }, "Queue Redis retry exhausted — giving up");
        return null;
      }
      const delay = Math.min(times * 200, 5000);
      appLogger.warn({ times, delay }, "Queue Redis reconnecting");
      return delay;
    },
  } as any);

  (conn as any).on("error", (err: Error) => {
    appLogger.error({ err: err.message }, "Queue Redis connection error");
  });
  (conn as any).on("close", () => {
    appLogger.warn("Queue Redis connection closed — will reconnect");
  });
  (conn as any).on("reconnecting", () => {
    appLogger.info("Queue Redis reconnecting");
  });
  (conn as any).on("ready", () => {
    appLogger.info("Queue Redis ready — consumers will resume");
  });

  queueConnections.push(conn);
  return conn;
}

/**
 * Close all queue producer Redis connections.
 * Called during graceful shutdown after workers have been drained.
 */
export async function closeAllQueueConnections(): Promise<void> {
  await releaseAllJobLeadership();
  const results = await Promise.allSettled(
    queueConnections.map((conn) => conn.quit()),
  );
  const failures = results.filter((r) => r.status === "rejected");
  if (failures.length > 0) {
    appLogger.warn(
      { count: failures.length },
      "Some queue Redis connections failed to close cleanly",
    );
  }
  queueConnections.length = 0;
}

export interface WebhookJobData {
  tradeId: string;
  event: string;
  status: string;
  payload: Record<string, unknown>;
}

export interface NotificationJobData {
  userAddress: string;
  type: 'in_app' | 'email' | 'push';
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface ExportJobData {
  requestedBy: string;
  format: 'csv' | 'json';
  tradeIds?: string[];
  filters?: Record<string, unknown>;
}

export interface WebhookPurgeJobData {
  /** Retention period in days. Defaults to WEBHOOK_DELIVERY_RETENTION_DAYS env var or 30. */
  retentionDays?: number;
  /** Number of rows to delete per batch. Defaults to 500. */
  batchSize?: number;
}

const defaultJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 2000 },
};

export const webhookQueue = new Queue<WebhookJobData>('webhooks', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export const notificationQueue = new Queue<NotificationJobData>('notifications', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export const exportQueue = new Queue<ExportJobData>('exports', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export interface TradeExpirySweepJobData {
  batchSize?: number;
}

export const tradeExpiryQueue = new Queue<TradeExpirySweepJobData>('trade-expiry', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export interface PiiScanJobData {
  scanId?: string;
}

export const piiScanQueue = new Queue<PiiScanJobData>('pii-log-scan', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export const webhookSecretPurgeQueue = new Queue<Record<string, never>>('webhook-secret-purge', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export interface ReconciliationSweepJobData {
  sweepId?: string;
}

export const reconciliationQueue = new Queue<ReconciliationSweepJobData>('reconciliation', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export const webhookPurgeQueue = new Queue<WebhookPurgeJobData>('webhook-purge', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export interface PilotFeedbackSLACheckJobData {
  batchSize?: number;
}

export const pilotFeedbackSlaCheckQueue = new Queue<PilotFeedbackSLACheckJobData>('pilot-feedback-sla-check', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

export interface TreasuryReconciliationJobData {
  triggeredBy?: string;
}

export const treasuryReconciliationQueue = new Queue<TreasuryReconciliationJobData>('treasury-reconciliation', {
  connection: createQueueConnection(),
  defaultJobOptions,
});

/**
 * Maps each BullMQ queue name to the logical job type used for distributed
 * leadership. Every worker under backend/src/jobs/workers/ is registered here
 * so that scheduled ticks are guarded by a single leader per job type.
 */
export const QUEUE_JOB_TYPES: Record<string, JobType> = {
  webhooks: 'webhook-delivery',
  notifications: 'notification-dispatch',
  exports: 'export-processing',
  'trade-expiry': 'trade-expiry',
  'pii-log-scan': 'pii-log-scan',
  'webhook-secret-purge': 'webhook-secret-purge',
  reconciliation: 'reconciliation',
  'webhook-purge': 'webhook-purge',
  'pilot-feedback-sla-check': 'pilot-feedback-sla-check',
  'treasury-reconciliation': 'treasury-reconciliation',
};

export function jobTypeForQueue(queueName: string): JobType {
  return QUEUE_JOB_TYPES[queueName] ?? (queueName as JobType);
}

/**
 * Tracks leadership handles held by workers so they can be released during
 * graceful shutdown (see backend/src/lib/shutdown.ts).
 */
const activeLeadership = new Map<string, LeadershipHandle>();
const leadershipWorkers = new Set<Worker>();

export function getActiveLeadershipHandles(): LeadershipHandle[] {
  return Array.from(activeLeadership.values());
}

/**
 * Wraps a BullMQ processor so that the worker acquires distributed leadership
 * for its job type before executing. When leadership cannot be acquired (another
 * replica is leader, or Redis is unavailable per docs/redis-resilience.md) the
 * tick is skipped rather than executed leaderless.
 */
export function withJobLeadership<T = any, R = any>(
  queueName: string,
  processor: Processor<T, R>,
): Processor<T, R> {
  const jobType = jobTypeForQueue(queueName);
  return async (job, token) => {
    const handle = await acquireLeadership(jobType);
    if (!handle) {
      appLogger.info(
        { jobType, jobId: job.id, queue: queueName },
        'Skipping scheduled tick — leadership not held',
      );
      return { skipped: true, reason: 'not-leader' } as unknown as R;
    }

    activeLeadership.set(jobType, handle);
    try {
      return await processor(job, token);
    } finally {
      activeLeadership.delete(jobType);
      await releaseLeadership(handle).catch((err) => {
        appLogger.warn(
          { err: (err as Error).message, jobType },
          'Failed to release job leadership after tick',
        );
      });
    }
  };
}

/**
 * Creates a leadership-aware BullMQ worker for the given queue. All workers
 * under backend/src/jobs/workers/ should be created through this helper so
 * leadership is acquired before each scheduled run and released on shutdown.
 */
export function createLeaderAwareWorker<T = any, R = any>(
  queueName: string,
  processor: Processor<T, R>,
  options: Omit<ConstructorParameters<typeof Worker>[2], 'connection'> & { connection?: IORedis } = {},
): Worker<T, R> {
  const { connection, ...rest } = options;
  const worker = new Worker<T, R>(queueName, withJobLeadership(queueName, processor), {
    ...rest,
    connection: connection ?? createQueueConnection(),
  });
  leadershipWorkers.add(worker);
  return worker;
}

/**
 * Release all leadership held by workers and close worker connections.
 * Called during graceful shutdown after workers have been drained.
 */
export async function releaseAllJobLeadership(): Promise<void> {
  const handles = getActiveLeadershipHandles();
  activeLeadership.clear();
  const results = await Promise.allSettled(handles.map((h) => releaseLeadership(h)));
  const failures = results.filter((r) => r.status === 'rejected');
  if (failures.length > 0) {
    appLogger.warn(
      { count: failures.length },
      'Some job leadership locks failed to release cleanly',
    );
  }
  for (const worker of leadershipWorkers) {
    await worker.close().catch(() => undefined);
  }
  leadershipWorkers.clear();
}
