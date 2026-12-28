import { Router, Response, NextFunction } from "express";
import { SavingsService } from "../services/savings.service";
import { authMiddleware } from "../middleware/auth.middleware";
import { AuthRequest } from "../services/auth.service";
import { appLogger } from "../middleware/logger";
import { prisma } from "../lib/db";
import { AppError, ErrorCode } from "../errors/errorCodes";
import { validateRequest } from "../middleware/validateRequest";
import {
    createRecurrenceSchema,
    updateRecurrenceSchema,
    recurrenceGoalIdSchema,
} from "../schemas/savingsRecurrence.schema";

export function createGoalsRouter(): Router {
    const router = Router();
    const savingsService = new SavingsService();

    /**
     * GET /goals
     * Fetch goal analytics for authenticated user
     * Returns comprehensive goal mapping with percentage bounds and progression metrics
     */
    router.get(
        "/",
        authMiddleware,
        async (req: AuthRequest, res: Response, next: NextFunction) => {
            try {
                if (!req.user?.walletAddress) {
                    return res.status(401).json({ error: "Unauthorized" });
                }

                const analytics = await savingsService.getGoalsAnalytics(
                    req.user.walletAddress
                );

                appLogger.info(
                    { walletAddress: req.user.walletAddress, totalGoals: analytics.totalGoals },
                    "Goals analytics retrieved"
                );

                res.status(200).json(analytics);
            } catch (error) {
                appLogger.error({ error }, "Failed to fetch goals analytics");
                next(error);
            }
        }
    );

    /**
     * GET /goals/:id/contributions
     *
     * Returns cursor-paginated contribution history for a savings goal.
     * Only accessible by the goal owner.
     *
     * Query params:
     *   cursor – last seen contribution id (keyset pagination)
     *   limit  – page size (1–100, default 20)
     */
    router.get(
        "/:id/contributions",
        authMiddleware,
        async (req: AuthRequest, res: Response, next: NextFunction) => {
            try {
                if (!req.user?.walletAddress) {
                    return next(new AppError(ErrorCode.AUTH_ERROR, "Unauthorized", 401));
                }

                const goalId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

                // Verify ownership: the goal must belong to the authenticated user
                const goal = await (prisma as any).goal.findUnique({
                    where: { goalId },
                    include: { user: true },
                });

                if (!goal) {
                    return next(new AppError(ErrorCode.NOT_FOUND, "Goal not found", 404));
                }

                if (goal.user.walletAddress.toLowerCase() !== req.user.walletAddress.toLowerCase()) {
                    return next(new AppError(ErrorCode.AUTH_ERROR, "Forbidden", 403));
                }

                const { cursor, limit } = req.query as Record<string, string | undefined>;
                const parsedCursor = cursor ? parseInt(cursor, 10) : undefined;
                const parsedLimit = limit ? parseInt(limit, 10) : 20;

                if (cursor && (isNaN(parsedCursor!) || parsedCursor! <= 0)) {
                    return next(new AppError(ErrorCode.VALIDATION_ERROR, "cursor must be a positive integer", 400));
                }
                if (isNaN(parsedLimit) || parsedLimit < 1) {
                    return next(new AppError(ErrorCode.VALIDATION_ERROR, "limit must be a positive integer (max 100)", 400));
                }

                const page = await savingsService.getGoalContributions(goalId, parsedCursor, parsedLimit);

                appLogger.info(
                    { goalId, walletAddress: req.user.walletAddress, count: page.data.length },
                    "Goal contributions retrieved"
                );

                res.status(200).json(page);
            } catch (error) {
                appLogger.error({ error }, "Failed to fetch goal contributions");
                next(error);
            }
        }
    );

    /**
     * POST /goals/:id/recurrence
     *
     * Creates (or replaces) the recurring auto-contribution schedule for a goal.
     * Only accessible by the goal owner.
     */
    router.post(
        "/:id/recurrence",
        authMiddleware,
        validateRequest({ params: recurrenceGoalIdSchema, body: createRecurrenceSchema }),
        async (req: AuthRequest, res: Response, next: NextFunction) => {
            try {
                if (!req.user?.walletAddress) {
                    return next(new AppError(ErrorCode.AUTH_ERROR, "Unauthorized", 401));
                }

                const goalId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

                const recurrence = await savingsService.upsertGoalRecurrence(
                    goalId,
                    req.user.walletAddress,
                    req.body
                );

                appLogger.info(
                    { goalId, walletAddress: req.user.walletAddress, recurrenceId: recurrence.id },
                    "Goal recurrence created"
                );

                res.status(201).json(recurrence);
            } catch (error) {
                appLogger.error({ error }, "Failed to create goal recurrence");
                next(error);
            }
        }
    );

    /**
     * PATCH /goals/:id/recurrence
     *
     * Updates the recurring auto-contribution schedule for a goal
     * (interval, amount, next-run-at, active flag).
     */
    router.patch(
        "/:id/recurrence",
        authMiddleware,
        validateRequest({ params: recurrenceGoalIdSchema, body: updateRecurrenceSchema }),
        async (req: AuthRequest, res: Response, next: NextFunction) => {
            try {
                if (!req.user?.walletAddress) {
                    return next(new AppError(ErrorCode.AUTH_ERROR, "Unauthorized", 401));
                }

                const goalId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

                const recurrence = await savingsService.updateGoalRecurrence(
                    goalId,
                    req.user.walletAddress,
                    req.body
                );

                appLogger.info(
                    { goalId, walletAddress: req.user.walletAddress, recurrenceId: recurrence.id },
                    "Goal recurrence updated"
                );

                res.status(200).json(recurrence);
            } catch (error) {
                appLogger.error({ error }, "Failed to update goal recurrence");
                next(error);
            }
        }
    );

    /**
     * DELETE /goals/:id/recurrence
     *
     * Disables the recurring auto-contribution schedule for a goal.
     * The recurrence record is retained (active=false) for auditability.
     */
    router.delete(
        "/:id/recurrence",
        authMiddleware,
        validateRequest({ params: recurrenceGoalIdSchema }),
        async (req: AuthRequest, res: Response, next: NextFunction) => {
            try {
                if (!req.user?.walletAddress) {
                    return next(new AppError(ErrorCode.AUTH_ERROR, "Unauthorized", 401));
                }

                const goalId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

                const recurrence = await savingsService.disableGoalRecurrence(
                    goalId,
                    req.user.walletAddress
                );

                appLogger.info(
                    { goalId, walletAddress: req.user.walletAddress, recurrenceId: recurrence.id },
                    "Goal recurrence disabled"
                );

                res.status(200).json(recurrence);
            } catch (error) {
                appLogger.error({ error }, "Failed to disable goal recurrence");
                next(error);
            }
        }
    );

    return router;
}
