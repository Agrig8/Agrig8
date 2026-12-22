import { z } from "zod";
import { evidenceRefsSchema, tradeDisplayNameSchema } from "./trade.validators";

/**
 * Dispute categories sourced from disputeCategory.service.ts.
 * Runtime values are accepted as either a known string or an integer DB id,
 * matching how the dispute controller already handles both.
 */
export const disputeCategoryStringSchema = z
  .string()
  .trim()
  .min(1, "Category string is required")
  .max(100, "Category must be 100 characters or fewer");

export const disputeCategoryIdSchema = z
  .number()
  .int("categoryId must be an integer")
  .positive("categoryId must be a positive integer");

/**
 * Schema for dispute initiation payloads.
 * Requires either a category string or a categoryId (or both).
 */
export const initiateDisputePayloadSchema = z
  .object({
    reason: z
      .string()
      .min(10, "Reason must be at least 10 characters")
      .max(2_000, "Reason cannot exceed 2 000 characters"),
    category: disputeCategoryStringSchema.optional(),
    categoryId: disputeCategoryIdSchema.optional(),
    evidenceRefs: evidenceRefsSchema,
    displayName: tradeDisplayNameSchema,
  })
  .superRefine((data, ctx) => {
    if (!data.category && data.categoryId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide at least one of: category (string) or categoryId (integer)",
        path: ["category"],
      });
    }
  });

export type InitiateDisputePayload = z.infer<typeof initiateDisputePayloadSchema>;
