import { Queue, Worker, Job } from 'bullmq';
import { createQueueConnection } from './queue';
import { appLogger } from '../middleware/logger';

export interface DeadLetterEntry {
  originalQueue: string;
  jobName: string;
  data: unknown;
  attemptsMade: number;
  errorClass: string;
  errorMessage: string;
  failedAt: string;
  /**
   * Optional machine-readable reason the job was dead-lettered. Workers that
   * distinguish retryable from permanent failures (e.g. the savings
   * contribution worker) set this so operators can triage without parsing
   * `errorMessage`.
   */
  failureReason?: string;
}

/**
 * Error subclass workers can throw to signal that a failure is permanent and
 * must not be retried. When a job fails with this error it is moved to the
 * dead-letter queue immediately, regardless of remaining BullMQ attempts.
 */
export class PermanentJobFailure extends Error {
  public readonly failureReason: string;

  constructor(message: string, failureReason = 'permanent') {
    super(message);
    this.name = 'PermanentJobFailure';
    this.failureReason = failureReason;
  }
}

export function isPermanentJobFailure(error: unknown): error is PermanentJobFailure {
  return error instanceof PermanentJobFailure;
}

const DLQ_DEPTH_ALERT_THRESHOLD = Number(process.env.DLQ_DEPTH_ALERT_THRESHOLD ?? 50);

const dlqQueues = new Map<string, Queue<DeadLetterEntry>>();

export function getDeadLetterQueue(sourceQueueName: string): Queue<DeadLetterEntry> {
  let dlq = dlqQueues.get(sourceQueueName);
  if (!dlq) {
    dlq = new Queue<DeadLetterEntry>(`${sourceQueueName}-dlq`, {
      connection: createQueueConnection(),
    });
    dlqQueues.set(sourceQueueName, dlq);
  }
  return dlq;
}

/**
 * Closes all lazily instantiated dead-letter queues and clears the registry.
 * Called during graceful shutdown after workers have finished draining.
 */
export async function closeDeadLetterQueues(): Promise<void> {
  const entries = Array.from(dlqQueues.entries());
  dlqQueues.clear();

  if (entries.length === 0) return;

  const results = await Promise.allSettled(
    entries.map(([, queue]) => queue.close()),
  );
  const failures = results.filter((r) => r.status === 'rejected');
  if (failures.length > 0) {
    appLogger.warn(
      { count: failures.length },
      'Some dead-letter queues failed to close cleanly',
    );
  }
}

/**
 * Wires a worker's `failed` event so jobs that have exhausted their retry
 * attempts land in a per-queue dead-letter queue with full failure context,
 * instead of silently vanishing into BullMQ's failed set.
 */
export function attachDeadLetterQueue(worker: Worker, sourceQueueName: string): void {
  worker.on('failed', async (job: Job | undefined, error: Error) => {
    if (!job) return;
    const maxAttempts = job.opts.attempts ?? 1;
    const permanent = isPermanentJobFailure(error);
    if (!permanent && job.attemptsMade < maxAttempts) return;

    const dlq = getDeadLetterQueue(sourceQueueName);
    await dlq.add('dead-letter', {
      originalQueue: sourceQueueName,
      jobName: job.name,
      data: job.data,
      attemptsMade: job.attemptsMade,
      errorClass: error.name,
      errorMessage: error.message,
      failedAt: new Date().toISOString(),
      ...(permanent ? { failureReason: error.failureReason } : {}),
    });

    const depth = await dlq.count();
    appLogger.error(
      { sourceQueueName, jobId: job.id, error: error.message, dlqDepth: depth },
      'Job exhausted retries and moved to dead-letter queue',
    );
    if (depth >= DLQ_DEPTH_ALERT_THRESHOLD) {
      appLogger.error(
        { sourceQueueName, dlqDepth: depth, threshold: DLQ_DEPTH_ALERT_THRESHOLD },
        'ALERT: dead-letter queue depth exceeds threshold',
      );
    }
  });
}
