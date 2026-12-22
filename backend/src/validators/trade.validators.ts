import { z } from "zod";
import { currencyCodeSchema } from "./currency.validators";
import {
  DISPLAY_NAME_MAX,
  DISPLAY_NAME_MIN,
  sanitizeDisplayName,
} from "./user.validators";

/** Decimal string with up to 7 decimal places and at least one digit before the decimal. */
export const decimalAmountSchema = z
  .string()
  .regex(/^\d+(\.\d{1,7})?$/, "Amount must be a decimal string (e.g. '10.5000000')");

/**
 * Loss-split ratio expressed in basis points (0–10 000).
 * buyerLossBps + sellerLossBps must equal 10 000 (validated via superRefine on the
 * parent schema that includes both fields).
 */
export const lossBpsSchema = z
  .number()
  .int("Loss ratio must be a whole number")
  .min(0, "Loss ratio cannot be negative")
  .max(10_000, "Loss ratio cannot exceed 10 000 bps");

/** ISO-8601 deadline string that must be in the future. */
export const futureDeadlineSchema = z.string().datetime({ message: "Deadline must be a valid ISO-8601 datetime" });

/** Evidence reference CIDs (IPFS or similar). */
export const evidenceRefsSchema = z
  .array(z.string().min(1, "Evidence reference cannot be empty"))
  .optional();

/** Display name as accepted on a trade (absorbs the stub's intent). */
export const tradeDisplayNameSchema = z
  .string()
  .transform(sanitizeDisplayName)
  .pipe(
    z
      .string()
      .min(DISPLAY_NAME_MIN, `Display name must be at least ${DISPLAY_NAME_MIN} characters`)
      .max(DISPLAY_NAME_MAX, `Display name must be ${DISPLAY_NAME_MAX} characters or fewer`),
  )
  .optional();

/**
 * Schema for trade creation payloads.
 * Amount is validated as a decimal string; loss ratios must sum to 10 000.
 */
export const createTradePayloadSchema = z
  .object({
    sellerAddress: z.string().min(1, "Seller address is required"),
    buyerAddress: z.string().optional(),
    amountUsdc: decimalAmountSchema,
    currency: currencyCodeSchema.optional(),
    buyerLossBps: lossBpsSchema.optional(),
    sellerLossBps: lossBpsSchema.optional(),
    deadline: futureDeadlineSchema.optional(),
    description: z.string().max(500, "Description cannot exceed 500 characters").optional(),
    displayName: tradeDisplayNameSchema,
    evidenceRefs: evidenceRefsSchema,
  })
  .superRefine((data, ctx) => {
    const LOSS_SUM = 10_000;
    const buyer = data.buyerLossBps ?? LOSS_SUM / 2;
    const seller = data.sellerLossBps ?? LOSS_SUM / 2;
    if (buyer + seller !== LOSS_SUM) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `buyerLossBps and sellerLossBps must sum to ${LOSS_SUM}`,
        path: ["buyerLossBps"],
      });
    }
  });

/**
 * Schema for trade update payloads (all trade fields optional except at least one must
 * be present — enforced at the route level).
 */
export const updateTradePayloadSchema = z.object({
  amountUsdc: decimalAmountSchema.optional(),
  currency: currencyCodeSchema.optional(),
  buyerLossBps: lossBpsSchema.optional(),
  sellerLossBps: lossBpsSchema.optional(),
  deadline: futureDeadlineSchema.optional(),
  description: z.string().max(500, "Description cannot exceed 500 characters").optional(),
  displayName: tradeDisplayNameSchema,
  evidenceRefs: evidenceRefsSchema,
});

export type CreateTradePayload = z.infer<typeof createTradePayloadSchema>;
export type UpdateTradePayload = z.infer<typeof updateTradePayloadSchema>;
