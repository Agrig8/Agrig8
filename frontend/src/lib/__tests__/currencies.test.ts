import fc from "fast-check";
import {
  CURRENCY_INPUT_CONFIG,
  MAX_CURRENCY_INPUT_INTEGER_DIGITS,
  formatCurrencyAmount,
  formatGroupedNumber,
  getLocaleNumberSeparators,
  groupIntegerDigits,
  parseCurrencyInput,
} from "../currencies";

const EN_NG = "en-NG";

describe("currency input helpers", () => {
  it("reads en-NG separators", () => {
    expect(getLocaleNumberSeparators(EN_NG)).toEqual({
      group: ",",
      decimal: ".",
    });
  });

  it("strips grouping from pasted values and normalizes leading zeros", () => {
    const parsed = parseCurrencyInput("0001,234,567", {
      locale: EN_NG,
      maxDecimals: 0,
      allowFraction: false,
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.rawValue).toBe("1234567");
    expect(parsed?.displayValue).toBe("1,234,567");
    expect(parsed?.clampedInteger).toBe(false);
  });

  it("clamps integer digits to the configured maximum", () => {
    const parsed = parseCurrencyInput("1".repeat(MAX_CURRENCY_INPUT_INTEGER_DIGITS + 5), {
      locale: EN_NG,
      maxDecimals: 0,
      allowFraction: false,
    });

    expect(parsed?.clampedInteger).toBe(true);
    expect(parsed?.integerPart).toHaveLength(MAX_CURRENCY_INPUT_INTEGER_DIGITS);
    expect(parsed?.rawValue).toHaveLength(MAX_CURRENCY_INPUT_INTEGER_DIGITS);
  });

  it("rejects non-numeric input", () => {
    expect(
      parseCurrencyInput("-12", {
        locale: EN_NG,
        maxDecimals: 0,
        allowFraction: false,
      }),
    ).toBeNull();
    expect(
      parseCurrencyInput("1e5", {
        locale: EN_NG,
        maxDecimals: 0,
        allowFraction: false,
      }),
    ).toBeNull();
    expect(
      parseCurrencyInput("abc", {
        locale: EN_NG,
        maxDecimals: 2,
      }),
    ).toBeNull();
  });

  it("formats NGN whole units and cNGN two decimals", () => {
    expect(formatCurrencyAmount(1234, "NGN")).toBe("1,234");
    expect(formatCurrencyAmount("1234.5", "cNGN")).toBe("1,234.50");
    expect(formatCurrencyAmount("1234", "cNGN")).toBe("1,234.00");
  });

  it("formats normalized values with locale grouping", () => {
    expect(formatGroupedNumber("1234567.5", EN_NG)).toBe("1,234,567.5");
    expect(groupIntegerDigits("001234", EN_NG)).toBe("001,234");
  });
});

describe("parseCurrencyInput invariants", () => {
  const digitArray = (minLength: number, maxLength: number) =>
    fc
      .array(fc.integer({ min: 0, max: 9 }), { minLength, maxLength })
      .map((digits) => digits.join(""));

  const normalizeInteger = (value: string) => value.replace(/^0+(?=\d)/, "");

  it("round-trips arbitrary NGN whole numbers modulo grouping", () => {
    fc.assert(
      fc.property(digitArray(1, 15), (digits) => {
        const parsed = parseCurrencyInput(digits, {
          locale: EN_NG,
          maxDecimals: CURRENCY_INPUT_CONFIG.NGN.decimals,
          allowFraction: false,
        });
        expect(parsed).not.toBeNull();
        const normalized = normalizeInteger(digits);
        expect(parsed?.rawValue).toBe(normalized);
        expect(parsed?.displayValue).toBe(groupIntegerDigits(normalized, EN_NG));

        const regrouped = groupIntegerDigits(normalized, EN_NG);
        const reparsed = parseCurrencyInput(regrouped, {
          locale: EN_NG,
          maxDecimals: CURRENCY_INPUT_CONFIG.NGN.decimals,
          allowFraction: false,
        });
        expect(reparsed?.rawValue).toBe(normalized);
      }),
      { numRuns: 100 },
    );
  });

  it("preserves cNGN two-decimal precision and clamps extra digits", () => {
    fc.assert(
      fc.property(
        digitArray(1, 15),
        digitArray(3, 6),
        (integerDigits, fractionDigits) => {
          const normalized = normalizeInteger(integerDigits);
          const input = `${integerDigits}.${fractionDigits}`;
          const parsed = parseCurrencyInput(input, {
            locale: EN_NG,
            maxDecimals: CURRENCY_INPUT_CONFIG.cNGN.decimals,
            clampDecimals: true,
          });
          expect(parsed).not.toBeNull();
          expect(parsed?.clampedFraction).toBe(true);
          expect(parsed?.rawValue).toBe(`${normalized}.${fractionDigits.slice(0, 2)}`);
          expect(parsed?.fractionPart).toHaveLength(2);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("strips arbitrarily many leading zeros without changing the amount", () => {
    fc.assert(
      fc.property(digitArray(1, 8), digitArray(1, 6), (digits, leadingZeros) => {
        const combined = `${leadingZeros}${digits}`;
        const parsed = parseCurrencyInput(combined, {
          locale: EN_NG,
          maxDecimals: 0,
          allowFraction: false,
        });
        const normalized = normalizeInteger(combined);
        expect(parsed?.rawValue).toBe(normalized);
        expect(parsed?.integerPart).toBe(normalized);
      }),
      { numRuns: 100 },
    );
  });

  it("clamps oversized values to the maximum integer digits", () => {
    const oversized = fc
      .tuple(fc.integer({ min: 1, max: 9 }), digitArray(15, 29))
      .map(([first, rest]) => `${first}${rest}`);
    fc.assert(
      fc.property(oversized, (digits) => {
        const parsed = parseCurrencyInput(digits, {
          locale: EN_NG,
          maxDecimals: 0,
          allowFraction: false,
        });
        expect(parsed?.clampedInteger).toBe(true);
        expect(parsed?.integerPart).toHaveLength(MAX_CURRENCY_INPUT_INTEGER_DIGITS);
        expect(parsed?.rawValue).toBe(digits.slice(0, MAX_CURRENCY_INPUT_INTEGER_DIGITS));
      }),
      { numRuns: 100 },
    );
  });
});
