"use client";

import React from "react";
import { t } from "@/lib/i18n";
import type { TradeDetail } from "@/types/trade";
import { formatCngnAmount, t } from "@/lib/i18n";
import { useLocale } from "@/hooks/useLocale";
import { TradeAmountRow } from "./TradeAmountRow";

interface FinancialSummaryProps {
  trade: TradeDetail;
}

function FinancialRow({
  label,
  value,
  highlight,
  dimmed,
}: {
  label: string;
  value: string;
  highlight?: boolean;
  dimmed?: boolean;
}) {
  return (
    <div className="flex items-center justify-between py-3 border-b border-border-default last:border-0">
      <span
        className={`text-sm ${dimmed ? "text-text-muted" : "text-text-secondary"}`}
      >
        {label}
      </span>
      <span
        className={`text-sm font-semibold ${
          highlight ? "text-status-danger" : "text-text-primary"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

export function FinancialSummary({ trade }: FinancialSummaryProps) {
  const { locale } = useLocale();
  const ngnEquivalent = Math.round(trade.vaultAmountLocked * 1600);

  return (
    <div className="bg-card rounded-xl border border-border-default p-6 shadow-card">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-text-secondary tracking-wide uppercase">
          {t("trade.financial.heading", { locale })}
        </h2>
        <span className="text-xs text-text-muted">{t("trade.financial.allAmountsIn", { locale })}</span>
      </div>

      <TradeAmountRow
        amountCngn={trade.vaultAmountLocked}
        amountLocal={ngnEquivalent}
        currencyLocal="NGN"
        label={t("trade.vault.vaultAmountLocked", { locale })}
        highlighted
      />

      {/* Line items */}
      <div>
        <FinancialRow
          label={t("trade.vault.assetValue", { locale })}
          value={`${formatCngnAmount(trade.assetValue)} cNGN`}
        />
        <FinancialRow
          label={t("trade.vault.platformFee", { locale, params: { percent: String(trade.platformFeePercent) } })}
          value={`${formatCngnAmount(trade.platformFee)} cNGN`}
          highlight
        />
        <FinancialRow
          label={t("trade.vault.networkGasEst", { locale })}
          value={`${trade.networkGasEst} ETH`}
          dimmed
        />
      </div>

      {/* Smart contract badge */}
      <div className="mt-4 flex items-start gap-3 bg-emerald-muted rounded-lg p-3 border border-emerald/20">
        <div className="w-8 h-8 rounded-md bg-emerald/10 flex items-center justify-center flex-shrink-0">
          <svg
            className="w-4 h-4 text-emerald"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <path d="M8 1L2 4v4c0 3.3 2.5 6.4 6 7 3.5-.6 6-3.7 6-7V4L8 1z" />
            <path d="M5.5 8l2 2L11 5.5" />
          </svg>
        </div>
        <div>
          <p className="text-xs font-semibold text-emerald mb-0.5 tracking-wide">
            {t("trade.vault.smartContractSecured", { locale })}
          </p>
          <p className="text-xs text-text-secondary leading-relaxed">
            {t("trade.vault.smartContractBody", { locale })}
          </p>
        </div>
      </div>
    </div>
  );
}
