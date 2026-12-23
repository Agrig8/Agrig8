import crypto from 'crypto';
import type Redis from 'ioredis';
import { getRedisClient } from './redis';
import { registerShutdownHook } from './shutdown';
import { alertRegistry } from '../config/alertRegistry';
import { alertService } from '../services/alert.service';
import { logger } from './logger';

/**
 * Redis-backed singleton leadership for background workers.
 *
 * Semantics:
 *  - A worker acquires leadership for a given job type by issuing
 *    `SET <lockKey> <token> NX PX <leaseMs>`. Only one holder can exist at a time.
 *  - The holder renews the lease periodically (default every 10s, lease 30s).
 *    If renewal fails (e.g. Redis unavailable or the lock was lost), the holder
 *    is considered to have lost leadership and must stop doing work.
 *  - Each successful acquisition increments a monotonically increasing fencing
 *    token stored alongside the lock. Downstream consumers can use the fencing
 *    token to reject stale writes from a previous leader.
 *  - Release is compare-and-delete via a Lua script so a non-holder (or a
 *    holder whose lease expired and was taken over) can never release someone
 *    else's lock.
 *  - When Redis is unavailable, workers pause rather than run leaderless
 *    (see redisPolicy 'job-leadership' consumer with onRedisDown: 'pause').
 */

export const LEADERSHIP_LEASE_MS = 30_000;
export const LEADERSHIP_RENEW_INTERVAL_MS = 10_000;
const LOCK_KEY_PREFIX = 'job:leadership:lock:';
const FENCING_KEY_PREFIX = 'job:leadership:fencing:';
const STATE_KEY_PREFIX = 'job:leadership:state:';

const RELEASE_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

const RENEW_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
else
  return 0
end
`;

export type LeadershipUnavailableReason =
  | 'redis_unavailable'
  | 'lock_held_by_other'
  | 'lease_lost'
  | 'released';

export interface LeadershipState {
  jobType: string;
  isLeader: boolean;
  token: string | null;
  fencingToken: number | null;
  leaseMs: number;
  acquiredAt: number | null;
  renewedAt: number | null;
  expiresAt: number | null;
  lastError: string | null;
}

export interface AcquireResult {
  acquired: boolean;
  token: string | null;
  fencingToken: number | null;
  reason?: LeadershipUnavailableReason;
}

interface LeadershipHandle {
  jobType: string;
  token: string;
  fencingToken: number;
  leaseMs: number;
  acquiredAt: number;
  renewedAt: number;
  expiresAt: number;
  renewTimer: NodeJS.Timeout | null;
  lost: boolean;
  lastError: string | null;
}

const handles = new Map<string, LeadershipHandle>();
const states = new Map<string, LeadershipState>();
let shutdownHooksRegistered = false;

function lockKey(jobType: string): string {
  return `${LOCK_KEY_PREFIX}${jobType}`;
}

function fencingKey(jobType: string): string {
  return `${FENCING_KEY_PREFIX}${jobType}`;
}

function stateKey(jobType: string): string {
  return `${STATE_KEY_PREFIX}${jobType}`;
}

function getClient(): Redis | null {
  try {
    const client = getRedisClient();
    if (!client) return null;
    // ioredis status: 'ready' | 'connect' | 'connecting' | 'reconnecting' | 'close' | 'end'
    const status = (client as unknown as { status?: string }).status;
    if (status && status !== 'ready') return null;
    return client;
  } catch {
    return null;
  }
}

function defaultState(jobType: string): LeadershipState {
  return {
    jobType,
    isLeader: false,
    token: null,
    fencingToken: null,
    leaseMs: LEADERSHIP_LEASE_MS,
    acquiredAt: null,
    renewedAt: null,
    expiresAt: null,
    lastError: null,
  };
}

function setState(jobType: string, state: LeadershipState): void {
  states.set(jobType, state);
}

function reportLeadershipUnavailable(
  jobType: string,
  reason: LeadershipUnavailableReason,
  error?: unknown,
): void {
  const message =
    error instanceof Error ? error.message : error ? String(error) : undefined;

  const alert = alertRegistry.get('job_leadership_unavailable');
  if (alert) {
    try {
      void alertService.dispatch(alert, {
        jobType,
        reason,
        error: message,
      });
    } catch (dispatchError) {
      logger.warn(
        { jobType, reason, err: dispatchError },
        'Failed to dispatch job leadership unavailable alert',
      );
    }
  }

  logger.warn(
    { jobType, reason, error: message },
    'Job leadership unavailable; worker will pause',
  );
}

function clearRenewTimer(handle: LeadershipHandle): void {
  if (handle.renewTimer) {
    clearInterval(handle.renewTimer);
    handle.renewTimer = null;
  }
}

function startRenewTimer(handle: LeadershipHandle): void {
  clearRenewTimer(handle);
  handle.renewTimer = setInterval(() => {
    void renewLeadership(handle.jobType).catch((err) => {
      logger.warn(
        { jobType: handle.jobType, err },
        'Leadership renewal tick failed',
      );
    });
  }, LEADERSHIP_RENEW_INTERVAL_MS);
  // Do not keep the event loop alive solely for renewal timers.
  if (typeof handle.renewTimer.unref === 'function') {
    handle.renewTimer.unref();
  }
}

/**
 * Attempt to acquire leadership for a job type.
 * Returns acquired=false when another instance holds the lock or Redis is unavailable.
 */
export async function acquire(jobType: string): Promise<AcquireResult> {
  const existing = handles.get(jobType);
  if (existing && !existing.lost) {
    // Already leader in this process; refresh state and return current token.
    return {
      acquired: true,
      token: existing.token,
      fencingToken: existing.fencingToken,
    };
  }

  const client = getClient();
  if (!client) {
    const state: LeadershipState = {
      ...defaultState(jobType),
      lastError: 'redis_unavailable',
    };
    setState(jobType, state);
    reportLeadershipUnavailable(jobType, 'redis_unavailable');
    return { acquired: false, token: null, fencingToken: null, reason: 'redis_unavailable' };
  }

  const token = crypto.randomUUID();
  const leaseMs = LEADERSHIP_LEASE_MS;

  try {
    const result = await client.set(lockKey(jobType), token, 'PX', leaseMs, 'NX');
    if (result !== 'OK') {
      const state: LeadershipState = {
        ...defaultState(jobType),
        lastError: 'lock_held_by_other',
      };
      setState(jobType, state);
      return {
        acquired: false,
        token: null,
        fencingToken: null,
        reason: 'lock_held_by_other',
      };
    }

    // Monotonically increasing fencing token for this acquisition.
    const fencingToken = await client.incr(fencingKey(jobType));
    const now = Date.now();

    const handle: LeadershipHandle = {
      jobType,
      token,
      fencingToken,
      leaseMs,
      acquiredAt: now,
      renewedAt: now,
      expiresAt: now + leaseMs,
      renewTimer: null,
      lost: false,
      lastError: null,
    };
    handles.set(jobType, handle);
    startRenewTimer(handle);

    const state: LeadershipState = {
      jobType,
      isLeader: true,
      token,
      fencingToken,
      leaseMs,
      acquiredAt: now,
      renewedAt: now,
      expiresAt: now + leaseMs,
      lastError: null,
    };
    setState(jobType, state);

    try {
      await client.set(
        stateKey(jobType),
        JSON.stringify({
          token,
          fencingToken,
          acquiredAt: now,
          expiresAt: now + leaseMs,
        }),
        'PX',
        leaseMs,
      );
    } catch {
      // Best-effort state mirror; ignore failures.
    }

    return { acquired: true, token, fencingToken };
  } catch (err) {
    const state: LeadershipState = {
      ...defaultState(jobType),
      lastError: err instanceof Error ? err.message : String(err),
    };
    setState(jobType, state);
    reportLeadershipUnavailable(jobType, 'redis_unavailable', err);
    return {
      acquired: false,
      token: null,
      fencingToken: null,
      reason: 'redis_unavailable',
    };
  }
}

/**
 * Renew the lease for a job type if this process is the current holder.
 * Returns true when the lease was extended, false otherwise.
 */
export async function renewLeadership(jobType: string): Promise<boolean> {
  const handle = handles.get(jobType);
  if (!handle || handle.lost) {
    return false;
  }

  const client = getClient();
  if (!client) {
    handle.lost = true;
    handle.lastError = 'redis_unavailable';
    clearRenewTimer(handle);
    setState(jobType, {
      jobType,
      isLeader: false,
      token: handle.token,
      fencingToken: handle.fencingToken,
      leaseMs: handle.leaseMs,
      acquiredAt: handle.acquiredAt,
      renewedAt: handle.renewedAt,
      expiresAt: handle.expiresAt,
      lastError: 'redis_unavailable',
    });
    reportLeadershipUnavailable(jobType, 'redis_unavailable');
    return false;
  }

  try {
    const result = await client.eval(
      RENEW_SCRIPT,
      1,
      lockKey(jobType),
      handle.token,
      String(handle.leaseMs),
    );
    if (result !== 1) {
      // Lock was lost (expired and possibly taken over).
      handle.lost = true;
      handle.lastError = 'lease_lost';
      clearRenewTimer(handle);
      setState(jobType, {
        jobType,
        isLeader: false,
        token: handle.token,
        fencingToken: handle.fencingToken,
        leaseMs: handle.leaseMs,
        acquiredAt: handle.acquiredAt,
        renewedAt: handle.renewedAt,
        expiresAt: handle.expiresAt,
        lastError: 'lease_lost',
      });
      reportLeadershipUnavailable(jobType, 'lease_lost');
      return false;
    }

    const now = Date.now();
    handle.renewedAt = now;
    handle.expiresAt = now + handle.leaseMs;
    handle.lastError = null;

    setState(jobType, {
      jobType,
      isLeader: true,
      token: handle.token,
      fencingToken: handle.fencingToken,
      leaseMs: handle.leaseMs,
      acquiredAt: handle.acquiredAt,
      renewedAt: handle.renewedAt,
      expiresAt: handle.expiresAt,
      lastError: null,
    });

    try {
      await client.set(
        stateKey(jobType),
        JSON.stringify({
          token: handle.token,
          fencingToken: handle.fencingToken,
          acquiredAt: handle.acquiredAt,
          expiresAt: handle.expiresAt,
        }),
        'PX',
        handle.leaseMs,
      );
    } catch {
      // Best-effort state mirror; ignore failures.
    }

    return true;
  } catch (err) {
    handle.lost = true;
    handle.lastError = err instanceof Error ? err.message : String(err);
    clearRenewTimer(handle);
    setState(jobType, {
      jobType,
      isLeader: false,
      token: handle.token,
      fencingToken: handle.fencingToken,
      leaseMs: handle.leaseMs,
      acquiredAt: handle.acquiredAt,
      renewedAt: handle.renewedAt,
      expiresAt: handle.expiresAt,
      lastError: handle.lastError,
    });
    reportLeadershipUnavailable(jobType, 'redis_unavailable', err);
    return false;
  }
}

/**
 * Release leadership for a job type. Compare-and-delete ensures only the
 * current holder can release the lock.
 */
export async function release(jobType: string): Promise<boolean> {
  const handle = handles.get(jobType);
  if (!handle) {
    return false;
  }

  clearRenewTimer(handle);
  handles.delete(jobType);

  const client = getClient();
  let released = false;

  if (client) {
    try {
      const result = await client.eval(
        RELEASE_SCRIPT,
        1,
        lockKey(jobType),
        handle.token,
      );
      released = result === 1;
    } catch (err) {
      logger.warn(
        { jobType, err },
        'Failed to release job leadership lock',
      );
    }

    try {
      await client.del(stateKey(jobType));
    } catch {
      // Best-effort cleanup.
    }
  }

  setState(jobType, {
    jobType,
    isLeader: false,
    token: null,
    fencingToken: handle.fencingToken,
    leaseMs: handle.leaseMs,
    acquiredAt: handle.acquiredAt,
    renewedAt: handle.renewedAt,
    expiresAt: handle.expiresAt,
    lastError: released ? null : 'released',
  });

  return released;
}

/**
 * Returns true if this process currently holds a valid (non-lost) lease for the job.
 */
export function isLeader(jobType: string): boolean {
  const handle = handles.get(jobType);
  if (!handle || handle.lost) return false;
  return handle.expiresAt > Date.now();
}

/**
 * Returns the current leadership state for a job type.
 */
export function getLeadershipState(jobType: string): LeadershipState {
  const handle = handles.get(jobType);
  if (handle) {
    return {
      jobType,
      isLeader: !handle.lost && handle.expiresAt > Date.now(),
      token: handle.token,
      fencingToken: handle.fencingToken,
      leaseMs: handle.leaseMs,
      acquiredAt: handle.acquiredAt,
      renewedAt: handle.renewedAt,
      expiresAt: handle.expiresAt,
      lastError: handle.lastError,
    };
  }
  return states.get(jobType) ?? defaultState(jobType);
}

/**
 * Returns leadership state for all known job types.
 */
export function getAllLeadershipStates(): LeadershipState[] {
  const jobTypes = new Set<string>([...handles.keys(), ...states.keys()]);
  return Array.from(jobTypes).map((jobType) => getLeadershipState(jobType));
}

/**
 * Returns the fencing token for the current leadership, or null if not leader.
 */
export function getFencingToken(jobType: string): number | null {
  const handle = handles.get(jobType);
  if (!handle || handle.lost) return null;
  return handle.fencingToken;
}

/**
 * Acquire leadership, run `fn` only if leadership was acquired, then release.
 * When leadership cannot be acquired (another leader or Redis unavailable),
 * `fn` is skipped and `{ executed: false }` is returned.
 */
export async function withLeadership<T>(
  jobType: string,
  fn: (context: { fencingToken: number; token: string }) => Promise<T>,
): Promise<{ executed: boolean; result?: T; reason?: LeadershipUnavailableReason }> {
  const acquired = await acquire(jobType);
  if (!acquired.acquired || !acquired.token || acquired.fencingToken === null) {
    return { executed: false, reason: acquired.reason };
  }

  try {
    const result = await fn({
      fencingToken: acquired.fencingToken,
      token: acquired.token,
    });
    return { executed: true, result };
  } finally {
    await release(jobType);
  }
}

/**
 * Release all leadership locks held by this process. Called during graceful shutdown.
 */
export async function releaseAllLeadership(): Promise<void> {
  const jobTypes = Array.from(handles.keys());
  await Promise.all(
    jobTypes.map((jobType) =>
      release(jobType).catch((err) => {
        logger.warn({ jobType, err }, 'Failed to release leadership during shutdown');
      }),
    ),
  );
}

/**
 * Register shutdown hooks so leadership locks are released on graceful shutdown.
 * Safe to call multiple times.
 */
export function registerLeadershipShutdownHooks(): void {
  if (shutdownHooksRegistered) return;
  shutdownHooksRegistered = true;

  registerShutdownHook('job-leadership-release', async () => {
    await releaseAllLeadership();
  });
}

// Register hooks eagerly on module load so any worker importing this module
// participates in graceful shutdown automatically.
registerLeadershipShutdownHooks();

export default {
  acquire,
  renewLeadership,
  release,
  isLeader,
  getLeadershipState,
  getAllLeadershipStates,
  getFencingToken,
  withLeadership,
  releaseAllLeadership,
  registerLeadershipShutdownHooks,
  LEADERSHIP_LEASE_MS,
  LEADERSHIP_RENEW_INTERVAL_MS,
};