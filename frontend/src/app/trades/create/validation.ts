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

export const step2Schema = z.object({
  buyerRatio: z.number().min(0).max(100),
  sellerRatio: z.number().min(0).max(100),
  deliveryDays: z.string().refine(
    (val) => {
      const n = parseInt(val);
      return !isNaN(n) && n >= 1 && n <= 90;
    },
    { message: "Delivery window must be between 1 and 90 days" }
  ),
});

export const step3Schema = z.object({
  commodity: z.string().min(1),
  quantity: z.string().min(1),
  unit: z.string().min(1),
  pricePerUnit: z.string().min(1),
  currency: z.string().min(1),
  sellerAddress: z.string().min(1),
  buyerAddress: z.string().min(1),
  buyerRatio: z.number(),
  sellerRatio: z.number(),
  deliveryDays: z.string().min(1),
});

export type Step1Data = z.infer<typeof step1Schema>;
export type Step2Data = z.infer<typeof step2Schema>;
export type Step3Data = z.infer<typeof step3Schema>;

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

export function validateStep2(data: { buyerRatio: number; sellerRatio: number; deliveryDays: string }): Record<string, string> {
  const errors: Record<string, string> = {};
  if (data.buyerRatio + data.sellerRatio !== 100) {
    errors.sum = "Loss ratios must sum to 100%";
  }
  const result = step2Schema.safeParse(data);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const path = issue.path.join(".");
      if (!errors[path]) errors[path] = issue.message;
    }
  }
  return errors;
}
