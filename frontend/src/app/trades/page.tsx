"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { t } from "@/lib/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useAnalytics } from "@/components/AnalyticsProvider";
import { useToast } from "@/hooks/useToast";
import { useLocale } from "@/hooks/useLocale";
import { api, ApiError, TradeResponse } from "@/lib/api";
import { t } from "@/lib/i18n";
import { Skeleton } from "@/components/ui/Skeleton";
import { Button } from "@/components/ui/Button";
import { NavButton } from "@/components/ui/Navigation";
import { VirtualizedList } from "@/components/ui/VirtualizedList";
import { EmptyState } from "@/components/ui/EmptyState";

type TradeStatus = "all" | "active" | "pending" | "completed" | "disputed";

// Status chip tokens: text = status color, bg = status/10, border = status/20.
// "completed" and "draft" use neutral surface tokens (no alert color).
const STATUS_STYLES: Record<string, string> = {
  active:    "text-status-success bg-status-success/10 border border-status-success/20",
  pending:   "text-status-warning bg-status-warning/10 border border-status-warning/20",
  completed: "text-text-secondary bg-surface-2 border border-border-default",
  disputed:  "text-status-danger  bg-status-danger/10  border border-status-danger/20",
  locked:    "text-status-locked  bg-status-locked/10  border border-status-locked/20",
  draft:     "text-status-draft   bg-surface-1         border border-border-default",
};

const PAGE_SIZE = 100;
const ROW_HEIGHT = 52;

/** Map raw API status values to catalog keys. */
function localizeTradeStatus(status: string): string {
  const keyMap: Record<string, string> = {
    active:    t("trade.status.active"),
    pending:   t("trade.status.pending"),
    completed: t("trade.status.completed"),
    disputed:  t("trade.status.disputed"),
    locked:    t("trade.status.locked"),
    draft:     t("trade.status.draft"),
    funded:    t("trade.status.funded"),
    settled:   t("trade.status.settled"),
    delivered: t("trade.status.delivered"),
    cancelled: t("trade.status.cancelled"),
  };
  return keyMap[status.toLowerCase()] ?? status;
}

function TradesTableSkeleton() {
  return (
    <div className="rounded-lg border border-border-default overflow-hidden shadow-elev-1">
      <div className="border-b border-border-default bg-surface-1 px-4 py-3">
        <div className="grid grid-cols-5 gap-4">
          <Skeleton className="h-3 w-14" />
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-14" />
          <Skeleton className="h-3 w-20" />
        </div>
      </div>
      <div className="divide-y divide-border-default bg-surface-0">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="grid grid-cols-5 gap-4 px-4 py-4">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-6 w-20 rounded-full" />
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function TradesPage() {
  const { token, isAuthenticated } = useAuth();
  const { trackApiFailure, trackFunnelStep } = useAnalytics();
  const { addToast } = useToast();
  const { locale } = useLocale();
  const [activeFilter, setActiveFilter] = useState<TradeStatus>("all");
  const [page, setPage] = useState(1);
  const [trades, setTrades] = useState<TradeResponse[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filter definitions resolved from catalog at render time
  const FILTERS: { label: string; value: TradeStatus }[] = [
    { label: t("trade.filter.all", { locale }), value: "all" },
    { label: t("trade.filter.active", { locale }), value: "active" },
    { label: t("trade.filter.pending", { locale }), value: "pending" },
    { label: t("trade.filter.completed", { locale }), value: "completed" },
    { label: t("trade.filter.disputed", { locale }), value: "disputed" },
  ];

  useEffect(() => {
    trackFunnelStep("trade_page_view", { filter: activeFilter });

    async function fetchTrades() {
      if (!isAuthenticated || !token) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const statusParam = activeFilter === "all" ? undefined : activeFilter;
        const response = await api.trades.list(token, {
          status: statusParam,
          page,
          limit: PAGE_SIZE,
        });

        setTrades(response.items);
        setTotalPages(response.pagination.totalPages);
      } catch (err) {
        let errorMessage = t("common.somethingWentWrong");
        let status = 0;

        if (err instanceof ApiError) {
          errorMessage = err.message;
          status = err.status ?? 0;
        } else if (err instanceof Error) {
          errorMessage = err.message;
        }

        trackApiFailure("/trades", status, { message: errorMessage, filter: activeFilter });
        setError(errorMessage);
      } finally {
        setLoading(false);
      }
    }

    fetchTrades();
  }, [token, isAuthenticated, activeFilter, page, trackApiFailure, trackFunnelStep]);

  function handleFilter(value: TradeStatus) {
    setActiveFilter(value);
    setPage(1);
  }

  function formatDate(dateString: string) {
    return new Date(dateString).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }

  function formatAddress(address: string) {
    if (address.length <= 12) return address;
    return `${address.slice(0, 6)}...${address.slice(-4)}`;
  }

  return (
    <div className="px-6 py-8 max-w-6xl mx-auto">
      {/*
       * #445 — Shell is canonical: AppTopNav (layout.tsx) now includes Trades
       * and highlights the active route, so this page no longer renders a
       * duplicate "Trades" heading. The Create Trade action and filter tabs
       * remain as page-specific controls within the single shell.
       */}
      <div className="flex items-center justify-end gap-2 mb-6">
        <div className="hidden md:flex items-center gap-2 mr-2 border-r border-border-default pr-4">
          <button
            type="button"
            onClick={() => addToast({ type: "success", title: "Success", message: "Trade completed successfully!" })}
            className="px-3 py-1.5 rounded-md bg-status-success/10 border border-status-success/30 text-status-success text-xs font-medium hover:bg-status-success/20 transition-colors"
          >
            Success
          </button>
          <button
            type="button"
            onClick={() => addToast({ type: "error", title: "Error", message: "Failed to complete trade." })}
            className="px-3 py-1.5 rounded-md bg-status-danger/10 border border-status-danger/30 text-status-danger text-xs font-medium hover:bg-status-danger/20 transition-colors"
          >
            Error
          </button>
          <button
            type="button"
            onClick={() => addToast({ type: "warning", title: "Warning", message: "Trade is disputed." })}
            className="px-3 py-1.5 rounded-md bg-status-warning/10 border border-status-warning/30 text-status-warning text-xs font-medium hover:bg-status-warning/20 transition-colors"
          >
            Warning
          </button>
          <button
            type="button"
            onClick={() => addToast({ type: "info", title: "Info", message: "New message received." })}
            className="px-3 py-1.5 rounded-md bg-status-info/10 border border-status-info/30 text-status-info text-xs font-medium hover:bg-status-info/20 transition-colors"
          >
            Info
          </button>
        </div>
        <Link href="/trades/create">
          <Button variant="primary">{t("trade.empty.createTrade", { locale })}</Button>
        </Link>
      </div>

      {/* Filter tabs */}
      <div className="mb-6" role="tablist" aria-label={t("trade.filter.all", { locale })}>
        <div className="flex items-center gap-2">
          {getFilters().map((filter) => {
            const isActive = activeFilter === filter.value;

            return (
              <NavButton
                key={filter.value}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleFilter(filter.value)}
                isActive={isActive}
              >
                {filter.label}
              </NavButton>
            );
          })}
        </div>
      </div>

      {/* Loading state */}
      {loading && <TradesTableSkeleton />}

      {/* Error state */}
      {error && !loading && (
        <div className="rounded-lg border border-status-danger/40 bg-status-danger/15 px-4 py-3 text-center">
          <p className="text-status-danger text-sm">{error}</p>
        </div>
      )}

      {/* Trade list */}
      {!loading && !error && (
        <>
          {trades.length === 0 ? (
            <div className="rounded-lg border border-border-default bg-surface-1 shadow-elev-1">
              <EmptyState
                icon={
                  <svg
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    strokeWidth="1.5"
                    style={{ width: 32, height: 32 }}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                }
                title={t("trade.empty.noTradesTitle", { locale })}
                description={t("trade.empty.noTradesDescription", { locale })}
                action={
                  <Link href="/trades/create">
                    <Button variant="primary" size="lg">
                      {t("trade.empty.noTradesCta", { locale })}
                    </Button>
                  </Link>
                }
                className="py-20"
              />
            </div>
          ) : (
            <>
              {/* Desktop table (md+) */}
              <div className="hidden md:block rounded-lg border border-border-default overflow-hidden shadow-elev-1">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border-default bg-surface-1">
                      <th className="text-left px-4 py-3 text-text-muted font-medium">
                        {t("trade.label.idHeader", { locale })}
                      </th>
                      <th className="text-left px-4 py-3 text-text-muted font-medium">
                        {t("trade.label.counterparty", { locale })}
                      </th>
                      <th className="text-left px-4 py-3 text-text-muted font-medium">
                        {t("trade.label.amountHeader", { locale })}
                      </th>
                      <th className="text-left px-4 py-3 text-text-muted font-medium">
                        {t("trade.label.statusHeader", { locale })}
                      </th>
                      <th className="text-left px-4 py-3 text-text-muted font-medium">
                        {t("trade.label.createdHeader", { locale })}
                      </th>
                    </tr>
                  </thead>
                </table>
                <VirtualizedList
                  items={trades}
                  rowHeight={ROW_HEIGHT}
                  maxHeight={Math.min(trades.length * ROW_HEIGHT, 600)}
                  keyExtractor={(trade) => trade.tradeId}
                  renderItem={(trade, i) => (
                    <div
                      className={`grid grid-cols-5 gap-4 px-4 py-3 border-b border-border-default last:border-0 hover:bg-surface-2 transition-colors ${
                        i % 2 === 0 ? "bg-surface-0" : "bg-surface-1"
                      }`}
                    >
                      <div className="text-gold font-mono">
                        <Link href={`/trades/${trade.tradeId}`} className="hover:underline underline-offset-4">
                          {trade.tradeId.slice(0, 8)}...
                        </Link>
                      </div>
                      <div className="text-text-secondary font-mono">{formatAddress(trade.sellerAddress)}</div>
                      <div className="text-text-primary">{trade.amountCngn} cNGN</div>
                      <div>
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ${STATUS_STYLES[trade.status] ?? "text-text-muted"}`}>
                          {localizeTradeStatus(trade.status)}
                        </span>
                      </div>
                      <div className="text-text-secondary">{formatDate(trade.createdAt)}</div>
                    </div>
                  )}
                />
              </div>

              {/* Mobile stacked cards (< md) — issue #39 */}
              <div className="md:hidden flex flex-col gap-3">
                {trades.map((trade) => (
                  <Link
                    key={trade.tradeId}
                    href={`/trades/${trade.tradeId}`}
                    className="block rounded-lg border border-border-default bg-surface-1 px-4 py-4 hover:bg-surface-2 transition-colors shadow-elev-1"
                  >
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <span className="text-gold font-mono text-sm">{trade.tradeId.slice(0, 12)}…</span>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize flex-shrink-0 ${STATUS_STYLES[trade.status] ?? "text-text-muted"}`}>
                        {localizeTradeStatus(trade.status)}
                      </span>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                      <dt className="text-text-muted">{t("trade.label.counterparty", { locale })}</dt>
                      <dd className="text-text-secondary font-mono truncate">{formatAddress(trade.sellerAddress)}</dd>
                      <dt className="text-text-muted">{t("trade.label.amountHeader", { locale })}</dt>
                      <dd className="text-text-primary">{trade.amountCngn} cNGN</dd>
                      <dt className="text-text-muted">{t("trade.label.createdHeader", { locale })}</dt>
                      <dd className="text-text-secondary">{formatDate(trade.createdAt)}</dd>
                    </dl>
                  </Link>
                ))}
              </div>
            </>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between mt-6 text-sm text-text-secondary">
              <span>
                {t("trade.label.pageOf", { locale, params: { page: String(page), total: String(totalPages) } })}
              </span>
              <div className="flex gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page === 1}
                  className="px-3 py-1.5 rounded-md border border-border-default hover:border-border-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {t("trade.label.previous", { locale })}
                </button>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page === totalPages}
                  className="px-3 py-1.5 rounded-md border border-border-default hover:border-border-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {t("trade.label.next", { locale })}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
