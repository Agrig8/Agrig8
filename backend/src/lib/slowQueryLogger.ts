import { AsyncLocalStorage } from 'async_hooks';
import { appLogger } from '../middleware/logger';
import { redactPii } from './logRedaction';
import { getTraceContext } from '../middleware/tracing.middleware';
import type { TraceContext } from '../middleware/correlationId.middleware';

/**
 * Slow-query logging for Prisma (#284).
 *
 * Prisma query events are hooked in `lib/db.ts`; every query whose duration
 * exceeds `SLOW_QUERY_THRESHOLD_MS` is emitted as a structured JSON log line
 * carrying the correlation ID, the model/action pair, the duration and the
 * active trace/span IDs. Parameters are redacted before they are logged.
 */

const DEFAULT_THRESHOLD_MS = 200;
const DEFAULT_SAMPLE_RATE = 1;

/**
 * Ambient correlation context for the current async execution. Prisma query
 * events fire outside the Express request object, so the request's tracing IDs
 * are stashed here by the middleware and read back when a slow query is logged.
 */
const traceContextStorage = new AsyncLocalStorage<TraceContext>();

export function runWithTraceContext<T>(context: TraceContext, fn: () => T): T {
  return traceContextStorage.run(context, fn);
}

export function getCurrentTraceContext(): TraceContext | undefined {
  return traceContextStorage.getStore();
}

function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Threshold (ms) above which a query is considered slow. */
export function getSlowQueryThresholdMs(): number {
  return numberFromEnv('SLOW_QUERY_THRESHOLD_MS', DEFAULT_THRESHOLD_MS);
}

/** Fraction (0..1) of slow queries that are actually logged. */
export function getSlowQuerySampleRate(): number {
  const rate = numberFromEnv('SLOW_QUERY_SAMPLE_RATE', DEFAULT_SAMPLE_RATE);
  return Math.min(1, Math.max(0, rate));
}

/**
 * Redacts query parameters before they reach the log stream. Reuses the
 * application-wide PII redaction rules so slow-query logs cannot leak
 * wallet addresses, emails or secrets.
 */
export function redactQueryParams(params: unknown): unknown {
  if (params === null || typeof params !== 'object') return params;
  return redactPii(params);
}

export interface SlowQueryEvent {
  model?: string | null;
  action: string;
  durationMs: number;
  params?: unknown;
  correlationId?: string;
  requestId?: string;
}

export interface SlowQueryRecord {
  event: 'slow_query';
  model: string;
  action: string;
  durationMs: number;
  thresholdMs: number;
  correlationId?: string;
  requestId?: string;
  traceId?: string;
  spanId?: string;
  params?: unknown;
}

/**
 * Builds the structured record for a slow query. Returns null when the query
 * is below the threshold or dropped by sampling.
 */
export function buildSlowQueryRecord(
  input: SlowQueryEvent,
  random: () => number = Math.random,
): SlowQueryRecord | null {
  const thresholdMs = getSlowQueryThresholdMs();
  if (input.durationMs < thresholdMs) return null;

  const sampleRate = getSlowQuerySampleRate();
  if (sampleRate < 1 && random() >= sampleRate) return null;

  const trace = getTraceContext();

  return {
    event: 'slow_query',
    model: input.model ?? 'unknown',
    action: input.action,
    durationMs: Math.round(input.durationMs * 100) / 100,
    thresholdMs,
    correlationId: input.correlationId,
    requestId: input.requestId,
    traceId: trace?.traceId,
    spanId: trace?.spanId,
    params: redactQueryParams(input.params),
  };
}

/**
 * Logs a slow query if it crosses the threshold and survives sampling.
 * Returns the emitted record (or null when nothing was logged).
 */
export function logSlowQuery(
  input: SlowQueryEvent,
  random: () => number = Math.random,
): SlowQueryRecord | null {
  const record = buildSlowQueryRecord(input, random);
  if (!record) return null;

  appLogger.warn(record, `Slow query: ${record.model}.${record.action} took ${record.durationMs}ms`);
  return record;
}
