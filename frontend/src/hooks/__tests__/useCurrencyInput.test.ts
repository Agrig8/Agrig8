import { renderHook, act } from "@testing-library/react";
import { useCurrencyInput } from "../useCurrencyInput";
import { STELLAR_ASSETS } from "@/lib/stellar/assets";

describe("useCurrencyInput", () => {
  describe("Basic functionality", () => {
    it("initializes with empty value", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.XLM })
      );

      expect(result.current.value).toBe("");
      expect(result.current.stroops).toBeNull();
      expect(result.current.error).toBeNull();
      expect(result.current.isValid).toBe(false);
    });

    it("updates value when setValue is called", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.USDC })
      );

      act(() => {
        result.current.setValue("100.50");
      });

      expect(result.current.value).toBe("100.50");
    });

    it("clears value and error when clear is called", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.EURC })
      );

      act(() => {
        result.current.setValue("100");
      });

      act(() => {
        result.current.clear();
      });

      expect(result.current.value).toBe("");
      expect(result.current.stroops).toBeNull();
      expect(result.current.error).toBeNull();
    });
  });

  describe("Validation with USDC", () => {
    it("validates correct USDC amount", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.USDC })
      );

      act(() => {
        result.current.setValue("100.50");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.error).toBeNull();
      expect(result.current.stroops).toBe("1005000000");
    });

    it("rejects invalid format", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.USDC })
      );

      act(() => {
        result.current.setValue("abc");
      });

      expect(result.current.isValid).toBe(false);
      expect(result.current.error).toBe("Invalid number format");
      expect(result.current.stroops).toBeNull();
    });

    it("rejects too many decimals for USDC", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.USDC })
      );

      act(() => {
        result.current.setValue("100.12345678");
      });

      expect(result.current.isValid).toBe(false);
      expect(result.current.error).toBe("Maximum 7 decimal places allowed");
    });

    it("accepts USDC with full 7 decimal precision", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.USDC })
      );

      act(() => {
        result.current.setValue("100.1234567");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("1001234567");
    });
  });

  describe("Validation with EURC", () => {
    it("validates correct EURC amount", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.EURC })
      );

      act(() => {
        result.current.setValue("50.123456");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("501234560");
    });

    it("handles EURC whole numbers", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.EURC })
      );

      act(() => {
        result.current.setValue("1000");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("10000000000");
    });
  });

  describe("Validation with NGN", () => {
    it("validates NGN amounts", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.NGN })
      );

      act(() => {
        result.current.setValue("5000.50");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("50005000000");
    });

    it("handles large NGN amounts", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.NGN })
      );

      act(() => {
        result.current.setValue("1000000");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("10000000000000");
    });
  });

  describe("Range validation", () => {
    it("validates amount within range", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.USDC,
          min: "1000000000", // 100 USDC
          max: "5000000000", // 500 USDC
        })
      );

      act(() => {
        result.current.setValue("250"); // 250 USDC
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.error).toBeNull();
    });

    it("rejects amount below minimum", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.EURC,
          min: "1000000000", // 100 EURC
          max: "5000000000", // 500 EURC
        })
      );

      act(() => {
        result.current.setValue("50"); // Below minimum
      });

      expect(result.current.isValid).toBe(false);
      expect(result.current.error).toBe("Amount is below minimum");
    });

    it("rejects amount above maximum", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.XLM,
          min: "10000000", // 1 XLM
          max: "1000000000", // 100 XLM
        })
      );

      act(() => {
        result.current.setValue("150"); // Above maximum
      });

      expect(result.current.isValid).toBe(false);
      expect(result.current.error).toBe("Amount exceeds maximum");
    });

    it("accepts exact minimum", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.USDC,
          min: "1000000000", // 100 USDC
          max: "5000000000",
        })
      );

      act(() => {
        result.current.setValue("100");
      });

      expect(result.current.isValid).toBe(true);
    });

    it("accepts exact maximum", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.USDC,
          min: "1000000000",
          max: "5000000000", // 500 USDC
        })
      );

      act(() => {
        result.current.setValue("500");
      });

      expect(result.current.isValid).toBe(true);
    });
  });

  describe("onValidChange callback", () => {
    it("calls onValidChange with stroops when valid", () => {
      const onValidChange = jest.fn();
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.USDC,
          onValidChange,
        })
      );

      act(() => {
        result.current.setValue("100.50");
      });

      expect(onValidChange).toHaveBeenCalledWith("1005000000");
    });

    it("does not call onValidChange when invalid", () => {
      const onValidChange = jest.fn();
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.EURC,
          onValidChange,
        })
      );

      act(() => {
        result.current.setValue("invalid");
      });

      expect(onValidChange).not.toHaveBeenCalled();
    });

    it("does not call onValidChange when out of range", () => {
      const onValidChange = jest.fn();
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.XLM,
          min: "10000000",
          max: "1000000000",
          onValidChange,
        })
      );

      act(() => {
        result.current.setValue("200"); // Above max
      });

      expect(onValidChange).not.toHaveBeenCalled();
    });
  });

  describe("Custom decimal precision", () => {
    it("validates 2-decimal asset", () => {
      const customAsset = {
        code: "CUSTOM",
        decimals: 2,
        symbol: "CUST",
        name: "Custom Token",
        type: "credit_alphanum4" as const,
      };

      const { result } = renderHook(() =>
        useCurrencyInput({ asset: customAsset })
      );

      act(() => {
        result.current.setValue("100.50");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("10050");
    });

    it("rejects too many decimals for 2-decimal asset", () => {
      const customAsset = {
        code: "CUSTOM",
        decimals: 2,
        symbol: "CUST",
        name: "Custom Token",
        type: "credit_alphanum4" as const,
      };

      const { result } = renderHook(() =>
        useCurrencyInput({ asset: customAsset })
      );

      act(() => {
        result.current.setValue("100.555");
      });

      expect(result.current.isValid).toBe(false);
      expect(result.current.error).toBe("Maximum 2 decimal places allowed");
    });
  });

  describe("Edge cases", () => {
    it("handles empty string", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.USDC })
      );

      act(() => {
        result.current.setValue("");
      });

      expect(result.current.value).toBe("");
      expect(result.current.stroops).toBeNull();
      expect(result.current.error).toBeNull();
      expect(result.current.isValid).toBe(false);
    });

    it("handles whitespace-only string", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.EURC })
      );

      act(() => {
        result.current.setValue("   ");
      });

      expect(result.current.stroops).toBeNull();
      expect(result.current.isValid).toBe(false);
    });

    it("handles amounts with commas", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.XLM })
      );

      act(() => {
        result.current.setValue("1,000,000.50");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("10000005000000");
    });
  });

  describe("Comma decimal separator (issue #214)", () => {
    it("accepts comma as decimal separator (100,50 → 100.50)", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.XLM })
      );

      act(() => {
        result.current.setValue("100,50");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("1005000000");
    });

    it("normalizes comma decimal to period in displayed value", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.USDC })
      );

      act(() => {
        result.current.setValue("250,75");
      });

      expect(result.current.value).toBe("250.75");
    });

    it("treats comma as thousand separator when period is also present", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.XLM })
      );

      act(() => {
        result.current.setValue("1,000.50");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("10005000000");
    });

    it("accepts whole number with comma decimal intent (no period)", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.EURC })
      );

      act(() => {
        result.current.setValue("500");
      });

      expect(result.current.isValid).toBe(true);
    });

    it("calls onValidChange with correct stroops for comma-decimal input", () => {
      const onValidChange = jest.fn();
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.USDC, onValidChange })
      );

      act(() => {
        result.current.setValue("10,5");
      });

      expect(onValidChange).toHaveBeenCalledWith("105000000");
    });

    it("handles very small amounts", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({ asset: STELLAR_ASSETS.USDC })
      );

      act(() => {
        result.current.setValue("0.0000001");
      });

      expect(result.current.isValid).toBe(true);
      expect(result.current.stroops).toBe("1");
    });
  });

  describe("Hardened NGN / cNGN currency rules (issue #321)", () => {
    it("accepts whole NGN amounts, strips grouping and leading zeros", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.NGN,
          currency: "NGN",
        })
      );

      act(() => {
        result.current.setValue("0001,234");
      });

      expect(result.current.value).toBe("1,234");
      expect(result.current.rawValue).toBe("1234");
      expect(result.current.stroops).toBe("1234");
      expect(result.current.minorUnits).toBe("1234");
      expect(result.current.isValid).toBe(true);
    });

    it("rejects fractional NGN amounts", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.NGN,
          currency: "NGN",
        })
      );

      act(() => {
        result.current.setValue("100.50");
      });

      expect(result.current.isValid).toBe(false);
      expect(result.current.error).toBe("NGN amounts must be whole numbers");
      expect(result.current.stroops).toBeNull();
    });

    it("clamps NGN input to the maximum integer digits", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.NGN,
          currency: "NGN",
        })
      );

      act(() => {
        result.current.setValue("12345678901234567890");
      });

      expect(result.current.rawValue).toBe("123456789012345");
      expect(result.current.stroops).toBe("123456789012345");
      expect(result.current.isValid).toBe(true);
    });

    it("supports cNGN two-decimal amounts and minor units", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.NGN,
          currency: "cNGN",
        })
      );

      act(() => {
        result.current.setValue("1,234.5");
      });

      expect(result.current.value).toBe("1,234.5");
      expect(result.current.rawValue).toBe("1234.5");
      expect(result.current.formattedValue).toBe("1,234.50");
      expect(result.current.stroops).toBe("123450");
      expect(result.current.minorUnits).toBe("123450");
      expect(result.current.decimals).toBe(2);
    });

    it("clamps cNGN input to two decimal places", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.NGN,
          currency: "cNGN",
        })
      );

      act(() => {
        result.current.setValue("12.3456");
      });

      expect(result.current.rawValue).toBe("12.34");
      expect(result.current.value).toBe("12.34");
      expect(result.current.stroops).toBe("1234");
      expect(result.current.isValid).toBe(true);
    });

    it("accepts controlled input and forwards changes", () => {
      const onValueChange = jest.fn();
      const { result, rerender } = renderHook(
        ({ value }: { value: string }) =>
          useCurrencyInput({
            asset: STELLAR_ASSETS.NGN,
            currency: "NGN",
            value,
            onValueChange,
          }),
        { initialProps: { value: "100" } }
      );

      expect(result.current.value).toBe("100");
      act(() => {
        result.current.setValue("200");
      });

      expect(onValueChange).toHaveBeenCalledWith("200");
      expect(result.current.value).toBe("100");

      rerender({ value: "200" });
      expect(result.current.value).toBe("200");
      expect(result.current.rawValue).toBe("200");
    });

    it("supports uncontrolled initialValue", () => {
      const { result } = renderHook(() =>
        useCurrencyInput({
          asset: STELLAR_ASSETS.NGN,
          currency: "NGN",
          initialValue: "1,250",
        })
      );

      expect(result.current.value).toBe("1,250");
      expect(result.current.rawValue).toBe("1250");
      expect(result.current.stroops).toBe("1250");
    });
  });
});
