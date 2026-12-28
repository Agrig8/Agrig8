"use client";

import React from "react";
import { Star } from "lucide-react";
import { t } from "@/lib/i18n";
import type { TradeParty } from "@/types/trade";
import { WalletAddressBadge } from "@/components/ui/WalletAddressBadge";
import { t } from "@/lib/i18n";
import { useLocale } from "@/hooks/useLocale";

interface PartiesPanelProps {
  buyer: TradeParty;
  seller: TradeParty;
}

function PartyCard({
  party,
  roleLabel,
}: {
  party: TradeParty;
  roleLabel: string;
}) {
  const { locale } = useLocale();

  return (
    <div className="flex-1 bg-elevated rounded-lg p-4 border border-border-default">
      <p className="text-xs font-semibold tracking-widest text-text-muted mb-3">
        {roleLabel}
      </p>
      <div className="flex items-center gap-3">
        {/* Avatar */}
        <div className="w-10 h-10 rounded-lg bg-bg-input border border-border-default flex items-center justify-center text-lg flex-shrink-0">
          {party.avatar ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={party.avatar}
              alt={party.name}
              className="w-full h-full rounded-lg object-cover"
            />
          ) : (
            <span className="text-text-muted">{party.name[0]}</span>
          )}
        </div>

        <div className="min-w-0">
          <p className="text-text-primary font-semibold text-sm truncate">
            {party.name}
          </p>
          <div className="mt-1">
            <WalletAddressBadge
              address={party.walletAddress}
              truncate="middle"
              showCopy
              showExplorer
            />
          </div>
        </div>
      </div>

      {/* Trust Score */}
      <div className="flex items-center justify-between mt-4 pt-3 border-t border-border-default">
        <span className="text-xs text-text-muted">{t("trade.parties.trustScore", { locale })}</span>
        <div className="flex items-center gap-1.5">
          <span className="text-emerald font-bold text-sm">{party.trustScore}</span>
          <div className="flex gap-0.5">
            {[...Array(5)].map((_, i) => (
              <Star
                key={i}
                className={`w-3 h-3 ${
                  i < Math.round(party.trustScore / 20)
                    ? "text-gold fill-gold"
                    : "text-text-muted"
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PartiesPanel({ buyer, seller }: PartiesPanelProps) {
  const { locale } = useLocale();

  return (
    <div className="bg-card rounded-xl border border-border-default p-6 shadow-card">
      <h2 className="text-sm font-semibold text-text-secondary mb-4 tracking-wide uppercase">
        {t("trade.parties.heading", { locale })}
      </h2>
      <div className="flex flex-col sm:flex-row gap-4">
        <PartyCard party={buyer} roleLabel={t("trade.parties.theBuyer", { locale })} />

        {/* Connector */}
        <div className="hidden sm:flex flex-col items-center justify-center gap-1 px-2">
          <div className="w-px h-8 bg-border-default" />
          <div className="w-6 h-6 rounded-full bg-elevated border border-border-default flex items-center justify-center">
            <svg className="w-3 h-3 text-text-muted" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M2 6h8M6 2l4 4-4 4" />
            </svg>
          </div>
          <div className="w-px h-8 bg-border-default" />
        </div>

        <PartyCard party={seller} roleLabel={t("trade.parties.theSeller", { locale })} />
      </div>
    </div>
  );
}
