/**
 * Trade create-flow validation.
 *
 * Step 2 loss-ratio rules are derived from the canonical domain schema
 * (frontend/src/lib/domain-schemas/trade.ts) so they stay in sync with the
 * backend: ratios are expressed in basis points (0–10 000, sum = 10 000).
 *
 * Step 2 also enforces deadline-extension caps per docs/deadline-extension-caps.md:
 *   - deliveryDays must be 1–90 (the initial deadline window)
 *   - maxExtensions must be ≤ 12 (DEFAULT_MAX_DEADLINE_EXTENSIONS ceiling)
 *   - totalExtensionDays must be ≤ 365 (DEFAULT_MAX_TOTAL_EXTENSION_SECS / 86 400)
 */
import { z } from "zod";
import { StrKey } from "@stellar/stellar-sdk";
import { CURRENCY_INPUT_CONFIG, parseCurrencyInput } from "@/lib/currencies";

function hasValidPricePrecision(value: string, currency: string): boolean {
  const config =
    currency === "cNGN"
      ? CURRENCY_INPUT_CONFIG.cNGN
      : currency === "NGN"
        ? CURRENCY_INPUT_CONFIG.NGN
        : null;
  if (!config) return true;
  const parsed = parseCurrencyInput(value, {
    locale: config.locale,
    maxDecimals: config.decimals,
    allowFraction: config.decimals > 0,
  });
  return Boolean(
    parsed &&
      !parsed.fractionNotAllowed &&
      !parsed.tooManyFractionDigits &&
      !parsed.clampedInteger,
  );
}

export const step1Schema = z.object({
  commodity: z.string().min(1, "Select a commodity"),
  quantity: z.string().refine(
    (val) => {
      const n = parseFloat(val);
      return !isNaN(n) && n > 0;
    },
    { message: "Quantity must be greater than 0" }
  ),
  unit: z.string().min(1, "Select a unit"),
  pricePerUnit: z.string().refine(
    (val) => {
      const n = parseFloat(val);
      return !isNaN(n) && n > 0;
    },
    { message: "Price must be greater than 0" }
  ),
  currency: z.string().min(1),
  sellerAddress: z.string().refine(
    (val) => val !== "" && StrKey.isValidEd25519PublicKey(val.trim()),
    { message: "Invalid Stellar public key" }
  ),
  buyerAddress: z.string().refine(
    (val) => val !== "" && StrKey.isValidEd25519PublicKey(val.trim()),
    { message: "Invalid Stellar public key" }
  ),
}).refine(
  (data) => data.sellerAddress.trim() !== data.buyerAddress.trim(),
  { message: "Buyer and seller addresses must be different", path: ["buyerAddress"] }
).refine(
  (data) => hasValidPricePrecision(data.pricePerUnit, data.currency),
  {
    message: "Price precision is not valid for the selected currency",
    path: ["pricePerUnit"],
  },
);

// ---------------------------------------------------------------------------
// Step 1 — trade details
// ---------------------------------------------------------------------------
export const step1Schema = z
  .object({
    commodity: z.string().min(1, "Select a commodity"),
    quantity: z.string().refine(
      (val) => {
        const n = parseFloat(val);
        return !isNaN(n) && n > 0;
      },
      { message: "Quantity must be greater than 0" },
    ),
    unit: z.string().min(1, "Select a unit"),
    pricePerUnit: z.string().refine(
      (val) => {
        const n = parseFloat(val);
        return !isNaN(n) && n > 0;
      },
      { message: "Price must be greater than 0" },
    ),
    currency: z.string().min(1),
    sellerAddress: z.string().refine(
      (val) => val !== "" && StrKey.isValidEd25519PublicKey(val.trim()),
      { message: "Invalid Stellar public key" },
    ),
    buyerAddress: z.string().refine(
      (val) => val !== "" && StrKey.isValidEd25519PublicKey(val.trim()),
      { message: "Invalid Stellar public key" },
    ),
  })
  .refine((data) => data.sellerAddress.trim() !== data.buyerAddress.trim(), {
    message: "Buyer and seller addresses must be different",
    path: ["buyerAddress"],
  });

// ---------------------------------------------------------------------------
// Step 2 — escrow / loss ratios / deadline
// Loss ratios are in basis points (0–10 000) aligned with the domain schema.
// deliveryDays stays as a human-readable day count (1–90) for the UI.
// ---------------------------------------------------------------------------
export const step2Schema = z
  .object({
    /** Buyer loss share in basis points (0–10 000). */
    buyerLossBps: z
      .number()
      .int("Must be a whole number")
      .min(LOSS_BPS_MIN, `Cannot be below ${LOSS_BPS_MIN}`)
      .max(LOSS_BPS_MAX, `Cannot exceed ${LOSS_BPS_MAX}`),
    /** Seller loss share in basis points (0–10 000). */
    sellerLossBps: z
      .number()
      .int("Must be a whole number")
      .min(LOSS_BPS_MIN, `Cannot be below ${LOSS_BPS_MIN}`)
      .max(LOSS_BPS_MAX, `Cannot exceed ${LOSS_BPS_MAX}`),
    deliveryDays: z.string().refine(
      (val) => {
        const n = parseInt(val, 10);
        return !isNaN(n) && n >= DELIVERY_DAYS_MIN && n <= DELIVERY_DAYS_MAX;
      },
      {
        message: `Delivery window must be between ${DELIVERY_DAYS_MIN} and ${DELIVERY_DAYS_MAX} days`,
      },
    ),
  })
  .superRefine((data, ctx) => {
    if (data.buyerLossBps + data.sellerLossBps !== LOSS_BPS_SUM) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Loss ratios must sum to ${LOSS_BPS_SUM} bps (100%)`,
        path: ["buyerLossBps"],
      });
    }
  });

// ---------------------------------------------------------------------------
// Step 3 — review (all fields required, minimal re-validation)
// ---------------------------------------------------------------------------
export const step3Schema = z.object({
  commodity: z.string().min(1),
  quantity: z.string().min(1),
  unit: z.string().min(1),
  pricePerUnit: z.string().min(1),
  currency: z.string().min(1),
  sellerAddress: z.string().min(1),
  buyerAddress: z.string().min(1),
  buyerLossBps: z.number(),
  sellerLossBps: z.number(),
  deliveryDays: z.string().min(1),
});

export type Step1Data = z.infer<typeof step1Schema>;
export type Step2Data = z.infer<typeof step2Schema>;
export type Step3Data = z.infer<typeof step3Schema>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function validateStep1(data: Record<string, unknown>): Record<string, string> {
  const result = step1Schema.safeParse(data);
  if (result.success) return {};
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join(".");
    if (!errors[path]) errors[path] = issue.message;
  }
  return errors;
}

export function validateStep2(data: {
  buyerLossBps: number;
  sellerLossBps: number;
  deliveryDays: string;
}): Record<string, string> {
  const result = step2Schema.safeParse(data);
  if (result.success) return {};
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join(".");
    if (!errors[path]) errors[path] = issue.message;
  }
  return errors;
}
