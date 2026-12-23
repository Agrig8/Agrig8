/**
 * Multi-currency support groundwork.
 *
 * Defines supported currencies with their symbols, locales, decimal places,
 * and exchange rates. This is the single source of truth for currency
 * configuration across the frontend.
 */

export type CurrencyCode = "NGN" | "USD";

/** Currency codes accepted by the hardened currency input. */
export type InputCurrencyCode = "NGN" | "cNGN";

export interface CurrencyInputConfig {
  /** Number of fractional digits allowed for user entry. */
  decimals: number;
  /** Locale used for grouping and decimal separators. */
  locale: string;
  /** Display symbol shown next to the field. */
  symbol: string;
}

/**
 * Input rules for currencies that differ in minor-unit precision:
 * NGN is entered in whole base units, cNGN supports two fractional digits.
 */
export const CURRENCY_INPUT_CONFIG: Record<InputCurrencyCode, CurrencyInputConfig> = {
  NGN: { decimals: 0, locale: "en-NG", symbol: "₦" },
  cNGN: { decimals: 2, locale: "en-NG", symbol: "cNGN" },
};

/** Maximum integer digits accepted by a currency amount field. */
export const MAX_CURRENCY_INPUT_INTEGER_DIGITS = 15;

/** Maximum number of digits accepted for any supported currency. */
export const MAX_CURRENCY_INPUT_LENGTH =
  MAX_CURRENCY_INPUT_INTEGER_DIGITS + 1 + CURRENCY_INPUT_CONFIG.cNGN.decimals;

/** Number of minor-unit decimal places for each input currency. */
export const CURRENCY_MINOR_UNITS: Record<InputCurrencyCode, number> = {
  NGN: CURRENCY_INPUT_CONFIG.NGN.decimals,
  cNGN: CURRENCY_INPUT_CONFIG.cNGN.decimals,
};

/** Return the grouping and decimal separators for a locale. */
export function getLocaleNumberSeparators(locale = "en-NG"): {
  group: string;
  decimal: string;
} {
  const parts = new Intl.NumberFormat(locale).formatToParts(1234567.89);
  return {
    group: parts.find((part) => part.type === "group")?.value ?? ",",
    decimal: parts.find((part) => part.type === "decimal")?.value ?? ".",
  };
}

/** Strip locale grouping separators from a pasted/typed amount string. */
export function stripGroupingSeparators(value: string, locale = "en-NG"): string {
  const { group } = getLocaleNumberSeparators(locale);
  return value.split(group).join("");
}

/** Group the integer portion of an amount using locale conventions. */
export function groupIntegerDigits(integerPart: string, locale = "en-NG"): string {
  if (!/^\d+$/.test(integerPart)) return integerPart;
  const { group } = getLocaleNumberSeparators(locale);
  return integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, group);
}

/** Format a normalized numeric string with locale-aware grouping. */
export function formatGroupedNumber(rawValue: string, locale = "en-NG"): string {
  if (!rawValue) return "";
  const { decimal } = getLocaleNumberSeparators(locale);
  const [integerPart, fractionPart] = rawValue.split(".");
  const grouped = groupIntegerDigits(integerPart ?? "", locale);
  return fractionPart !== undefined ? `${grouped}${decimal}${fractionPart}` : grouped;
}

/**
 * Format a numeric amount for display in a supported input currency.
 * cNGN always shows two fraction digits; NGN shows whole base units.
 */
export function formatCurrencyAmount(
  amount: number | string | bigint,
  currency: InputCurrencyCode,
  options: {
    locale?: string;
    minimumFractionDigits?: number;
    maximumFractionDigits?: number;
  } = {},
): string {
  const config = CURRENCY_INPUT_CONFIG[currency];
  const locale = options.locale ?? config.locale;
  const numeric =
    typeof amount === "number"
      ? amount
      : typeof amount === "bigint"
        ? Number(amount)
        : Number(String(amount).replace(/[,\s]/g, ""));
  if (!Number.isFinite(numeric)) {
    throw new RangeError(`Expected a finite number, received: ${String(amount)}`);
  }
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: options.minimumFractionDigits ?? config.decimals,
    maximumFractionDigits: options.maximumFractionDigits ?? config.decimals,
  }).format(numeric);
}

export interface ParsedCurrencyInput {
  /** Normalized numeric string using a period decimal (e.g. "1234.50"). */
  rawValue: string;
  /** Locale-formatted string for the controlled input (e.g. "1,234.50"). */
  displayValue: string;
  integerPart: string;
  fractionPart: string;
  hadDecimalSeparator: boolean;
  clampedInteger: boolean;
  clampedFraction: boolean;
  /** Fractional entry was supplied when the currency only allows whole units. */
  fractionNotAllowed: boolean;
  /** Fraction has more digits than allowed and clamping was disabled. */
  tooManyFractionDigits: boolean;
}

/**
 * Parse a raw currency field value: strip grouping separators from pasted
 * values, normalise comma/period decimals, remove leading zeros and clamp
 * integer/fraction precision based on the supplied limits.
 */
export function parseCurrencyInput(
  input: string,
  options: {
    locale?: string;
    maxDecimals: number;
    maxIntegerDigits?: number;
    clampDecimals?: boolean;
    allowFraction?: boolean;
  },
): ParsedCurrencyInput | null {
  const locale = options.locale ?? "en-NG";
  const { decimal: localeDecimal } = getLocaleNumberSeparators(locale);
  const maxIntegerDigits =
    options.maxIntegerDigits ?? MAX_CURRENCY_INPUT_INTEGER_DIGITS;
  const allowFraction = options.allowFraction ?? true;
  const cleaned = input.trim().replace(/[\s₦$]/g, "");
  if (!cleaned || !/^[0-9.,]+$/.test(cleaned) || !/\d/.test(cleaned)) {
    return null;
  }

  const dots = (cleaned.match(/\./g) ?? []).length;
  const commas = (cleaned.match(/,/g) ?? []).length;
  let integerRaw = cleaned;
  let fractionRaw = "";
  let hadDecimalSeparator = false;

  if (dots > 0 && commas > 0) {
    const decimalSeparator =
      cleaned.lastIndexOf(".") > cleaned.lastIndexOf(",") ? "." : ",";
    const splitIndex = cleaned.lastIndexOf(decimalSeparator);
    integerRaw = cleaned.slice(0, splitIndex).replace(/[.,]/g, "");
    fractionRaw = cleaned.slice(splitIndex + 1).replace(/[.,]/g, "");
    hadDecimalSeparator = true;
  } else if (dots > 0 || commas > 0) {
    const separator = dots > 0 ? "." : ",";
    const count = dots > 0 ? dots : commas;
    if (count > 1) {
      if (separator === localeDecimal) {
        const splitIndex = cleaned.lastIndexOf(separator);
        integerRaw = cleaned.slice(0, splitIndex).replace(/[.,]/g, "");
        fractionRaw = cleaned.slice(splitIndex + 1).replace(/[.,]/g, "");
        hadDecimalSeparator = true;
      } else {
        integerRaw = cleaned.replace(/[.,]/g, "");
      }
    } else {
      const splitIndex = cleaned.indexOf(separator);
      const before = cleaned.slice(0, splitIndex);
      const after = cleaned.slice(splitIndex + 1);
      if (separator === localeDecimal) {
        integerRaw = before || "0";
        fractionRaw = after;
        hadDecimalSeparator = true;
      } else if (
        after.length === 3 ||
        after.length > 3 ||
        (separator === "," && /^0+\d*$/.test(after))
      ) {
        // Ambiguous single separator in a grouping position, or leftover after
        // editing a grouped value, is treated as grouping (e.g. "1,234").
        integerRaw = cleaned.replace(/[.,]/g, "");
      } else {
        // Preserve comma-decimal entry (e.g. "100,50") for locales/inputs that
        // use a comma as the decimal separator.
        integerRaw = before || "0";
        fractionRaw = after;
        hadDecimalSeparator = true;
      }
    }
  }

  let integerPart = integerRaw.replace(/^0+(?=\d)/, "");
  if (!integerPart) integerPart = "0";
  let clampedInteger = false;
  if (integerPart.length > maxIntegerDigits) {
    integerPart = integerPart.slice(0, maxIntegerDigits);
    clampedInteger = true;
  }

  let fractionPart = fractionRaw;
  let clampedFraction = false;
  let fractionNotAllowed = false;
  let tooManyFractionDigits = false;
  if (hadDecimalSeparator) {
    if (!allowFraction) {
      fractionNotAllowed = true;
    } else if (fractionPart.length > options.maxDecimals) {
      if (options.clampDecimals) {
        fractionPart = fractionPart.slice(0, options.maxDecimals);
        clampedFraction = true;
      } else {
        tooManyFractionDigits = true;
      }
    }
  }

  const rawValue =
    fractionPart.length > 0
      ? `${integerPart}.${fractionPart}`
      : integerPart;
  const displayValue = hadDecimalSeparator
    ? `${groupIntegerDigits(integerPart, locale)}${localeDecimal}${fractionPart}`
    : groupIntegerDigits(integerPart, locale);

  return {
    rawValue,
    displayValue,
    integerPart,
    fractionPart,
    hadDecimalSeparator,
    clampedInteger,
    clampedFraction,
    fractionNotAllowed,
    tooManyFractionDigits,
  };
}

export interface CurrencyConfig {
  /** Currency display symbol. */
  symbol: string;
  /** Locale code for number formatting. */
  locale: string;
  /** Number of decimal places for this currency. */
  decimals: number;
  /** Optional exchange rate to base currency (NGN). Only set for non-base currencies. */
  conversionRate?: number;
}

/**
 * Currency registry with metadata for each supported currency.
 *
 * NGN is the base currency (all internal amounts are stored in USDC, displayed as NGN equivalent).
 * USD is the second currency, added behind the multiCurrency feature flag.
 */
export const CURRENCIES: Record<CurrencyCode, CurrencyConfig> = {
  NGN: {
    symbol: "₦",
    locale: "en-NG",
    decimals: 2,
  },
  USD: {
    symbol: "$",
    locale: "en-US",
    decimals: 2,
    conversionRate: 1, // Placeholder; would be fetched from external rate API in production
  },
};

/**
 * Get the list of available currencies based on multi-currency feature flag status.
 *
 * @param multiCurrencyEnabled - Whether the multi-currency feature flag is enabled
 * @returns Array of available currency codes
 */
export function getAvailableCurrencies(
  multiCurrencyEnabled: boolean,
): CurrencyCode[] {
  return multiCurrencyEnabled ? ["NGN", "USD"] : ["NGN"];
}

/**
 * Get currency configuration by code.
 *
 * @param code - Currency code (NGN or USD)
 * @returns Currency configuration object
 */
export function getCurrencyConfig(code: CurrencyCode): CurrencyConfig {
  return CURRENCIES[code];
}

/**
 * Check if a currency code is valid and supported.
 *
 * @param code - Potential currency code
 * @returns True if the code is a valid CurrencyCode
 */
export function isSupportedCurrency(code: string): code is CurrencyCode {
  return code in CURRENCIES;
}
