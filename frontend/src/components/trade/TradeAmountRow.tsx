"use client";

import { formatCngnAmount, formatNaira, formatNumber, formatAmount, t } from "@/lib/i18n";
import { useLocale } from "@/hooks/useLocale";
import { type CurrencyCode } from "@/lib/currencies";

interface TradeAmountRowProps {
  amountCngn: string | number;
  amountLocal?: string | number;
  currencyLocal?: "NGN" | "XLM";
  displayCurrency?: CurrencyCode;
  label?: string;
  highlighted?: boolean;
}

function formatLocalAmount(
  value: string | number,
  currency: "NGN" | "XLM",
): string {
  if (currency === "NGN") {
    return `≈ ${formatNaira(value)}`;
  }

  return `≈ ${formatNumber(value)} XLM`;
}

export function TradeAmountRow({
  amountCngn,
  amountLocal,
  currencyLocal = "NGN",
  displayCurrency = "NGN",
  label,
  highlighted = false,
}: TradeAmountRowProps) {
  const { locale } = useLocale();
  const resolvedLabel = label ?? t("trade.label.totalTradeValue", { locale });

  const formattedAmount =
    displayCurrency === "NGN"
      ? formatCngnAmount(amountCngn)
      : formatAmount(amountCngn, displayCurrency);

  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border-default bg-elevated p-4">
      <div className="min-w-0">
        <p className="text-xs text-text-muted mb-1">{resolvedLabel}</p>
        <div className="flex items-end gap-2 flex-wrap">
          <p
            className={`font-mono text-3xl font-bold ${
              highlighted ? "text-gold" : "text-text-primary"
            }`}
          >
            {formattedAmount}
          </p>
          <span className="text-lg font-semibold text-text-muted">
            {displayCurrency === "NGN" ? "cNGN" : displayCurrency}
          </span>
        </div>
        {amountLocal !== undefined && (
          <p className="text-text-muted text-sm mt-1">
            {formatLocalAmount(amountLocal, currencyLocal)}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 text-xs text-text-secondary bg-bg-elevated border border-border-default rounded-full px-3 py-1.5 shrink-0">
        <svg
          className="w-3.5 h-3.5"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M2 5h9M11 3l2 2-2 2M14 11H5M5 9l-2 2 2 2" />
        </svg>
        <span className="whitespace-nowrap">{t("trade.financial.stellarPathPayment", { locale })}</span>
      </div>
    </div>
  );
}
