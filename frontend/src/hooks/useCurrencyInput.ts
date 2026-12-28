"use client";

import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import {
  validateAmountFormat,
  validateAmountRange,
  amountToStroops,
  type AssetInfo,
} from "@/lib/stellar/assets";
import {
  CURRENCY_INPUT_CONFIG,
  formatCurrencyAmount,
  formatGroupedNumber,
  parseCurrencyInput,
  type InputCurrencyCode,
} from "@/lib/currencies";
import { intlLocale, resolveLocale, type Locale } from "@/lib/i18n/config";

export interface UseCurrencyInputOptions {
  asset: AssetInfo;
  /** Explicit NGN / cNGN currency rules. When omitted, the asset decimals apply. */
  currency?: InputCurrencyCode;
  locale?: Locale;
  min?: string; // in stroops
  max?: string; // in stroops
  /** Controlled raw input value. When provided, the hook does not own input state. */
  value?: string;
  onValueChange?: (value: string) => void;
  /** Initial value for uncontrolled usage. */
  initialValue?: string;
  onValidChange?: (stroops: string) => void;
}

interface UseCurrencyInputResult {
  /** Locale-grouped value for the controlled input. */
  value: string;
  /** Normalized numeric string without grouping (period decimal). */
  rawValue: string;
  /** Canonical display string formatted through the shared currency helpers. */
  formattedValue: string;
  stroops: string | null;
  /** Alias for stroops: the amount in the currency's smallest unit. */
  minorUnits: string | null;
  decimals: number;
  currency: InputCurrencyCode | null;
  error: string | null;
  isValid: boolean;
  setValue: (value: string) => void;
  clear: () => void;
}

export interface ProcessedInput {
  value: string;
  rawValue: string;
  formattedValue: string;
  stroops: string | null;
  error: string | null;
}

export interface CurrencyInputEvaluation extends ProcessedInput {
  isValid: boolean;
  decimals: number;
  currency: InputCurrencyCode | null;
}

const EMPTY_RESULT: ProcessedInput = {
  value: "",
  rawValue: "",
  formattedValue: "",
  stroops: null,
  error: null,
};

function processInput(
  input: string,
  options: UseCurrencyInputOptions,
  locale: string,
): ProcessedInput {
  const trimmed = input.trim();
  if (!trimmed) return EMPTY_RESULT;

  const currency =
    options.currency ??
    (options.asset.code.toLowerCase() === "cngn" ? "cNGN" : null);
  const currencyConfig = currency ? CURRENCY_INPUT_CONFIG[currency] : null;
  const decimals = currencyConfig ? currencyConfig.decimals : options.asset.decimals;
  const allowFraction = currencyConfig ? currencyConfig.decimals > 0 : true;
  const clampDecimals = currency === "cNGN";

  const parsed = parseCurrencyInput(trimmed, {
    locale,
    maxDecimals: decimals,
    clampDecimals,
    allowFraction,
  });

  if (!parsed) {
    return {
      value: trimmed,
      rawValue: "",
      formattedValue: "",
      stroops: null,
      error: "Invalid number format",
    };
  }

  if (parsed.fractionNotAllowed) {
    return {
      value: parsed.displayValue,
      rawValue: parsed.rawValue,
      formattedValue: "",
      stroops: null,
      error: `${currency} amounts must be whole numbers`,
    };
  }

  const formatValidation = validateAmountFormat(parsed.rawValue, decimals);
  if (!formatValidation.valid) {
    return {
      value: parsed.displayValue,
      rawValue: parsed.rawValue,
      formattedValue: "",
      stroops: null,
      error: formatValidation.error || "Invalid format",
    };
  }

  try {
    const stroopsValue = amountToStroops(parsed.rawValue, decimals);

    if (options.min || options.max) {
      const rangeValidation = validateAmountRange(
        stroopsValue,
        options.min || "0",
        options.max || stroopsValue,
      );
      if (!rangeValidation.valid) {
        return {
          value: parsed.displayValue,
          rawValue: parsed.rawValue,
          formattedValue: "",
          stroops: null,
          error: rangeValidation.error || "Amount out of range",
        };
      }
    }

    const formattedValue = currency
      ? formatCurrencyAmount(parsed.rawValue, currency, { locale })
      : formatGroupedNumber(parsed.rawValue, locale);

    return {
      value: parsed.displayValue,
      rawValue: parsed.rawValue,
      formattedValue,
      stroops: stroopsValue,
      error: null,
    };
  } catch {
    return {
      value: parsed.displayValue,
      rawValue: parsed.rawValue,
      formattedValue: "",
      stroops: null,
      error: "Invalid amount",
    };
  }
}

/**
 * Pure evaluation of a raw currency input string. Shared by the hook and
 * consumers that need the normalized value/minor units in event handlers.
 */
export function evaluateCurrencyInput(
  input: string,
  options: Pick<UseCurrencyInputOptions, "asset" | "currency" | "locale" | "min" | "max">,
): CurrencyInputEvaluation {
  const locale = intlLocale(options.locale ?? resolveLocale());
  const processed = processInput(input, options as UseCurrencyInputOptions, locale);
  const currency =
    options.currency ??
    (options.asset.code.toLowerCase() === "cngn" ? "cNGN" : null);
  const currencyConfig = currency ? CURRENCY_INPUT_CONFIG[currency] : null;
  return {
    ...processed,
    isValid: processed.stroops !== null && processed.error === null,
    decimals: currencyConfig
      ? currencyConfig.decimals
      : options.asset.decimals,
    currency,
  };
}

/**
 * Hook for managing currency input with locale-aware grouping, paste
 * normalization, minor-unit precision rules and range validation.
 */
export function useCurrencyInput(
  options: UseCurrencyInputOptions,
): UseCurrencyInputResult {
  const {
    asset,
    currency,
    locale,
    min,
    max,
    value: controlledValue,
    onValueChange,
    initialValue,
  } = options;
  const resolvedLocale = intlLocale(locale ?? resolveLocale());
  const [internalInput, setInternalInput] = useState(initialValue ?? "");
  const isControlled = controlledValue !== undefined;
  const input = isControlled ? controlledValue : internalInput;

  const processed = useMemo(
    () =>
      processInput(input, { asset, currency, min, max }, resolvedLocale),
    [input, asset, currency, min, max, resolvedLocale],
  );

  const onValidChange = options.onValidChange;
  const lastEmittedRef = useRef<string | null>(null);
  useEffect(() => {
    if (processed.stroops === null) {
      lastEmittedRef.current = null;
      return;
    }
    if (lastEmittedRef.current !== processed.stroops) {
      lastEmittedRef.current = processed.stroops;
      onValidChange?.(processed.stroops);
    }
  }, [processed.stroops, onValidChange]);

  const handleChange = useCallback(
    (rawValue: string) => {
      if (isControlled) {
        onValueChange?.(rawValue);
      } else {
        setInternalInput(rawValue);
      }
    },
    [isControlled, onValueChange],
  );

  const clear = useCallback(() => {
    if (isControlled) {
      onValueChange?.("");
    } else {
      setInternalInput("");
    }
  }, [isControlled, onValueChange]);

  const currencyConfig = currency ? CURRENCY_INPUT_CONFIG[currency] : null;
  const decimals = currencyConfig ? currencyConfig.decimals : asset.decimals;

  return {
    value: processed.value,
    rawValue: processed.rawValue,
    formattedValue: processed.formattedValue,
    stroops: processed.stroops,
    minorUnits: processed.stroops,
    decimals,
    currency:
      currency ?? (asset.code.toLowerCase() === "cngn" ? "cNGN" : null),
    error: processed.error,
    isValid: processed.stroops !== null && processed.error === null,
    setValue: handleChange,
    clear,
  };
}
