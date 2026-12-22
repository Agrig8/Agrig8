import { randomUUID } from 'crypto';
import { logger } from '../../utils/logger';
import { savingsService } from '../../services/savings.service';
import { deadLetterQueue } from '../deadLetter';
import { leadershipLock } from '../leadershipLock';
import { notificationService } from '../../services/notification.service';

export interface SavingsContributionJobData {
  goalId: string;
  duePeriod: string;
  scheduledFor: string;
  attempt?: number;
}

export interface SavingsContributionJobResult {
  status: 'executed' | 'skipped' | 'duplicate' | 'failed';
  goalId: string;
  duePeriod: string;
  contributionId?: string;
  reason?: string;
}

const MAX_ATTEMPTS = 5;
const LEADERSHIP_LOCK_KEY = 'savings-contribution-worker';
const LEADERSHIP_LOCK_TTL_MS = 60_000;

/**
 * Builds the idempotency key for a (goal, due period) pair.
 * A uniqueness constraint on this key prevents double execution after a crash.
 */
export function buildIdempotencyKey(goalId: string, duePeriod: string): string {
  return `savings-contribution:${goalId}:${duePeriod}`;
}

/**
 * Computes the due period identifier for a recurrence run based on its next-run-at timestamp.
 * Uses ISO date (YYYY-MM-DD) of the scheduled run so a given period maps to exactly one key.
 */
export function computeDuePeriod(nextRunAt: Date | string): string {
  const date = typeof nextRunAt === 'string' ? new Date(nextRunAt) : nextRunAt;
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid nextRunAt value: ${String(nextRunAt)}`);
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Selects all savings goals with active recurrences whose next-run-at is due.
 */
export async function selectDueRecurrences(now: Date = new Date()): Promise<SavingsContributionJobData[]> {
  const dueGoals = await savingsService.findDueRecurrences(now);
  return dueGoals.map((goal) => ({
    goalId: goal.id,
    duePeriod: computeDuePeriod(goal.nextRunAt),
    scheduledFor: new Date(goal.nextRunAt).toISOString(),
  }));
}

/**
 * Executes a single recurring contribution for a goal.
 *
 * Guarantees:
 * - Idempotent per (goal, due period): if a contribution record already exists for the
 *   idempotency key, the run is skipped and the schedule is advanced only if not already done.
 * - Resumable: the contribution is recorded before the schedule is advanced, so a crash
 *   between debit and schedule advance results in exactly one debit on retry.
 * - Permanent failures are routed to the DLQ and do NOT advance next-run-at.
 */
export async function processSavingsContribution(
  job: SavingsContributionJobData,
): Promise<SavingsContributionJobResult> {
  const { goalId, duePeriod } = job;
  const idempotencyKey = buildIdempotencyKey(goalId, duePeriod);
  const attempt = job.attempt ?? 1;

  const goal = await savingsService.getGoalById(goalId);
  if (!goal) {
    return { status: 'skipped', goalId, duePeriod, reason: 'goal-not-found' };
  }

  if (!goal.recurrence || !goal.recurrence.active) {
    return { status: 'skipped', goalId, duePeriod, reason: 'recurrence-inactive' };
  }

  // Idempotency check: has this (goal, due period) already been executed?
  const existing = await savingsService.findContributionByIdempotencyKey(idempotencyKey);
  if (existing) {
    // Contribution was already recorded (possibly before a crash). Ensure the schedule
    // has been advanced; if not, advance it now without re-debiting.
    if (existing.status === 'completed') {
      await advanceScheduleIfNeeded(goalId, duePeriod, existing.id);
      return {
        status: 'duplicate',
        goalId,
        duePeriod,
        contributionId: existing.id,
        reason: 'already-executed',
      };
    }
    if (existing.status === 'failed') {
      // A previously recorded permanent failure; do not retry forever.
      return {
        status: 'failed',
        goalId,
        duePeriod,
        contributionId: existing.id,
        reason: existing.failureReason ?? 'previously-failed',
      };
    }
    // Pending/in-progress record from an interrupted run: resume by finalizing it.
    return resumePendingContribution(goalId, duePeriod, existing.id, idempotencyKey);
  }

  // Insufficient balance policy: stop the contribution and flag/disable the recurrence
  // rather than retrying forever.
  const balance = await savingsService.getAvailableBalance(goal.userId);
  if (balance < goal.recurrence.amount) {
    const failureReason = 'insufficient-balance';
    await savingsService.recordContributionFailure({
      goalId,
      idempotencyKey,
      duePeriod,
      amount: goal.recurrence.amount,
      failureReason,
    });
    await savingsService.flagRecurrenceInsufficientBalance(goalId, failureReason);
    await notifyContributionOutcome(goal.userId, goalId, 'failed', failureReason);
    return { status: 'failed', goalId, duePeriod, reason: failureReason };
  }

  // Record a pending contribution first so a crash after debit is recoverable.
  const pending = await savingsService.createPendingContribution({
    goalId,
    idempotencyKey,
    duePeriod,
    amount: goal.recurrence.amount,
  });

  try {
    // Execute the contribution via the treasury/payout path.
    const contribution = await savingsService.executeContribution({
      goalId,
      contributionId: pending.id,
      amount: goal.recurrence.amount,
      idempotencyKey,
    });

    // Advance next-run-at only after the outcome is recorded.
    await advanceScheduleIfNeeded(goalId, duePeriod, contribution.id);
    await notifyContributionOutcome(goal.userId, goalId, 'completed');
    return {
      status: 'executed',
      goalId,
      duePeriod,
      contributionId: contribution.id,
    };
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    const isPermanent = isPermanentFailure(error);

    await savingsService.recordContributionFailure({
      goalId,
      idempotencyKey,
      duePeriod,
      amount: goal.recurrence.amount,
      failureReason: error.message,
      contributionId: pending.id,
    });

    if (isPermanent || attempt >= MAX_ATTEMPTS) {
      // Permanent failure: route to DLQ, do NOT advance next-run-at.
      await deadLetterQueue.enqueue({
        queue: 'savings-contribution',
        jobId: randomUUID(),
        payload: { ...job, attempt },
        error: error.message,
        attempts: attempt,
      });
      await savingsService.flagRecurrenceFailure(goalId, error.message);
      await notifyContributionOutcome(goal.userId, goalId, 'failed', error.message);
      return { status: 'failed', goalId, duePeriod, reason: error.message };
    }

    // Transient failure: rethrow so the queue retries with backoff.
    throw error;
  }
}

async function resumePendingContribution(
  goalId: string,
  duePeriod: string,
  contributionId: string,
  idempotencyKey: string,
): Promise<SavingsContributionJobResult> {
  const goal = await savingsService.getGoalById(goalId);
  if (!goal || !goal.recurrence) {
    return { status: 'skipped', goalId, duePeriod, reason: 'goal-not-found' };
  }
  try {
    const contribution = await savingsService.finalizeContribution({
      goalId,
      contributionId,
      idempotencyKey,
    });
    await advanceScheduleIfNeeded(goalId, duePeriod, contribution.id);
    await notifyContributionOutcome(goal.userId, goalId, 'completed');
    return { status: 'executed', goalId, duePeriod, contributionId: contribution.id };
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    await savingsService.recordContributionFailure({
      goalId,
      idempotencyKey,
      duePeriod,
      amount: goal.recurrence.amount,
      failureReason: error.message,
      contributionId,
    });
    await deadLetterQueue.enqueue({
      queue: 'savings-contribution',
      jobId: randomUUID(),
      payload: { goalId, duePeriod, scheduledFor: new Date().toISOString() },
      error: error.message,
      attempts: MAX_ATTEMPTS,
    });
    await savingsService.flagRecurrenceFailure(goalId, error.message);
    await notifyContributionOutcome(goal.userId, goalId, 'failed', error.message);
    return { status: 'failed', goalId, duePeriod, reason: error.message };
  }
}

async function advanceScheduleIfNeeded(
  goalId: string,
  duePeriod: string,
  contributionId: string,
): Promise<void> {
  const goal = await savingsService.getGoalById(goalId);
  if (!goal || !goal.recurrence) return;
  const currentPeriod = computeDuePeriod(goal.recurrence.nextRunAt);
  if (currentPeriod !== duePeriod) {
    // Schedule already advanced for this period.
    return;
  }
  await savingsService.advanceRecurrenceSchedule(goalId, contributionId);
}

async function notifyContributionOutcome(
  userId: string,
  goalId: string,
  outcome: 'completed' | 'failed',
  reason?: string,
): Promise<void> {
  try {
    const prefs = await notificationService.getPreferences(userId);
    if (!prefs.savingsContributions) {
      return;
    }
    await notificationService.createInAppNotification({
      userId,
      type: outcome === 'completed' ? 'savings_contribution_completed' : 'savings_contribution_failed',
      title:
        outcome === 'completed'
          ? 'Recurring contribution completed'
          : 'Recurring contribution failed',
      body:
        outcome === 'completed'
          ? 'Your scheduled savings contribution was processed successfully.'
          : `Your scheduled savings contribution could not be processed${reason ? `: ${reason}` : '.'}`,
      metadata: { goalId, outcome, reason },
    });
  } catch (err) {
    logger.warn('Failed to send savings contribution notification', {
      userId,
      goalId,
      outcome,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function isPermanentFailure(error: Error): boolean {
  const message = error.message.toLowerCase();
  const permanentPatterns = [
    'insufficient',
    'invalid',
    'not found',
    'closed',
    'disabled',
    'unauthorized',
    'forbidden',
    'permanent',
  ];
  return permanentPatterns.some((pattern) => message.includes(pattern));
}

/**
 * Worker entrypoint: acquires the leadership lock, selects due recurrences,
 * and processes each one. Only the leader executes contributions.
 */
export async function runSavingsContributionWorker(now: Date = new Date()): Promise<SavingsContributionJobResult[]> {
  const acquired = await leadershipLock.acquire(LEADERSHIP_LOCK_KEY, LEADERSHIP_LOCK_TTL_MS);
  if (!acquired) {
    logger.debug('Savings contribution worker skipped: leadership lock not acquired');
    return [];
  }

  const results: SavingsContributionJobResult[] = [];
  try {
    const dueJobs = await selectDueRecurrences(now);
    for (const job of dueJobs) {
      try {
        const result = await processSavingsContribution(job);
        results.push(result);
      } catch (err) {
        logger.error('Savings contribution job failed transiently', {
          goalId: job.goalId,
          duePeriod: job.duePeriod,
          error: err instanceof Error ? err.message : String(err),
        });
        results.push({
          status: 'failed',
          goalId: job.goalId,
          duePeriod: job.duePeriod,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } finally {
    await leadershipLock.release(LEADERSHIP_LOCK_KEY);
  }

  return results;
}

export default {
  runSavingsContributionWorker,
  processSavingsContribution,
  selectDueRecurrences,
  buildIdempotencyKey,
  computeDuePeriod,
};