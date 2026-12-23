import { createHash } from 'crypto';
import { Pool } from 'pg';
import { getPool } from '../db/pool';
import { logger } from '../utils/logger';
import { recordAdminAudit } from './adminAudit.service';
import { AdminActionScope } from '../middleware/adminActionScope.middleware';

export type RedeliverySource = 'outbox' | 'dlq';

export interface RedeliveryRequest {
  source: RedeliverySource;
  messageIds?: string[];
  filter?: RedeliveryFilter;
  reason: string;
  actor: string;
  scope: AdminActionScope;
  limit?: number;
}

export interface RedeliveryFilter {
  eventType?: string;
  status?: string;
  createdBefore?: string;
  createdAfter?: string;
  maxAttempts?: number;
}

export interface RedeliveryResultItem {
  messageId: string;
  status: 'requeued' | 'skipped_duplicate' | 'refused_invalid' | 'not_found';
  attemptId?: string;
  error?: string;
  errorClass?: RedeliveryErrorClass;
}

export interface RedeliveryResult {
  source: RedeliverySource;
  requested: number;
  requeued: number;
  skippedDuplicates: number;
  refusedInvalid: number;
  notFound: number;
  items: RedeliveryResultItem[];
  batchId: string;
}

export type RedeliveryErrorClass =
  | 'INVALID_PAYLOAD'
  | 'MISSING_REQUIRED_FIELD'
  | 'UNSERIALIZABLE_PAYLOAD'
  | 'UNKNOWN_EVENT_TYPE'
  | 'PERMANENT_FAILURE';

export class RedeliveryError extends Error {
  public readonly errorClass: RedeliveryErrorClass;
  public readonly messageId?: string;

  constructor(errorClass: RedeliveryErrorClass, message: string, messageId?: string) {
    super(message);
    this.name = 'RedeliveryError';
    this.errorClass = errorClass;
    this.messageId = messageId;
  }
}

const DEFAULT_BATCH_LIMIT = 100;
const MAX_BATCH_LIMIT = 500;

const KNOWN_EVENT_TYPES = new Set<string>([
  'chain.event',
  'chain.tx',
  'chain.contract',
  'chain.transfer',
  'chain.balance',
  'chain.unknown',
]);

interface OutboxRow {
  id: string;
  event_type: string | null;
  payload: unknown;
  status: string | null;
  attempts: number | null;
  created_at: string | Date | null;
}

interface DlqRow {
  id: string;
  event_type: string | null;
  payload: unknown;
  status: string | null;
  attempts: number | null;
  created_at: string | Date | null;
}

interface RedeliveryAttemptRow {
  id: string;
  message_id: string;
  source: string;
  idempotency_key: string;
  actor: string;
  scope: string;
  reason: string;
  batch_id: string;
  created_at: string | Date;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function computeIdempotencyKey(source: RedeliverySource, messageId: string, payload: unknown): string {
  const payloadHash = createHash('sha256').update(stableStringify(payload ?? null)).digest('hex');
  return createHash('sha256')
    .update(`${source}:${messageId}:${payloadHash}`)
    .digest('hex');
}

function validatePayload(row: { id: string; event_type: string | null; payload: unknown }): void {
  if (row.payload === null || row.payload === undefined) {
    throw new RedeliveryError('MISSING_REQUIRED_FIELD', 'Message payload is missing', row.id);
  }

  if (typeof row.payload === 'string') {
    try {
      JSON.parse(row.payload);
    } catch {
      throw new RedeliveryError('INVALID_PAYLOAD', 'Message payload is not valid JSON', row.id);
    }
  } else if (typeof row.payload !== 'object') {
    throw new RedeliveryError('INVALID_PAYLOAD', 'Message payload must be an object or JSON string', row.id);
  }

  if (!row.event_type || typeof row.event_type !== 'string') {
    throw new RedeliveryError('MISSING_REQUIRED_FIELD', 'Message event_type is missing', row.id);
  }

  if (!KNOWN_EVENT_TYPES.has(row.event_type)) {
    throw new RedeliveryError('UNKNOWN_EVENT_TYPE', `Unknown event type: ${row.event_type}`, row.id);
  }

  try {
    stableStringify(row.payload);
  } catch {
    throw new RedeliveryError('UNSERIALIZABLE_PAYLOAD', 'Message payload cannot be serialized', row.id);
  }
}

function normalizePayload(payload: unknown): unknown {
  if (typeof payload === 'string') {
    try {
      return JSON.parse(payload);
    } catch {
      return payload;
    }
  }
  return payload;
}

async function ensureRedeliveryTables(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS outbox_redelivery_attempts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      message_id TEXT NOT NULL,
      source TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      actor TEXT NOT NULL,
      scope TEXT NOT NULL,
      reason TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (source, message_id, idempotency_key)
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_outbox_redelivery_attempts_message
      ON outbox_redelivery_attempts (source, message_id)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_outbox_redelivery_attempts_batch
      ON outbox_redelivery_attempts (batch_id)
  `);
}

async function fetchOutboxMessages(
  pool: Pool,
  ids: string[],
  filter: RedeliveryFilter | undefined,
  limit: number,
): Promise<OutboxRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (ids.length > 0) {
    params.push(ids);
    conditions.push(`id = ANY($${params.length}::text[])`);
  }
  if (filter?.eventType) {
    params.push(filter.eventType);
    conditions.push(`event_type = $${params.length}`);
  }
  if (filter?.status) {
    params.push(filter.status);
    conditions.push(`status = $${params.length}`);
  }
  if (filter?.createdBefore) {
    params.push(filter.createdBefore);
    conditions.push(`created_at < $${params.length}::timestamptz`);
  }
  if (filter?.createdAfter) {
    params.push(filter.createdAfter);
    conditions.push(`created_at > $${params.length}::timestamptz`);
  }
  if (typeof filter?.maxAttempts === 'number') {
    params.push(filter.maxAttempts);
    conditions.push(`COALESCE(attempts, 0) <= $${params.length}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(limit);

  const { rows } = await pool.query<OutboxRow>(
    `SELECT id, event_type, payload, status, attempts, created_at
       FROM outbox_messages
       ${where}
      ORDER BY created_at ASC
      LIMIT $${params.length}`,
    params,
  );
  return rows;
}

async function fetchDlqMessages(
  pool: Pool,
  ids: string[],
  filter: RedeliveryFilter | undefined,
  limit: number,
): Promise<DlqRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (ids.length > 0) {
    params.push(ids);
    conditions.push(`id = ANY($${params.length}::text[])`);
  }
  if (filter?.eventType) {
    params.push(filter.eventType);
    conditions.push(`event_type = $${params.length}`);
  }
  if (filter?.status) {
    params.push(filter.status);
    conditions.push(`status = $${params.length}`);
  }
  if (filter?.createdBefore) {
    params.push(filter.createdBefore);
    conditions.push(`created_at < $${params.length}::timestamptz`);
  }
  if (filter?.createdAfter) {
    params.push(filter.createdAfter);
    conditions.push(`created_at > $${params.length}::timestamptz`);
  }
  if (typeof filter?.maxAttempts === 'number') {
    params.push(filter.maxAttempts);
    conditions.push(`COALESCE(attempts, 0) <= $${params.length}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(limit);

  const { rows } = await pool.query<DlqRow>(
    `SELECT id, event_type, payload, status, attempts, created_at
       FROM dead_letter_queue
       ${where}
      ORDER BY created_at ASC
      LIMIT $${params.length}`,
    params,
  );
  return rows;
}

async function recordAttempt(
  pool: Pool,
  params: {
    messageId: string;
    source: RedeliverySource;
    idempotencyKey: string;
    actor: string;
    scope: AdminActionScope;
    reason: string;
    batchId: string;
  },
): Promise<{ inserted: boolean; attemptId?: string }> {
  const { rows } = await pool.query<RedeliveryAttemptRow>(
    `INSERT INTO outbox_redelivery_attempts
       (message_id, source, idempotency_key, actor, scope, reason, batch_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (source, message_id, idempotency_key) DO NOTHING
     RETURNING id`,
    [
      params.messageId,
      params.source,
      params.idempotencyKey,
      params.actor,
      params.scope,
      params.reason,
      params.batchId,
    ],
  );
  if (rows.length === 0) {
    return { inserted: false };
  }
  return { inserted: true, attemptId: rows[0].id };
}

async function requeueOutboxMessage(pool: Pool, row: OutboxRow): Promise<void> {
  const payload = normalizePayload(row.payload);
  await pool.query(
    `UPDATE outbox_messages
        SET status = 'pending',
            attempts = 0,
            next_attempt_at = NOW(),
            last_error = NULL,
            updated_at = NOW()
      WHERE id = $1`,
    [row.id],
  );
  await pool.query(
    `INSERT INTO outbox_redelivery_queue (message_id, source, payload, event_type, enqueued_at)
     VALUES ($1, 'outbox', $2::jsonb, $3, NOW())
     ON CONFLICT (message_id, source) DO UPDATE
       SET payload = EXCLUDED.payload,
           event_type = EXCLUDED.event_type,
           enqueued_at = NOW()`,
    [row.id, JSON.stringify(payload), row.event_type],
  );
}

async function requeueDlqMessage(pool: Pool, row: DlqRow): Promise<void> {
  const payload = normalizePayload(row.payload);
  await pool.query(
    `UPDATE dead_letter_queue
        SET status = 'requeued',
            attempts = 0,
            last_error = NULL,
            updated_at = NOW()
      WHERE id = $1`,
    [row.id],
  );
  await pool.query(
    `INSERT INTO outbox_messages (id, event_type, payload, status, attempts, next_attempt_at, created_at, updated_at)
     VALUES ($1, $2, $3::jsonb, 'pending', 0, NOW(), NOW(), NOW())
     ON CONFLICT (id) DO UPDATE
       SET status = 'pending',
           attempts = 0,
           next_attempt_at = NOW(),
           last_error = NULL,
           updated_at = NOW()`,
    [row.id, row.event_type, JSON.stringify(payload)],
  );
  await pool.query(
    `INSERT INTO outbox_redelivery_queue (message_id, source, payload, event_type, enqueued_at)
     VALUES ($1, 'dlq', $2::jsonb, $3, NOW())
     ON CONFLICT (message_id, source) DO UPDATE
       SET payload = EXCLUDED.payload,
           event_type = EXCLUDED.event_type,
           enqueued_at = NOW()`,
    [row.id, JSON.stringify(payload), row.event_type],
  );
}

function generateBatchId(): string {
  return `redeliver-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function redeliverMessages(request: RedeliveryRequest): Promise<RedeliveryResult> {
  if (!request.reason || request.reason.trim().length === 0) {
    throw new RedeliveryError('MISSING_REQUIRED_FIELD', 'A non-empty admin reason is required');
  }

  const pool = getPool();
  await ensureRedeliveryTables(pool);

  const limit = Math.min(
    Math.max(request.limit ?? DEFAULT_BATCH_LIMIT, 1),
    MAX_BATCH_LIMIT,
  );
  const ids = Array.isArray(request.messageIds)
    ? request.messageIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
    : [];

  if (ids.length === 0 && !request.filter) {
    throw new RedeliveryError(
      'MISSING_REQUIRED_FIELD',
      'Either messageIds or a filter must be provided',
    );
  }

  const batchId = generateBatchId();
  const rows =
    request.source === 'outbox'
      ? await fetchOutboxMessages(pool, ids, request.filter, limit)
      : await fetchDlqMessages(pool, ids, request.filter, limit);

  const foundIds = new Set(rows.map((r) => r.id));
  const items: RedeliveryResultItem[] = [];

  for (const id of ids) {
    if (!foundIds.has(id)) {
      items.push({ messageId: id, status: 'not_found' });
    }
  }

  let requeued = 0;
  let skippedDuplicates = 0;
  let refusedInvalid = 0;

  for (const row of rows) {
    try {
      validatePayload(row);
    } catch (err) {
      const redeliveryErr =
        err instanceof RedeliveryError
          ? err
          : new RedeliveryError('PERMANENT_FAILURE', (err as Error).message, row.id);
      refusedInvalid += 1;
      items.push({
        messageId: row.id,
        status: 'refused_invalid',
        error: redeliveryErr.message,
        errorClass: redeliveryErr.errorClass,
      });
      logger.warn('Refused invalid message redelivery', {
        messageId: row.id,
        source: request.source,
        errorClass: redeliveryErr.errorClass,
        reason: redeliveryErr.message,
      });
      continue;
    }

    const payload = normalizePayload(row.payload);
    const idempotencyKey = computeIdempotencyKey(request.source, row.id, payload);

    const attempt = await recordAttempt(pool, {
      messageId: row.id,
      source: request.source,
      idempotencyKey,
      actor: request.actor,
      scope: request.scope,
      reason: request.reason,
      batchId,
    });

    if (!attempt.inserted) {
      skippedDuplicates += 1;
      items.push({ messageId: row.id, status: 'skipped_duplicate' });
      continue;
    }

    try {
      if (request.source === 'outbox') {
        await requeueOutboxMessage(pool, row as OutboxRow);
      } else {
        await requeueDlqMessage(pool, row as DlqRow);
      }
      requeued += 1;
      items.push({
        messageId: row.id,
        status: 'requeued',
        attemptId: attempt.attemptId,
      });
    } catch (err) {
      // Roll back the attempt record so a failed requeue can be retried.
      await pool.query('DELETE FROM outbox_redelivery_attempts WHERE id = $1', [attempt.attemptId]);
      const message = (err as Error).message;
      refusedInvalid += 1;
      items.push({
        messageId: row.id,
        status: 'refused_invalid',
        error: message,
        errorClass: 'PERMANENT_FAILURE',
      });
      logger.error('Failed to requeue message during redelivery', {
        messageId: row.id,
        source: request.source,
        error: message,
      });
    }
  }

  const result: RedeliveryResult = {
    source: request.source,
    requested: ids.length > 0 ? ids.length : rows.length,
    requeued,
    skippedDuplicates,
    refusedInvalid,
    notFound: items.filter((i) => i.status === 'not_found').length,
    items,
    batchId,
  };

  await recordAdminAudit({
    actor: request.actor,
    scope: request.scope,
    action: 'outbox.redeliver',
    reason: request.reason,
    metadata: {
      source: request.source,
      batchId,
      requested: result.requested,
      requeued: result.requeued,
      skippedDuplicates: result.skippedDuplicates,
      refusedInvalid: result.refusedInvalid,
      notFound: result.notFound,
      messageIds: items.map((i) => i.messageId),
      filter: request.filter ?? null,
    },
  });

  logger.info('Manual outbox/DLQ redelivery completed', {
    actor: request.actor,
    scope: request.scope,
    source: request.source,
    batchId,
    requeued,
    skippedDuplicates,
    refusedInvalid,
  });

  return result;
}

export async function getRedeliveryCounts(
  since?: string,
): Promise<{ total: number; bySource: Record<string, number>; byDay: Array<{ day: string; count: number }> }> {
  const pool = getPool();
  await ensureRedeliveryTables(pool);

  const params: unknown[] = [];
  let where = '';
  if (since) {
    params.push(since);
    where = `WHERE created_at >= $${params.length}::timestamptz`;
  }

  const { rows: sourceRows } = await pool.query<{ source: string; count: string }>(
    `SELECT source, COUNT(*)::text AS count
       FROM outbox_redelivery_attempts
       ${where}
      GROUP BY source`,
    params,
  );

  const { rows: dayRows } = await pool.query<{ day: string; count: string }>(
    `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, COUNT(*)::text AS count
       FROM outbox_redelivery_attempts
       ${where}
      GROUP BY 1
      ORDER BY 1 ASC`,
    params,
  );

  const bySource: Record<string, number> = {};
  let total = 0;
  for (const row of sourceRows) {
    const count = Number(row.count);
    bySource[row.source] = count;
    total += count;
  }

  return {
    total,
    bySource,
    byDay: dayRows.map((r) => ({ day: r.day, count: Number(r.count) })),
  };
}