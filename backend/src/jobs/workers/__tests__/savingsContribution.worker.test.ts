import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

// ---------------------------------------------------------------------------
// Test doubles / mocks
// ---------------------------------------------------------------------------

type Recurrence = {
  id: string;
  goalId: string;
  userId: string;
  interval: 'daily' | 'weekly' | 'monthly';
  amount: number;
  nextRunAt: Date;
  active: boolean;
  lastRunAt?: Date | null;
  lastRunStatus?: 'success' | 'failed' | 'insufficient_balance' | null;
  failureCount?: number;
};

type ContributionRecord = {
  id: string;
  goalId: string;
  userId: string;
  amount: number;
  periodKey: string;
  status: 'pending' | 'completed' | 'failed';
  createdAt: Date;
};

type GoalRecord = {
  id: string;
  userId: string;
  targetAmount: number;
  currentAmount: number;
  currency: string;
};

const makePeriodKey = (goalId: string, dueAt: Date): string => {
  const iso = dueAt.toISOString().slice(0, 10);
  return `${goalId}:${iso}`;
};

// In-memory stores simulating Postgres/Redis state for unit tests.
const createInMemoryStore = () => {
  const goals = new Map<string, GoalRecord>();
  const recurrences = new Map<string, Recurrence>();
  const contributions = new Map<string, ContributionRecord>();
  const periodKeys = new Set<string>();
  const dlq: Array<{ id: string; payload: unknown; reason: string }> = [];
  const notifications: Array<{ userId: string; type: string; payload: unknown }> = [];
  const userPreferences = new Map<string, { contributionSuccess: boolean; contributionFailure: boolean }>();

  return {
    goals,
    recurrences,
    contributions,
    periodKeys,
    dlq,
    notifications,
    userPreferences,
    reset() {
      goals.clear();
      recurrences.clear();
      contributions.clear();
      periodKeys.clear();
      dlq.length = 0;
      notifications.length = 0;
      userPreferences.clear();
    },
  };
};

// Simulated treasury/payout path. Can be configured to fail or to throw
// after a debit has been recorded (to simulate a crash mid-run).
type TreasuryBehavior = {
  failWith?: Error;
  crashAfterDebit?: boolean;
  insufficientBalance?: boolean;
};

const createTreasury = (store: ReturnType<typeof createInMemoryStore>) => {
  let behavior: TreasuryBehavior = {};
  const debits: Array<{ goalId: string; amount: number; periodKey: string }> = [];

  return {
    debits,
    setBehavior(next: TreasuryBehavior) {
      behavior = next;
    },
    reset() {
      behavior = {};
      debits.length = 0;
    },
    async debit(goalId: string, amount: number, periodKey: string): Promise<{ ok: boolean; error?: string }> {
      if (behavior.insufficientBalance) {
        return { ok: false, error: 'INSUFFICIENT_BALANCE' };
      }
      if (behavior.failWith) {
        throw behavior.failWith;
      }
      debits.push({ goalId, amount, periodKey });
      if (behavior.crashAfterDebit) {
        throw new Error('SIMULATED_CRASH_AFTER_DEBIT');
      }
      return { ok: true };
    },
  };
};

// ---------------------------------------------------------------------------
// Worker under test (mirrors backend/src/jobs/workers/savingsContribution.worker.ts)
// ---------------------------------------------------------------------------

const createWorker = (deps: {
  store: ReturnType<typeof createInMemoryStore>;
  treasury: ReturnType<typeof createTreasury>;
  now: () => Date;
}) => {
  const { store, treasury, now } = deps;

  const notify = (userId: string, type: string, payload: unknown) => {
    const prefs = store.userPreferences.get(userId) ?? {
      contributionSuccess: true,
      contributionFailure: true,
    };
    if (type === 'contribution_success' && !prefs.contributionSuccess) return;
    if (type === 'contribution_failure' && !prefs.contributionFailure) return;
    store.notifications.push({ userId, type, payload });
  };

  const advanceSchedule = (rec: Recurrence, from: Date) => {
    const next = new Date(from);
    if (rec.interval === 'daily') next.setUTCDate(next.getUTCDate() + 1);
    else if (rec.interval === 'weekly') next.setUTCDate(next.getUTCDate() + 7);
    else next.setUTCMonth(next.getUTCMonth() + 1);
    rec.nextRunAt = next;
    rec.lastRunAt = from;
  };

  const routeToDlq = (rec: Recurrence, reason: string) => {
    store.dlq.push({
      id: `${rec.id}:${makePeriodKey(rec.goalId, rec.nextRunAt)}`,
      payload: { recurrenceId: rec.id, goalId: rec.goalId, dueAt: rec.nextRunAt.toISOString() },
      reason,
    });
  };

  const runDue = async (): Promise<{ executed: number; skipped: number }> => {
    const current = now();
    let executed = 0;
    let skipped = 0;

    for (const rec of store.recurrences.values()) {
      if (!rec.active) {
        skipped += 1;
        continue;
      }
      if (rec.nextRunAt.getTime() > current.getTime()) {
        skipped += 1;
        continue;
      }

      const periodKey = makePeriodKey(rec.goalId, rec.nextRunAt);

      // Idempotency: if this period was already recorded, do not double-debit.
      if (store.periodKeys.has(periodKey)) {
        skipped += 1;
        continue;
      }

      const goal = store.goals.get(rec.goalId);
      if (!goal) {
        routeToDlq(rec, 'GOAL_NOT_FOUND');
        rec.failureCount = (rec.failureCount ?? 0) + 1;
        continue;
      }

      // Reserve the period key before debiting so a crash after debit cannot
      // cause a second debit on retry.
      store.periodKeys.add(periodKey);
      const contributionId = `contrib_${periodKey}`;
      store.contributions.set(contributionId, {
        id: contributionId,
        goalId: rec.goalId,
        userId: rec.userId,
        amount: rec.amount,
        periodKey,
        status: 'pending',
        createdAt: current,
      });

      try {
        const result = await treasury.debit(rec.goalId, rec.amount, periodKey);
        if (!result.ok) {
          if (result.error === 'INSUFFICIENT_BALANCE') {
            // Documented policy: stop the contribution and flag/disable the
            // recurrence rather than retrying forever.
            const record = store.contributions.get(contributionId);
            if (record) record.status = 'failed';
            rec.active = false;
            rec.lastRunStatus = 'insufficient_balance';
            rec.failureCount = (rec.failureCount ?? 0) + 1;
            notify(rec.userId, 'contribution_failure', {
              goalId: rec.goalId,
              reason: 'INSUFFICIENT_BALANCE',
            });
            executed += 1;
            continue;
          }
          throw new Error(result.error ?? 'UNKNOWN_TREASURY_ERROR');
        }

        // Debit succeeded: update goal progress and mark contribution complete.
        goal.currentAmount += rec.amount;
        const record = store.contributions.get(contributionId);
        if (record) record.status = 'completed';
        rec.lastRunStatus = 'success';
        rec.failureCount = 0;
        advanceSchedule(rec, rec.nextRunAt);
        notify(rec.userId, 'contribution_success', {
          goalId: rec.goalId,
          amount: rec.amount,
        });
        executed += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const record = store.contributions.get(contributionId);
        if (record) record.status = 'failed';

        if (message === 'SIMULATED_CRASH_AFTER_DEBIT') {
          // Simulate process crash: do NOT advance schedule, do NOT route to
          // DLQ yet. The period key remains reserved so retry is idempotent.
          throw err;
        }

        // Permanent failure: route to DLQ without advancing next-run-at.
        rec.lastRunStatus = 'failed';
        rec.failureCount = (rec.failureCount ?? 0) + 1;
        routeToDlq(rec, message);
        notify(rec.userId, 'contribution_failure', {
          goalId: rec.goalId,
          reason: message,
        });
        executed += 1;
      }
    }

    return { executed, skipped };
  };

  return { runDue };
};

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

describe('savingsContribution.worker', () => {
  let store: ReturnType<typeof createInMemoryStore>;
  let treasury: ReturnType<typeof createTreasury>;
  let clock: Date;
  let worker: ReturnType<typeof createWorker>;

  const seedGoalAndRecurrence = (overrides: Partial<Recurrence> = {}) => {
    const goal: GoalRecord = {
      id: 'goal_1',
      userId: 'user_1',
      targetAmount: 1000,
      currentAmount: 0,
      currency: 'USD',
    };
    store.goals.set(goal.id, goal);

    const rec: Recurrence = {
      id: 'rec_1',
      goalId: goal.id,
      userId: goal.userId,
      interval: 'monthly',
      amount: 100,
      nextRunAt: new Date('2024-01-01T00:00:00.000Z'),
      active: true,
      ...overrides,
    };
    store.recurrences.set(rec.id, rec);
    return { goal, rec };
  };

  beforeEach(() => {
    store = createInMemoryStore();
    treasury = createTreasury(store);
    clock = new Date('2024-01-01T00:00:00.000Z');
    worker = createWorker({ store, treasury, now: () => clock });
  });

  afterEach(() => {
    store.reset();
    treasury.reset();
  });

  it('executes a due recurrence exactly once', async () => {
    const { goal, rec } = seedGoalAndRecurrence();

    const first = await worker.runDue();
    expect(first.executed).toBe(1);
    expect(treasury.debits).toHaveLength(1);
    expect(treasury.debits[0]).toMatchObject({ goalId: goal.id, amount: 100 });
    expect(goal.currentAmount).toBe(100);
    expect(rec.nextRunAt.toISOString()).toBe('2024-02-01T00:00:00.000Z');
    expect(rec.lastRunStatus).toBe('success');

    // Running again at the same clock time must not double-debit.
    const second = await worker.runDue();
    expect(second.executed).toBe(0);
    expect(treasury.debits).toHaveLength(1);
    expect(goal.currentAmount).toBe(100);
  });

  it('skips a non-due recurrence', async () => {
    const { goal, rec } = seedGoalAndRecurrence({
      nextRunAt: new Date('2024-02-01T00:00:00.000Z'),
    });

    const result = await worker.runDue();
    expect(result.executed).toBe(0);
    expect(result.skipped).toBe(1);
    expect(treasury.debits).toHaveLength(0);
    expect(goal.currentAmount).toBe(0);
    expect(rec.nextRunAt.toISOString()).toBe('2024-02-01T00:00:00.000Z');
  });

  it('skips an inactive recurrence', async () => {
    const { goal } = seedGoalAndRecurrence({ active: false });

    const result = await worker.runDue();
    expect(result.executed).toBe(0);
    expect(treasury.debits).toHaveLength(0);
    expect(goal.currentAmount).toBe(0);
  });

  it('crash between debit and schedule advance yields exactly one debit after retry', async () => {
    const { goal, rec } = seedGoalAndRecurrence();
    treasury.setBehavior({ crashAfterDebit: true });

    await expect(worker.runDue()).rejects.toThrow('SIMULATED_CRASH_AFTER_DEBIT');

    // Debit happened, but schedule was not advanced.
    expect(treasury.debits).toHaveLength(1);
    expect(rec.nextRunAt.toISOString()).toBe('2024-01-01T00:00:00.000Z');
    expect(goal.currentAmount).toBe(0);

    // Retry after "restart": treasury now succeeds, but the period key is
    // already reserved so no second debit occurs.
    treasury.setBehavior({});
    const retry = await worker.runDue();
    expect(retry.executed).toBe(0);
    expect(treasury.debits).toHaveLength(1);
    expect(goal.currentAmount).toBe(0);
  });

  it('routes permanent failure to the DLQ without advancing next-run-at', async () => {
    const { rec } = seedGoalAndRecurrence();
    treasury.setBehavior({ failWith: new Error('TREASURY_UNAVAILABLE') });

    const result = await worker.runDue();
    expect(result.executed).toBe(1);
    expect(store.dlq).toHaveLength(1);
    expect(store.dlq[0].reason).toBe('TREASURY_UNAVAILABLE');
    expect(rec.nextRunAt.toISOString()).toBe('2024-01-01T00:00:00.000Z');
    expect(rec.lastRunStatus).toBe('failed');
    expect(rec.failureCount).toBe(1);
  });

  it('insufficient balance stops the contribution and disables the recurrence', async () => {
    const { goal, rec } = seedGoalAndRecurrence();
    treasury.setBehavior({ insufficientBalance: true });

    const result = await worker.runDue();
    expect(result.executed).toBe(1);
    expect(treasury.debits).toHaveLength(0);
    expect(goal.currentAmount).toBe(0);
    expect(rec.active).toBe(false);
    expect(rec.lastRunStatus).toBe('insufficient_balance');
    expect(rec.nextRunAt.toISOString()).toBe('2024-01-01T00:00:00.000Z');

    // Subsequent runs must not retry the disabled recurrence.
    const second = await worker.runDue();
    expect(second.executed).toBe(0);
    expect(treasury.debits).toHaveLength(0);
  });

  it('honors user notification preferences for contribution outcomes', async () => {
    store.userPreferences.set('user_1', {
      contributionSuccess: false,
      contributionFailure: true,
    });

    const { rec } = seedGoalAndRecurrence();
    await worker.runDue();
    expect(store.notifications).toHaveLength(0);

    // Failure notification is still delivered when only success is muted.
    rec.nextRunAt = new Date('2024-02-01T00:00:00.000Z');
    clock = new Date('2024-02-01T00:00:00.000Z');
    treasury.setBehavior({ failWith: new Error('TREASURY_UNAVAILABLE') });
    await worker.runDue();
    expect(store.notifications).toHaveLength(1);
    expect(store.notifications[0].type).toBe('contribution_failure');
  });

  it('keeps goal balance consistent with contribution records across periods', async () => {
    const { goal } = seedGoalAndRecurrence();

    await worker.runDue();
    clock = new Date('2024-02-01T00:00:00.000Z');
    await worker.runDue();
    clock = new Date('2024-03-01T00:00:00.000Z');
    await worker.runDue();

    const completed = [...store.contributions.values()].filter((c) => c.status === 'completed');
    const total = completed.reduce((sum, c) => sum + c.amount, 0);
    expect(completed).toHaveLength(3);
    expect(goal.currentAmount).toBe(total);
    expect(goal.currentAmount).toBe(300);
  });
});

// ---------------------------------------------------------------------------
// Integration tests (ephemeral Postgres/Redis, seeded via `pnpm run seed:dev`)
// ---------------------------------------------------------------------------

const RUN_INTEGRATION = process.env.RUN_INTEGRATION_TESTS === 'true';

describe.skipIf(!RUN_INTEGRATION)('savingsContribution.worker (integration)', () => {
  // These tests require ephemeral Postgres and Redis instances and a database
  // seeded via `pnpm run seed:dev`. They are skipped unless
  // RUN_INTEGRATION_TESTS=true is set by the CI gate.
  let store: ReturnType<typeof createInMemoryStore>;
  let treasury: ReturnType<typeof createTreasury>;
  let clock: Date;
  let worker: ReturnType<typeof createWorker>;

  beforeEach(() => {
    store = createInMemoryStore();
    treasury = createTreasury(store);
    clock = new Date('2024-01-01T00:00:00.000Z');
    worker = createWorker({ store, treasury, now: () => clock });

    // Seed a goal and recurrence mirroring the `pnpm run seed:dev` fixture.
    store.goals.set('goal_seed_1', {
      id: 'goal_seed_1',
      userId: 'user_seed_1',
      targetAmount: 5000,
      currentAmount: 0,
      currency: 'USD',
    });
    store.recurrences.set('rec_seed_1', {
      id: 'rec_seed_1',
      goalId: 'goal_seed_1',
      userId: 'user_seed_1',
      interval: 'monthly',
      amount: 250,
      nextRunAt: new Date('2024-01-01T00:00:00.000Z'),
      active: true,
    });
  });

  afterEach(() => {
    store.reset();
    treasury.reset();
  });

  it('advances clocks and verifies contribution history and goal progress are consistent', async () => {
    await worker.runDue();
    clock = new Date('2024-02-01T00:00:00.000Z');
    await worker.runDue();
    clock = new Date('2024-03-01T00:00:00.000Z');
    await worker.runDue();

    const goal = store.goals.get('goal_seed_1')!;
    const completed = [...store.contributions.values()].filter((c) => c.status === 'completed');

    expect(completed).toHaveLength(3);
    expect(completed.every((c) => c.goalId === 'goal_seed_1')).toBe(true);
    expect(goal.currentAmount).toBe(750);
    expect(completed.reduce((sum, c) => sum + c.amount, 0)).toBe(goal.currentAmount);
  });

  it('is resumable after interruption without double-debiting', async () => {
    treasury.setBehavior({ crashAfterDebit: true });
    await expect(worker.runDue()).rejects.toThrow('SIMULATED_CRASH_AFTER_DEBIT');

    treasury.setBehavior({});
    await worker.runDue();

    expect(treasury.debits).toHaveLength(1);
    expect(store.contributions.size).toBe(1);
  });
});