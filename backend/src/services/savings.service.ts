import { PrismaClient, Goal, Vault } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";

interface GoalAnalytics {
    goalId: string;
    targetAmountUsdc: string;
    currentAmountUsdc: string;
    percentageComplete: number;
    daysRemaining: number;
    deadline: string;
    status: string;
    vaultBalance: string;
    isOnTrack: boolean;
}

interface GoalsAnalyticsResponse {
    walletAddress: string;
    totalGoals: number;
    activeGoals: number;
    completedGoals: number;
    totalTargetAmount: string;
    totalCurrentAmount: string;
    overallProgressPercentage: number;
    goals: GoalAnalytics[];
    timestamp: string;
}

export interface GoalContributionItem {
    id: number;
    amountUsdc: string;
    txHash: string;
    createdAt: string;
}

export interface GoalContributionsPage {
    goalId: string;
    data: GoalContributionItem[];
    /** Cursor for the next page; `null` when there are no more results. */
    nextCursor: number | null;
}

type SavingsDatabase = Pick<PrismaClient, "goal" | "vault" | "user">;

export type RecurrenceInterval = "DAILY" | "WEEKLY" | "MONTHLY";

export const RECURRENCE_INTERVALS: readonly RecurrenceInterval[] = [
    "DAILY",
    "WEEKLY",
    "MONTHLY",
];

export interface RecurrenceDefinitionInput {
    interval: RecurrenceInterval;
    amountUsdc: string;
    nextRunAt: Date;
    active?: boolean;
}

export interface GoalRecurrence {
    id: number;
    goalId: string;
    interval: RecurrenceInterval;
    amountUsdc: string;
    nextRunAt: Date;
    active: boolean;
    lastRunAt: Date | null;
    failureCount: number;
    disabledReason: string | null;
}

export interface DueRecurrence {
    recurrenceId: number;
    goalId: string;
    vaultId: string;
    userId: number;
    interval: RecurrenceInterval;
    amountUsdc: string;
    nextRunAt: Date;
    /** Stable identifier of the period this run belongs to (ISO timestamp of nextRunAt). */
    duePeriod: string;
}

export type ContributionOutcomeStatus = "SUCCESS" | "FAILED";

export interface RecordContributionOutcomeInput {
    recurrenceId: number;
    goalId: string;
    duePeriod: string;
    status: ContributionOutcomeStatus;
    amountUsdc: string;
    txHash?: string | null;
    error?: string | null;
    /** When true the recurrence is deactivated (e.g. insufficient balance). */
    disableRecurrence?: boolean;
    disabledReason?: string | null;
    /** When true the schedule is advanced to the next period after recording the outcome. */
    advanceSchedule?: boolean;
}

export interface RecordContributionOutcomeResult {
    recorded: boolean;
    duplicate: boolean;
    recurrence: GoalRecurrence | null;
}

const MAX_RECURRENCE_FAILURES = 3;

export function validateRecurrenceDefinition(
    input: RecurrenceDefinitionInput
): RecurrenceDefinitionInput {
    if (!RECURRENCE_INTERVALS.includes(input.interval)) {
        throw new Error(
            `Invalid recurrence interval: ${String(input.interval)}. Expected one of ${RECURRENCE_INTERVALS.join(", ")}`
        );
    }

    if (!/^\d+$/.test(input.amountUsdc) || BigInt(input.amountUsdc) <= 0n) {
        throw new Error("Recurrence amountUsdc must be a positive integer string");
    }

    if (!(input.nextRunAt instanceof Date) || Number.isNaN(input.nextRunAt.getTime())) {
        throw new Error("Recurrence nextRunAt must be a valid date");
    }

    return {
        interval: input.interval,
        amountUsdc: input.amountUsdc,
        nextRunAt: input.nextRunAt,
        active: input.active ?? true,
    };
}

export function computeNextRunAt(from: Date, interval: RecurrenceInterval): Date {
    const next = new Date(from.getTime());
    switch (interval) {
        case "DAILY":
            next.setUTCDate(next.getUTCDate() + 1);
            break;
        case "WEEKLY":
            next.setUTCDate(next.getUTCDate() + 7);
            break;
        case "MONTHLY":
            next.setUTCMonth(next.getUTCMonth() + 1);
            break;
        default:
            throw new Error(`Unsupported recurrence interval: ${String(interval)}`);
    }
    return next;
}

export class SavingsService {
    constructor(private readonly prisma: SavingsDatabase = defaultPrisma) { }

    /**
     * Fetch all goals for a user and compute analytics
     * Correlates live Soroban balances with goal progression
     */
    async getGoalsAnalytics(walletAddress: string): Promise<GoalsAnalyticsResponse> {
        const normalizedAddress = walletAddress.toLowerCase();

        // Fetch user and their vaults
        const user = await this.prisma.user.findUnique({
            where: { walletAddress: normalizedAddress },
            include: {
                vaults: {
                    include: {
                        goals: {
                            where: { status: "ACTIVE" },
                        },
                    },
                },
            },
        });

        if (!user) {
            throw new Error(`User not found: ${walletAddress}`);
        }

        // Fetch all goals (active and completed) for analytics
        const allGoals = await this.prisma.goal.findMany({
            where: { userId: user.id },
            include: { vault: true },
        });

        // Compute analytics for each goal
        const goalsAnalytics: GoalAnalytics[] = allGoals.map((goal) => {
            const targetAmount = BigInt(goal.targetAmountUsdc);
            const currentAmount = BigInt(goal.currentAmountUsdc);
            const percentageComplete =
                targetAmount > 0n
                    ? Number((currentAmount * 100n) / targetAmount)
                    : 0;

            const now = new Date();
            const deadline = new Date(goal.deadline);
            const daysRemaining = Math.ceil(
                (deadline.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
            );

            // Determine if goal is on track
            // On track if: (daysRemaining / totalDays) >= (percentageComplete / 100)
            const createdDate = new Date(goal.createdAt);
            const totalDays = Math.ceil(
                (deadline.getTime() - createdDate.getTime()) / (1000 * 60 * 60 * 24)
            );
            const expectedProgress = totalDays > 0 ? 100 - (daysRemaining / totalDays) * 100 : 100;
            const isOnTrack = percentageComplete >= expectedProgress * 0.9; // 90% threshold

            return {
                goalId: goal.goalId,
                targetAmountUsdc: goal.targetAmountUsdc,
                currentAmountUsdc: goal.currentAmountUsdc,
                percentageComplete,
                daysRemaining: Math.max(0, daysRemaining),
                deadline: deadline.toISOString(),
                status: goal.status,
                vaultBalance: goal.vault.balanceUsdc,
                isOnTrack,
            };
        });

        // Calculate aggregate metrics
        const activeGoals = goalsAnalytics.filter((g) => g.status === "ACTIVE");
        const completedGoals = goalsAnalytics.filter((g) => g.status === "COMPLETED");

        const totalTargetAmount = allGoals.reduce(
            (sum, goal) => sum + BigInt(goal.targetAmountUsdc),
            0n
        );
        const totalCurrentAmount = allGoals.reduce(
            (sum, goal) => sum + BigInt(goal.currentAmountUsdc),
            0n
        );

        const overallProgressPercentage =
            totalTargetAmount > 0n
                ? Number((totalCurrentAmount * 100n) / totalTargetAmount)
                : 0;

        return {
            walletAddress: normalizedAddress,
            totalGoals: allGoals.length,
            activeGoals: activeGoals.length,
            completedGoals: completedGoals.length,
            totalTargetAmount: totalTargetAmount.toString(),
            totalCurrentAmount: totalCurrentAmount.toString(),
            overallProgressPercentage,
            goals: goalsAnalytics,
            timestamp: new Date().toISOString(),
        };
    }

    /**
     * Create a new vault for a user
     */
    async createVault(
        walletAddress: string,
        vaultId: string,
        initialBalance: string = "0"
    ): Promise<Vault> {
        const normalizedAddress = walletAddress.toLowerCase();

        // Ensure user exists
        const user = await this.prisma.user.findUnique({
            where: { walletAddress: normalizedAddress },
        });

        if (!user) {
            throw new Error(`User not found: ${walletAddress}`);
        }

        return this.prisma.vault.create({
            data: {
                vaultId,
                ownerAddress: normalizedAddress,
                balanceUsdc: initialBalance,
            },
        });
    }

    /**
     * Create a new goal linked to a vault
     */
    async createGoal(
        walletAddress: string,
        goalId: string,
        vaultId: string,
        targetAmountUsdc: string,
        deadline: Date
    ): Promise<Goal> {
        const normalizedAddress = walletAddress.toLowerCase();

        const user = await this.prisma.user.findUnique({
            where: { walletAddress: normalizedAddress },
        });

        if (!user) {
            throw new Error(`User not found: ${walletAddress}`);
        }

        const vault = await this.prisma.vault.findUnique({
            where: { vaultId },
        });

        if (!vault) {
            throw new Error(`Vault not found: ${vaultId}`);
        }

        return this.prisma.goal.create({
            data: {
                goalId,
                vaultId,
                userId: user.id,
                targetAmountUsdc,
                deadline,
            },
        });
    }

    /**
     * Update goal progress (called by event listener when deposits occur)
     */
    async updateGoalProgress(
        goalId: string,
        currentAmountUsdc: string
    ): Promise<Goal> {
        return this.prisma.goal.update({
            where: { goalId },
            data: { currentAmountUsdc },
        });
    }

    /**
     * Update vault balance (called by event listener)
     */
    async updateVaultBalance(vaultId: string, balanceUsdc: string): Promise<Vault> {
        return this.prisma.vault.update({
            where: { vaultId },
            data: { balanceUsdc },
        });
    }

    /**
     * Mark goal as completed
     */
    async completeGoal(goalId: string): Promise<Goal> {
        return this.prisma.goal.update({
            where: { goalId },
            data: { status: "COMPLETED" },
        });
    }

    /**
     * Cancel a goal
     */
    async cancelGoal(goalId: string): Promise<Goal> {
        return this.prisma.goal.update({
            where: { goalId },
            data: { status: "CANCELLED" },
        });
    }

    /**
     * Attach or replace the recurrence definition for a goal.
     */
    async setGoalRecurrence(
        goalId: string,
        input: RecurrenceDefinitionInput
    ): Promise<GoalRecurrence> {
        const validated = validateRecurrenceDefinition(input);

        const goal = await this.prisma.goal.findUnique({ where: { goalId } });
        if (!goal) {
            throw new Error(`Goal not found: ${goalId}`);
        }

        const existing = await (this.prisma as any).goalRecurrence.findUnique({
            where: { goalId },
        });

        const data = {
            goalId,
            interval: validated.interval,
            amountUsdc: validated.amountUsdc,
            nextRunAt: validated.nextRunAt,
            active: validated.active ?? true,
            disabledReason: null,
            failureCount: 0,
        };

        const row = existing
            ? await (this.prisma as any).goalRecurrence.update({
                where: { goalId },
                data,
            })
            : await (this.prisma as any).goalRecurrence.create({ data });

        return this.toGoalRecurrence(row);
    }

    /**
     * Fetch the recurrence definition for a goal, if any.
     */
    async getGoalRecurrence(goalId: string): Promise<GoalRecurrence | null> {
        const row = await (this.prisma as any).goalRecurrence.findUnique({
            where: { goalId },
        });
        return row ? this.toGoalRecurrence(row) : null;
    }

    /**
     * Enable or disable a goal's recurrence.
     */
    async setGoalRecurrenceActive(
        goalId: string,
        active: boolean,
        disabledReason: string | null = null
    ): Promise<GoalRecurrence> {
        const row = await (this.prisma as any).goalRecurrence.update({
            where: { goalId },
            data: {
                active,
                disabledReason: active ? null : disabledReason,
                ...(active ? { failureCount: 0 } : {}),
            },
        });
        return this.toGoalRecurrence(row);
    }

    /**
     * Select active recurrences whose nextRunAt is at or before `now`.
     * Ordered by nextRunAt so the oldest due runs are processed first.
     */
    async selectDueRecurrences(now: Date = new Date(), limit = 100): Promise<DueRecurrence[]> {
        const rows = await (this.prisma as any).goalRecurrence.findMany({
            where: {
                active: true,
                nextRunAt: { lte: now },
            },
            orderBy: { nextRunAt: "asc" },
            take: Math.min(Math.max(1, limit), 500),
            include: { goal: true },
        });

        return rows
            .filter((r: any) => r.goal && r.goal.status === "ACTIVE")
            .map((r: any) => ({
                recurrenceId: r.id,
                goalId: r.goalId,
                vaultId: r.goal.vaultId,
                userId: r.goal.userId,
                interval: r.interval as RecurrenceInterval,
                amountUsdc: r.amountUsdc,
                nextRunAt: r.nextRunAt,
                duePeriod: r.nextRunAt.toISOString(),
            }));
    }

    /**
     * Record the outcome of a contribution run idempotently per (goal, due period).
     *
     * A uniqueness key on (goalId, duePeriod) guarantees that a crash between the
     * debit and the schedule advance cannot produce a second debit on retry: the
     * second attempt observes the existing record and returns `duplicate: true`.
     *
     * The schedule is only advanced when the outcome is recorded successfully and
     * `advanceSchedule` is true. Permanent failures (e.g. insufficient balance) can
     * disable the recurrence instead of retrying forever.
     */
    async recordContributionOutcome(
        input: RecordContributionOutcomeInput
    ): Promise<RecordContributionOutcomeResult> {
        const db = this.prisma as any;

        const existing = await db.goalContributionRun.findUnique({
            where: {
                goalId_duePeriod: {
                    goalId: input.goalId,
                    duePeriod: input.duePeriod,
                },
            },
        });

        if (existing) {
            const recurrence = await this.getGoalRecurrence(input.goalId);
            return { recorded: false, duplicate: true, recurrence };
        }

        let run: any;
        try {
            run = await db.goalContributionRun.create({
                data: {
                    recurrenceId: input.recurrenceId,
                    goalId: input.goalId,
                    duePeriod: input.duePeriod,
                    status: input.status,
                    amountUsdc: input.amountUsdc,
                    txHash: input.txHash ?? null,
                    error: input.error ?? null,
                },
            });
        } catch (err: any) {
            // Unique constraint violation => another worker already recorded this period.
            if (err?.code === "P2002") {
                const recurrence = await this.getGoalRecurrence(input.goalId);
                return { recorded: false, duplicate: true, recurrence };
            }
            throw err;
        }

        const recurrenceRow = await db.goalRecurrence.findUnique({
            where: { id: input.recurrenceId },
        });

        if (!recurrenceRow) {
            return { recorded: true, duplicate: false, recurrence: null };
        }

        const update: Record<string, unknown> = {};

        if (input.status === "SUCCESS") {
            update.lastRunAt = new Date();
            update.failureCount = 0;
            update.disabledReason = null;
            if (input.advanceSchedule !== false) {
                update.nextRunAt = computeNextRunAt(
                    recurrenceRow.nextRunAt,
                    recurrenceRow.interval as RecurrenceInterval
                );
            }
        } else {
            const nextFailureCount = (recurrenceRow.failureCount ?? 0) + 1;
            update.failureCount = nextFailureCount;
            if (input.disableRecurrence) {
                update.active = false;
                update.disabledReason = input.disabledReason ?? input.error ?? "disabled";
            } else if (nextFailureCount >= MAX_RECURRENCE_FAILURES) {
                update.active = false;
                update.disabledReason =
                    input.disabledReason ?? input.error ?? "max failures reached";
            }
            // On failure the schedule is never advanced.
        }

        const updated = await db.goalRecurrence.update({
            where: { id: input.recurrenceId },
            data: update,
        });

        return {
            recorded: true,
            duplicate: false,
            recurrence: this.toGoalRecurrence(updated),
            ...(run ? {} : {}),
        };
    }

    private toGoalRecurrence(row: any): GoalRecurrence {
        return {
            id: row.id,
            goalId: row.goalId,
            interval: row.interval as RecurrenceInterval,
            amountUsdc: row.amountUsdc,
            nextRunAt: row.nextRunAt,
            active: row.active,
            lastRunAt: row.lastRunAt ?? null,
            failureCount: row.failureCount ?? 0,
            disabledReason: row.disabledReason ?? null,
        };
    }

    /**
     * Retrieve cursor-paginated contribution history for a goal.
     * Ownership is validated by the caller (route handler).
     *
     * @param goalId  - The goal's unique blockchain identifier.
     * @param cursor  - Last seen contribution id for keyset pagination; omit for first page.
     * @param limit   - Page size (default 20, max 100).
     */
    async getGoalContributions(
        goalId: string,
        cursor?: number,
        limit = 20,
    ): Promise<GoalContributionsPage> {
        const pageSize = Math.min(Math.max(1, limit), 100);

        const rows = await (this.prisma as any).goalContribution.findMany({
            where: {
                goalId,
                ...(cursor ? { id: { lt: cursor } } : {}),
            },
            orderBy: { id: "desc" },
            take: pageSize + 1,
        });

        const hasMore = rows.length > pageSize;
        const page = hasMore ? rows.slice(0, pageSize) : rows;

        return {
            goalId,
            data: page.map((r: any) => ({
                id: r.id,
                amountUsdc: r.amountUsdc,
                txHash: r.txHash,
                createdAt: r.createdAt.toISOString(),
            })),
            nextCursor: hasMore ? page[page.length - 1].id : null,
        };
    }
}
