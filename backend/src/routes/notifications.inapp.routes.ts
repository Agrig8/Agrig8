import { PrismaClient } from "@prisma/client";
import { Response, Router } from "express";
import { z } from "zod";
import { prisma as defaultPrisma } from "../lib/db";
import { authMiddleware } from "../middleware/auth.middleware";
import { validateRequest } from "../middleware/validateRequest";
import { AuthRequest } from "../services/auth.service";

export type ContributionNotificationOutcome = "success" | "failure";

export interface ContributionNotificationInput {
  userAddress: string;
  outcome: ContributionNotificationOutcome;
  goalId: string | number;
  goalName?: string | null;
  amount?: string | number | null;
  reason?: string | null;
  periodKey?: string | null;
}

const CONTRIBUTION_NOTIFICATION_TYPE = "SAVINGS_CONTRIBUTION";

/**
 * Maps a contribution outcome to the preference key used by
 * notifications.preferences.routes.ts. Unknown/missing preferences default to
 * enabled so users are not silently dropped from outcome notifications.
 */
function preferenceKeyForOutcome(outcome: ContributionNotificationOutcome): string {
  return outcome === "success"
    ? "savingsContributionSuccess"
    : "savingsContributionFailure";
}

type PreferenceReader = {
  findUnique?: (args: { where: Record<string, unknown> }) => Promise<Record<string, unknown> | null>;
  findFirst?: (args: { where: Record<string, unknown> }) => Promise<Record<string, unknown> | null>;
};

async function isOutcomeEnabled(
  prisma: PrismaClient,
  userAddress: string,
  outcome: ContributionNotificationOutcome,
): Promise<boolean> {
  const delegate = (prisma as unknown as Record<string, unknown>).notificationPreference as
    | PreferenceReader
    | undefined;

  if (!delegate) return true;

  try {
    const record =
      (await delegate.findUnique?.({ where: { userAddress } })) ??
      (await delegate.findFirst?.({ where: { userAddress } })) ??
      null;

    if (!record) return true;

    const key = preferenceKeyForOutcome(outcome);
    const value = record[key];
    if (typeof value === "boolean") return value;

    // Support nested preference shapes, e.g. { savings: { contributionSuccess: false } }
    const nested = record.savings as Record<string, unknown> | undefined;
    if (nested && typeof nested === "object") {
      const nestedKey = outcome === "success" ? "contributionSuccess" : "contributionFailure";
      const nestedValue = nested[nestedKey];
      if (typeof nestedValue === "boolean") return nestedValue;
    }

    return true;
  } catch {
    // Preference lookup failures must never block critical outcome notifications.
    return true;
  }
}

/**
 * Emits an in-app notification for a recurring savings contribution outcome,
 * honoring the user's notification preferences. Safe to call from workers and
 * services; never throws.
 */
export async function emitContributionNotification(
  prisma: PrismaClient,
  input: ContributionNotificationInput,
): Promise<boolean> {
  try {
    const enabled = await isOutcomeEnabled(prisma, input.userAddress, input.outcome);
    if (!enabled) return false;

    const goalLabel = input.goalName?.trim() || `Goal #${input.goalId}`;
    const amountLabel =
      input.amount !== null && input.amount !== undefined ? String(input.amount) : null;

    const title =
      input.outcome === "success"
        ? "Recurring contribution completed"
        : "Recurring contribution failed";

    const message =
      input.outcome === "success"
        ? `Your recurring contribution${amountLabel ? ` of ${amountLabel}` : ""} to ${goalLabel} was completed.`
        : `Your recurring contribution to ${goalLabel} failed${input.reason ? `: ${input.reason}` : "."}`;

    await prisma.inAppNotification.create({
      data: {
        userAddress: input.userAddress,
        title,
        message,
        type: CONTRIBUTION_NOTIFICATION_TYPE,
        isRead: false,
        metadata: {
          outcome: input.outcome,
          goalId: input.goalId,
          goalName: input.goalName ?? null,
          amount: input.amount ?? null,
          reason: input.reason ?? null,
          periodKey: input.periodKey ?? null,
        },
      },
    });

    return true;
  } catch {
    return false;
  }
}

const listNotificationsQuerySchema = z.object({
  unreadOnly: z.coerce.boolean().default(false),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

const notificationIdParamsSchema = z.object({
  id: z.string().regex(/^\d+$/, "Notification ID must be a numeric string"),
});

function caller(req: AuthRequest, res: Response): string | null {
  const walletAddress = req.user?.walletAddress?.trim();
  if (!walletAddress) {
    res.status(401).json({ error: "Unauthorized" });
    return null;
  }
  return walletAddress;
}

export function createNotificationsRouter(prisma: PrismaClient = defaultPrisma) {
  const router = Router();

  router.get(
    "/notifications",
    authMiddleware,
    validateRequest({ query: listNotificationsQuerySchema }),
    async (req: AuthRequest, res: Response, next) => {
      try {
        const walletAddress = caller(req, res);
        if (!walletAddress) return;

        const { unreadOnly, page, limit } = req.query as unknown as {
          unreadOnly: boolean;
          page: number;
          limit: number;
        };
        const skip = (page - 1) * limit;

        const where = { userAddress: walletAddress };
        if (unreadOnly) {
          (where as Record<string, unknown>).isRead = false;
        }

        const [notifications, total, unreadCount] = await Promise.all([
          prisma.inAppNotification.findMany({
            where,
            orderBy: { createdAt: "desc" },
            skip,
            take: limit,
            select: {
              id: true,
              title: true,
              message: true,
              type: true,
              isRead: true,
              metadata: true,
              createdAt: true,
            },
          }),
          prisma.inAppNotification.count({ where }),
          prisma.inAppNotification.count({
            where: { userAddress: walletAddress, isRead: false },
          }),
        ]);

        res.status(200).json({
          notifications,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
          unreadCount,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/notifications/:id/read",
    authMiddleware,
    validateRequest({ params: notificationIdParamsSchema }),
    async (req: AuthRequest, res: Response, next) => {
      try {
        const walletAddress = caller(req, res);
        if (!walletAddress) return;

        const notificationId = Number(req.params.id);

        const notification = await prisma.inAppNotification.findUnique({
          where: { id: notificationId },
          select: { userAddress: true, isRead: true },
        });

        if (!notification) {
          res.status(404).json({ error: "Notification not found" });
          return;
        }

        if (notification.userAddress !== walletAddress) {
          res.status(403).json({ error: "Forbidden: you do not own this notification" });
          return;
        }

        if (notification.isRead) {
          res.status(200).json({ message: "Notification already marked as read" });
          return;
        }

        await prisma.inAppNotification.update({
          where: { id: notificationId },
          data: { isRead: true },
        });

        res.status(200).json({ message: "Notification marked as read" });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/notifications/unread-count",
    authMiddleware,
    async (req: AuthRequest, res: Response, next) => {
      try {
        const walletAddress = caller(req, res);
        if (!walletAddress) return;

        const count = await prisma.inAppNotification.count({
          where: { userAddress: walletAddress, isRead: false },
        });

        res.status(200).json({ count });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/notifications/read-all",
    authMiddleware,
    async (req: AuthRequest, res: Response, next) => {
      try {
        const walletAddress = caller(req, res);
        if (!walletAddress) return;

        const result = await prisma.inAppNotification.updateMany({
          where: { userAddress: walletAddress, isRead: false },
          data: { isRead: true },
        });

        res.status(200).json({
          message: "All notifications marked as read",
          count: result.count,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  // Expose a helper bound to this router's prisma client so workers/services
  // can emit contribution outcome notifications without re-instantiating.
  router.locals = {
    ...(router.locals ?? {}),
    emitContributionNotification: (input: ContributionNotificationInput) =>
      emitContributionNotification(prisma, input),
  };

  return router;
}
