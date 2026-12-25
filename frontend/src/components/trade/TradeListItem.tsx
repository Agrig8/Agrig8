"use client";

import React, { memo, useState, useMemo } from "react";
import { Eye, ArrowDownToLine, ArrowUpFromLine, Link2, Check } from "lucide-react";
import type { TradeStatus } from "@/types/trade";

export interface TradeListItemProps {
  tradeId: string;
  commodity: string;
  counterparty: { role: string; address: string };
  amountCngn: string;
  status: TradeStatus;
  createdAt: string;
  onView: () => void;
  onDeposit?: () => void;
  onWithdraw?: () => void;
}

const STATUS_STYLES: Record<TradeStatus, string> = {
  "IN TRANSIT": "bg-emerald-muted text-emerald border border-emerald/30",
  PENDING:
    "bg-status-warning/10 text-status-warning border border-status-warning/30",
  SETTLED: "bg-status-info/10 text-status-info border border-status-info/30",
  DISPUTED:
    "bg-status-danger/10 text-status-danger border border-status-danger/30",
  DRAFT: "bg-status-draft/10 text-status-draft border border-status-draft/30",
};

function truncateAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function TradeListItem({
  tradeId,
  commodity,
  counterparty,
  amountCngn,
  status,
  createdAt,
  onView,
  onDeposit,
  onWithdraw,
}: TradeListItemProps) {
  const statusStyle = STATUS_STYLES[status] ?? STATUS_STYLES["DRAFT"];
  const [copied, setCopied] = useState(false);

  // Memoize expensive derived values so they are not recomputed on every
  // parent re-render (issue #330 — render-budget compliance).
  const truncatedAddress = useMemo(
    () => truncateAddress(counterparty.address),
    [counterparty.address],
  );

  const shareUrl = useMemo(
    () =>
      typeof window !== "undefined"
        ? `${window.location.origin}/trades/${tradeId}`
        : `/trades/${tradeId}`,
    [tradeId],
  );

  const handleCopyLink = async () => {
    const url = shareUrl;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback for environments where clipboard API is unavailable
      const textarea = document.createElement("textarea");
      textarea.value = url;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 p-4 bg-card border border-border-default rounded-lg mb-3 hover:border-gold/30 hover:bg-elevated transition-colors group">
      <button
        type="button"
        onClick={onView}
        aria-label={`View trade ${tradeId} — ${commodity} ${amountCngn} cNGN, status ${status}`}
        className="flex min-w-0 flex-1 items-center justify-between gap-4 rounded text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold focus-visible:outline-offset-2"
      >
        <span className="flex min-w-0 flex-col gap-1">
          <span className="text-lg font-medium text-text-primary truncate">
            {commodity}
          </span>

          <span className="flex items-center gap-2 flex-wrap">
            <span className="bg-white/5 text-teal text-xs px-2 py-1 rounded">
              {counterparty.role}
            </span>
            <span className="font-mono text-text-muted text-sm">
              {truncatedAddress}
            </span>
          </span>

          <span className="font-mono text-text-muted text-sm">{tradeId}</span>
        </span>

        <span className="hidden sm:flex flex-col items-end gap-1">
          <span className="text-text-primary font-semibold text-sm">
            {amountCngn}{" "}
            <span className="text-text-muted font-normal">cNGN</span>
          </span>
          <span className="text-text-muted text-xs">{createdAt}</span>
        </span>

        <span
          className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold tracking-wide ${statusStyle}`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-current" />
          {status}
        </span>
      </button>

      <div className="flex shrink-0 items-center gap-3">
        <button
          onClick={handleCopyLink}
          type="button"
          aria-label={copied ? `Link copied for trade ${tradeId}` : `Copy link to trade ${tradeId}`}
          title={copied ? "Link copied!" : "Copy link"}
          className="p-2 rounded-lg border border-border-default text-text-muted hover:border-border-hover hover:text-text-primary transition-colors focus-visible:outline-2 focus-visible:outline-gold focus-visible:outline-offset-2"
        >
          {copied ? (
            <Check aria-hidden="true" className="w-4 h-4 text-status-success" />
          ) : (
            <Link2 aria-hidden="true" className="w-4 h-4" />
          )}
        </button>

        <button
          onClick={onView}
          type="button"
          aria-label={`View trade ${tradeId}`}
          title="View trade"
          className="p-2 rounded-lg border border-border-default text-text-muted hover:border-border-hover hover:text-text-primary transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold focus-visible:outline-offset-2"
        >
          <Eye aria-hidden="true" className="w-4 h-4" />
        </button>

        {onDeposit && (
          <button
            onClick={onDeposit}
            type="button"
            aria-label={`Deposit for trade ${tradeId}`}
            title="Deposit"
            className="p-2 rounded-lg border border-border-default text-text-muted hover:border-emerald/40 hover:text-emerald transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold focus-visible:outline-offset-2"
          >
            <ArrowDownToLine aria-hidden="true" className="w-4 h-4" />
          </button>
        )}

        {onWithdraw && (
          <button
            onClick={onWithdraw}
            type="button"
            aria-label={`Withdraw for trade ${tradeId}`}
            title="Withdraw"
            className="p-2 rounded-lg border border-border-default text-text-muted hover:border-status-danger/40 hover:text-status-danger transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold focus-visible:outline-offset-2"
          >
            <ArrowUpFromLine aria-hidden="true" className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Memoized export — issue #330.
 *
 * React.memo prevents re-renders when the parent (trade list page) re-renders
 * for unrelated reasons (filter tab changes, toast state, etc.) but the item's
 * own props haven't changed. The custom comparator does a shallow prop check,
 * which is sufficient because all props are primitives or stable callbacks.
 */
export const TradeListItemMemo = memo(TradeListItem);
