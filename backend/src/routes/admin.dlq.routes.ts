import { Response, Router } from 'express';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth.middleware';
import { adminMiddleware } from '../middleware/admin.middleware';
import { adminQuotaMiddleware } from '../middleware/adminQuota.middleware';
import { adminTimeoutMiddleware } from '../middleware/adminTimeout.middleware';
import { requireAdminScope } from '../middleware/adminActionScope.middleware';
import { validateRequest } from '../middleware/validateRequest';
import { AuthRequest } from '../services/auth.service';
import { appLogger } from '../middleware/logger';
import { getDeadLetterQueue } from '../jobs/deadLetter';
import { prisma } from '../lib/db';
import { requireAdminReason } from '../lib/adminReason';
import { recordAdminAudit } from '../services/adminAudit.service';
import {
  redeliverMessages,
  RedeliveryError,
  type RedeliveryTarget,
} from '../services/outboxRedelivery.service';
import {
  webhookQueue,
  notificationQueue,
  exportQueue,
  tradeExpiryQueue,
  reconciliationQueue,
} from '../jobs/queue';
import type { Queue } from 'bullmq';

const QUEUE_REGISTRY: Record<string, Queue> = {
  webhooks: webhookQueue,
  notifications: notificationQueue,
  exports: exportQueue,
  'trade-expiry': tradeExpiryQueue,
  reconciliation: reconciliationQueue,
};

const listQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const MAX_REDELIVERY_BATCH = 100;

const redeliverBodySchema = z
  .object({
    messageIds: z.array(z.string().min(1)).min(1).max(MAX_REDELIVERY_BATCH).optional(),
    filter: z
      .object({
        queue: z.string().min(1).optional(),
        status: z.enum(['failed', 'dead', 'pending']).optional(),
        since: z.coerce.date().optional(),
        until: z.coerce.date().optional(),
        limit: z.coerce.number().int().min(1).max(MAX_REDELIVERY_BATCH).default(50),
      })
      .optional(),
    reason: z.string().trim().min(1).max(500),
  })
  .refine((body) => Boolean(body.messageIds?.length) || Boolean(body.filter), {
    message: 'Either messageIds or filter must be provided',
  });

// Simple in-process sliding-window limiter for redelivery batches. Keeps the
// admin surface from being used to flood downstream consumers.
const REDELIVERY_WINDOW_MS = 60_000;
const REDELIVERY_MAX_BATCHES_PER_WINDOW = 10;
const redeliveryHits = new Map<string, number[]>();

function checkRedeliveryRateLimit(key: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const hits = (redeliveryHits.get(key) ?? []).filter((t) => now - t < REDELIVERY_WINDOW_MS);
  if (hits.length >= REDELIVERY_MAX_BATCHES_PER_WINDOW) {
    const oldest = hits[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + REDELIVERY_WINDOW_MS - now) / 1000));
    redeliveryHits.set(key, hits);
    return { allowed: false, retryAfterSeconds };
  }
  hits.push(now);
  redeliveryHits.set(key, hits);
  return { allowed: true, retryAfterSeconds: 0 };
}

export function createAdminDlqRouter(): Router {
  const router = Router();

  router.use(authMiddleware, adminMiddleware);

  const redeliveryGuards = [
    adminQuotaMiddleware,
    adminTimeoutMiddleware,
    requireAdminScope('write'),
  ];

  /** GET /api/admin/dlq/:queue — list dead-lettered jobs for a queue family */
  router.get(
    '/api/admin/dlq/:queue',
    validateRequest({ query: listQuerySchema }),
    async (req: AuthRequest, res: Response) => {
      const { queue: queueName } = req.params as { queue: string };
      if (!QUEUE_REGISTRY[queueName]) {
        return res.status(404).json({ error: 'Unknown queue' });
      }
      try {
        const { page, limit } = listQuerySchema.parse(req.query);
        const dlq = getDeadLetterQueue(queueName);
        const start = (page - 1) * limit;
        const jobs = await dlq.getJobs(['waiting', 'delayed', 'active'], start, start + limit - 1);
        const depth = await dlq.count();
        res.json({
          queue: queueName,
          depth,
          jobs: jobs.map((job) => ({ id: job.id, ...job.data })),
        });
      } catch (err) {
        appLogger.error({ err, queueName }, 'Failed to list dead-letter jobs');
        res.status(500).json({ error: 'Internal server error' });
      }
    },
  );

  /** GET /api/admin/dlq/:queue/depth — current dead-letter depth, for alerting/dashboards */
  router.get('/api/admin/dlq/:queue/depth', async (req: AuthRequest, res: Response) => {
    const { queue: queueName } = req.params as { queue: string };
    if (!QUEUE_REGISTRY[queueName]) {
      return res.status(404).json({ error: 'Unknown queue' });
    }
    try {
      const depth = await getDeadLetterQueue(queueName).count();
      res.json({ queue: queueName, depth });
    } catch (err) {
      appLogger.error({ err, queueName }, 'Failed to read dead-letter depth');
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/admin/dlq/:queue/:jobId/replay — re-enqueue a dead-lettered job on its source queue */
  router.post('/api/admin/dlq/:queue/:jobId/replay', async (req: AuthRequest, res: Response) => {
    const { queue: queueName, jobId } = req.params as { queue: string; jobId: string };
    const targetQueue = QUEUE_REGISTRY[queueName];
    if (!targetQueue) {
      return res.status(404).json({ error: 'Unknown queue' });
    }
    try {
      const dlq = getDeadLetterQueue(queueName);
      const dlqJob = await dlq.getJob(jobId);
      // Removing the DLQ entry before returning makes replay idempotent:
      // a repeated call finds no job and 404s instead of double-enqueuing.
      if (!dlqJob) {
        return res
          .status(404)
          .json({ error: 'Dead-letter job not found (already replayed or does not exist)' });
      }
      await targetQueue.add(dlqJob.data.jobName, dlqJob.data.data);
      await dlqJob.remove();

      // Audit the privileged replay action so every DLQ replay is traceable
      // by actor, queue, and job id — issue #76: every admin action must emit
      // immutable audit data with actor, action, target, and timestamp.
      await prisma.adminActionAudit.create({
        data: {
          action: 'DLQ_REPLAY',
          actorAddress: req.user?.walletAddress ?? 'unknown',
          targetReference: `${queueName}/${jobId}`,
          note: `Replayed dead-letter job "${dlqJob.data.jobName}" from ${queueName}-dlq`,
        },
      });

      appLogger.info(
        { queueName, jobId, adminAddress: req.user?.walletAddress },
        'Dead-letter job replayed',
      );
      res.json({ success: true, queue: queueName, replayedJobId: jobId });
    } catch (err) {
      appLogger.error({ err, queueName, jobId }, 'Failed to replay dead-letter job');
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * POST /api/admin/dlq/redeliver — manually redeliver DLQ/outbox messages by
   * explicit message IDs or a filtered batch. Requires an admin reason, is
   * rate-limited per actor, and writes an audit entry for every accepted call.
   */
  router.post(
    '/api/admin/dlq/redeliver',
    ...redeliveryGuards,
    validateRequest({ body: redeliverBodySchema }),
    async (req: AuthRequest, res: Response) => {
      const actor = req.user?.walletAddress ?? 'unknown';
      const scope = (req as AuthRequest & { adminScope?: string }).adminScope ?? 'write';

      const rate = checkRedeliveryRateLimit(actor);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSeconds));
        return res.status(429).json({
          error: 'Too many redelivery requests, please retry later',
          retryAfterSeconds: rate.retryAfterSeconds,
        });
      }

      let reason: string;
      try {
        reason = requireAdminReason(req.body?.reason);
      } catch (err) {
        return res.status(400).json({ error: (err as Error).message || 'Admin reason is required' });
      }

      const body = redeliverBodySchema.parse(req.body);
      const target: RedeliveryTarget = body.messageIds?.length
        ? { messageIds: body.messageIds }
        : { filter: body.filter };

      try {
        const result = await redeliverMessages(target, {
          actor,
          reason,
          scope,
        });

        await recordAdminAudit({
          action: 'DLQ_REDELIVER',
          actorAddress: actor,
          scope,
          targetReference: result.messageIds.join(','),
          note: reason,
          metadata: {
            messageIds: result.messageIds,
            redelivered: result.redelivered,
            skipped: result.skipped,
            refused: result.refused,
          },
        });

        appLogger.info(
          { actor, scope, count: result.messageIds.length },
          'DLQ/outbox messages redelivered',
        );

        return res.json({
          success: true,
          redelivered: result.redelivered,
          skipped: result.skipped,
          refused: result.refused,
          messageIds: result.messageIds,
        });
      } catch (err) {
        if (err instanceof RedeliveryError) {
          const status = err.code === 'INVALID_PAYLOAD' ? 422 : 400;
          return res.status(status).json({ error: err.message, code: err.code });
        }
        appLogger.error({ err, actor }, 'Failed to redeliver DLQ/outbox messages');
        return res.status(500).json({ error: 'Internal server error' });
      }
    },
  );

  return router;
}
