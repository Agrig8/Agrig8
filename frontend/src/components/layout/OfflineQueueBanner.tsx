'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useOfflineQueueStore } from '@/stores/offlineQueueStore';
import { useOffline } from '@/hooks/useOffline';
import { useToast } from '@/hooks/useToast';
import { useRetry } from '@/hooks/useRetry';
import { shouldDedup, registerAction, clearDedup } from '@/lib/actionDedup';
import { getIdempotencyKey } from '@/lib/idempotency';

export interface OfflineQueueBannerProps {
  className?: string;
}

interface ConflictInfo {
  tradeId: string;
  message: string;
}

interface QueuedActionLike {
  id?: string;
  actionType?: string;
  type?: string;
  endpoint?: string;
  url?: string;
  path?: string;
  body?: Record<string, unknown> | string | null;
  payload?: Record<string, unknown> | string | null;
  tradeId?: string;
  queuedAt?: string | number | Date;
  createdAt?: string | number | Date;
  idempotencyKey?: string;
  executor?: (action: QueuedActionLike) => Promise<unknown>;
}

const ACTION_LABELS: Record<string, string> = {
  create_trade: 'Create trade',
  update_trade: 'Update trade',
  cancel_trade: 'Cancel trade',
  close_trade: 'Close trade',
  accept_trade: 'Accept trade',
  reject_trade: 'Reject trade',
  trade_action: 'Trade action',
};

function parseMaybeJson(value: unknown): Record<string, unknown> | null {
  if (!value) return null;
  if (typeof value === 'object') return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

function deriveTradeId(action: QueuedActionLike): string {
  if (action.tradeId) return String(action.tradeId);

  const body = parseMaybeJson(action.body) ?? parseMaybeJson(action.payload);
  if (body) {
    const candidate = body.tradeId ?? body.trade_id ?? body.id;
    if (candidate !== undefined && candidate !== null && candidate !== '') {
      return String(candidate);
    }
  }

  const endpoint = action.endpoint ?? action.url ?? action.path ?? '';
  if (typeof endpoint === 'string' && endpoint.length > 0) {
    const match = endpoint.match(/\/trades?\/([^/?#]+)/i);
    if (match && match[1]) return decodeURIComponent(match[1]);
  }

  return 'unknown';
}

function deriveActionType(action: QueuedActionLike): string {
  const raw = action.actionType ?? action.type ?? '';
  if (raw) {
    return ACTION_LABELS[raw] ?? raw.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
  const endpoint = action.endpoint ?? action.url ?? action.path ?? '';
  if (typeof endpoint === 'string') {
    if (/\/trades?\/[^/]+\/cancel/i.test(endpoint)) return 'Cancel trade';
    if (/\/trades?\/[^/]+\/close/i.test(endpoint)) return 'Close trade';
    if (/\/trades?\/[^/]+\/accept/i.test(endpoint)) return 'Accept trade';
    if (/\/trades?\/[^/]+\/reject/i.test(endpoint)) return 'Reject trade';
    if (/\/trades?\/[^/]+/i.test(endpoint)) return 'Update trade';
    if (/\/trades?/i.test(endpoint)) return 'Create trade';
  }
  return 'Trade action';
}

function formatQueuedAt(action: QueuedActionLike): string {
  const raw = action.queuedAt ?? action.createdAt;
  if (raw === undefined || raw === null) return 'just now';
  const date = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(date.getTime())) return 'just now';
  try {
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  } catch {
    return date.toISOString();
  }
}

function getActionKey(action: QueuedActionLike, index: number): string {
  return action.id ?? `${deriveActionType(action)}-${deriveTradeId(action)}-${index}`;
}

function isConflictError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === 'object') {
    const err = error as Record<string, unknown>;
    const status = err.status ?? err.statusCode ?? err.code;
    if (status === 409 || status === '409') return true;
    const message = String(err.message ?? err.error ?? '').toLowerCase();
    if (message.includes('conflict') || message.includes('idempotency')) return true;
    const nested = err.response as Record<string, unknown> | undefined;
    if (nested) {
      const nestedStatus = nested.status ?? nested.statusCode;
      if (nestedStatus === 409 || nestedStatus === '409') return true;
    }
  }
  if (typeof error === 'string') {
    const lower = error.toLowerCase();
    return lower.includes('409') || lower.includes('conflict') || lower.includes('idempotency');
  }
  return false;
}

function getErrorMessage(error: unknown): string {
  if (!error) return 'Unknown error';
  if (typeof error === 'string') return error;
  if (typeof error === 'object') {
    const err = error as Record<string, unknown>;
    if (typeof err.message === 'string') return err.message;
    if (typeof err.error === 'string') return err.error;
  }
  return 'Unknown error';
}

export default function OfflineQueueBanner({ className }: OfflineQueueBannerProps) {
  const queue = useOfflineQueueStore((state) => {
    const s = state as unknown as Record<string, unknown>;
    const pending = (s.queue ?? s.actions ?? s.pending ?? s.items ?? []) as QueuedActionLike[];
    return pending;
  });
  const isOnline = useOfflineQueueStore((state) => {
    const s = state as unknown as Record<string, unknown>;
    if (typeof s.isOnline === 'boolean') return s.isOnline;
    if (typeof s.online === 'boolean') return s.online;
    return true;
  });
  const replay = useOfflineQueueStore((state) => {
    const s = state as unknown as Record<string, unknown>;
    return (s.replay ?? s.flush ?? s.replayQueue ?? s.processQueue) as
      | ((executor?: (action: QueuedActionLike) => Promise<unknown>) => Promise<unknown>)
      | undefined;
  });
  const removeAction = useOfflineQueueStore((state) => {
    const s = state as unknown as Record<string, unknown>;
    return (s.remove ?? s.dequeue ?? s.removeAction) as ((id: string) => void) | undefined;
  });

  const { isOffline, wasOffline, retryOnline } = useOffline() as unknown as {
    isOffline?: boolean;
    wasOffline?: boolean;
    retryOnline?: () => Promise<unknown> | unknown;
  };
  const { addToastWithCorrelation, updateToast } = useToast() as unknown as {
    addToastWithCorrelation?: (message: string, options?: Record<string, unknown>) => string;
    updateToast?: (id: string, options: Record<string, unknown>) => void;
  };
  const { retry } = useRetry() as unknown as {
    retry?: <T>(fn: () => Promise<T>, options?: Record<string, unknown>) => Promise<T>;
  };

  const [isRetrying, setIsRetrying] = useState(false);
  const [conflicts, setConflicts] = useState<ConflictInfo[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);
  const autoFlushedRef = useRef(false);

  const pendingActions = useMemo(() => (Array.isArray(queue) ? queue : []), [queue]);
  const pendingCount = pendingActions.length;
  const online = isOnline && !isOffline;

  const announceText = useMemo(() => {
    if (pendingCount === 0) return 'No actions queued';
    return pendingCount === 1 ? '1 action queued' : `${pendingCount} actions queued`;
  }, [pendingCount]);

  const runWithBackoff = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T> => {
      if (typeof retry === 'function') {
        return retry(fn, { retries: 3 });
      }
      return fn();
    },
    [retry],
  );

  const flushQueue = useCallback(async () => {
    if (isRetrying) return;
    if (pendingCount === 0) return;
    if (!online) return;

    setIsRetrying(true);
    setLastError(null);

    const toastId =
      typeof addToastWithCorrelation === 'function'
        ? addToastWithCorrelation('Syncing queued trade actions…', { type: 'info' })
        : undefined;

    const newConflicts: ConflictInfo[] = [];
    let succeeded = 0;
    let failed = 0;

    try {
      const executor = async (action: QueuedActionLike): Promise<unknown> => {
        const dedupKey = action.idempotencyKey ?? getActionKey(action, 0);
        if (shouldDedup(dedupKey)) {
          return undefined;
        }
        registerAction(dedupKey);
        try {
          const idempotencyKey =
            action.idempotencyKey ??
            (typeof getIdempotencyKey === 'function' ? getIdempotencyKey(dedupKey) : dedupKey);
          const enriched: QueuedActionLike = { ...action, idempotencyKey };
          if (typeof action.executor === 'function') {
            return await runWithBackoff(() => action.executor!(enriched));
          }
          return undefined;
        } finally {
          clearDedup(dedupKey);
        }
      };

      if (typeof replay === 'function') {
        await replay(executor);
        succeeded = pendingCount;
      } else {
        for (const action of pendingActions) {
          try {
            await executor(action);
            succeeded += 1;
            if (action.id && typeof removeAction === 'function') {
              removeAction(action.id);
            }
          } catch (error) {
            failed += 1;
            if (isConflictError(error)) {
              const tradeId = deriveTradeId(action);
              newConflicts.push({
                tradeId,
                message:
                  'This trade was updated elsewhere while you were offline. Review the latest trade details before retrying.',
              });
            } else {
              setLastError(getErrorMessage(error));
            }
          }
        }
      }
    } catch (error) {
      failed += 1;
      if (isConflictError(error)) {
        const first = pendingActions[0];
        newConflicts.push({
          tradeId: first ? deriveTradeId(first) : 'unknown',
          message:
            'This trade was updated elsewhere while you were offline. Review the latest trade details before retrying.',
        });
      } else {
        setLastError(getErrorMessage(error));
      }
    } finally {
      if (newConflicts.length > 0) {
        setConflicts(newConflicts);
      }
      if (toastId && typeof updateToast === 'function') {
        if (failed > 0 && newConflicts.length === 0) {
          updateToast(toastId, {
            type: 'error',
            message: 'Some queued trade actions could not be synced.',
          });
        } else if (newConflicts.length > 0) {
          updateToast(toastId, {
            type: 'warning',
            message: 'Queued trade actions synced with conflicts.',
          });
        } else {
          updateToast(toastId, {
            type: 'success',
            message:
              succeeded === 1
                ? '1 queued trade action synced.'
                : `${succeeded} queued trade actions synced.`,
          });
        }
      }
      setIsRetrying(false);
    }
  }, [
    isRetrying,
    pendingCount,
    online,
    pendingActions,
    replay,
    removeAction,
    runWithBackoff,
    addToastWithCorrelation,
    updateToast,
  ]);

  useEffect(() => {
    if (online && wasOffline && pendingCount > 0 && !autoFlushedRef.current) {
      autoFlushedRef.current = true;
      void flushQueue();
    }
    if (!online) {
      autoFlushedRef.current = false;
    }
  }, [online, wasOffline, pendingCount, flushQueue]);

  const handleRetryNow = useCallback(() => {
    if (!online && typeof retryOnline === 'function') {
      void Promise.resolve(retryOnline()).then(() => flushQueue());
      return;
    }
    void flushQueue();
  }, [online, retryOnline, flushQueue]);

  const handleDismissConflict = useCallback((tradeId: string) => {
    setConflicts((prev) => prev.filter((c) => c.tradeId !== tradeId));
  }, []);

  if (pendingCount === 0 && conflicts.length === 0 && !lastError) {
    return null;
  }

  return (
    <section
      className={className}
      aria-label="Offline trade action queue"
      data-testid="offline-queue-banner"
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="offline-queue-live-region"
      >
        {announceText}
      </div>

      {pendingCount > 0 && (
        <>
          <ul aria-label="Queued trade actions" data-testid="offline-queue-list">
            {pendingActions.map((action, index) => {
              const tradeId = deriveTradeId(action);
              const actionType = deriveActionType(action);
              const queuedAt = formatQueuedAt(action);
              return (
                <li key={getActionKey(action, index)} data-testid="offline-queue-item">
                  <span>{actionType}</span>
                  {' · '}
                  <span>Trade {tradeId}</span>
                  {' · '}
                  <time dateTime={new Date(action.queuedAt ?? action.createdAt ?? Date.now()).toISOString()}>
                    {queuedAt}
                  </time>
                </li>
              );
            })}
          </ul>

          <button
            type="button"
            onClick={handleRetryNow}
            disabled={isRetrying || !online}
            aria-label="Retry queued trade actions now"
            data-testid="offline-queue-retry"
          >
            {isRetrying ? 'Retrying…' : 'Retry now'}
          </button>
        </>
      )}

      {conflicts.length > 0 && (
        <div role="alert" data-testid="offline-queue-conflicts">
          {conflicts.map((conflict) => (
            <div key={conflict.tradeId} data-testid="offline-queue-conflict">
              <p>{conflict.message}</p>
              <Link href={`/trades/${conflict.tradeId}`}>
                View trade {conflict.tradeId}
              </Link>
              <button
                type="button"
                onClick={() => handleDismissConflict(conflict.tradeId)}
                aria-label={`Dismiss conflict for trade ${conflict.tradeId}`}
              >
                Dismiss
              </button>
            </div>
          ))}
        </div>
      )}

      {lastError && (
        <p role="alert" data-testid="offline-queue-error">
          {lastError}
        </p>
      )}
    </section>
  );
}