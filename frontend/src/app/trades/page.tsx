"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import { useAnalytics } from "@/components/AnalyticsProvider";
import { useToast } from "@/hooks/useToast";
import { api, ApiError, TradeResponse } from "@/lib/api";
import { Skeleton } from "@/components/ui/Skeleton";
import { Button } from "@/components/ui/Button";
import { NavButton } from "@/components/ui/Navigation";
import { EmptyState } from "@/components/ui/EmptyState";
import { DataTable, DataTableColumn, SortDirection } from "@/components/ui/DataTable";

type TradeFilter = "all" | "active" | "pending" | "completed" | "disputed";

const FILTERS: { label: string; value: TradeFilter }[] = [
  { label: "All", value: "all" },
  { label: "Active", value: "active" },
  { label: "Pending", value: "pending" },
  { label: "Completed", value: "completed" },
  { label: "Disputed", value: "disputed" },
];

const STATUS_STYLES: Record<string, string> = {
  active:    "text-status-success bg-status-success/10 border border-status-success/20",
  pending:   "text-status-warning bg-status-warning/10 border border-status-warning/20",
  completed: "text-text-secondary bg-surface-2 border border-border-default",
  disputed:  "text-status-danger  bg-status-danger/10  border border-status-danger/20",
  locked:    "text-status-locked  bg-status-locked/10  border border-status-locked/20",
  draft:     "text-status-draft   bg-surface-1         border border-border-default",
};

const PAGE_SIZE = 100;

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
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="grid grid-cols-5 gap-4 px-4 py-4">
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

function formatDate(ds: string) {
  return new Date(ds).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
}

function formatAddress(addr: string) {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export default function TradesPage() {
  const { token, isAuthenticated } = useAuth();
  const { trackApiFailure, trackFunnelStep } = useAnalytics();
  const { addToast } = useToast();

  const [activeFilter, setActiveFilter] = useState<TradeFilter>("all");
  const [page, setPage] = useState(1);
  const [trades, setTrades] = useState<TradeResponse[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<string | undefined>(undefined);
  const [sortDirection, setSortDirection] = useState<SortDirection>("none");

  useEffect(() => {
    trackFunnelStep("trade_page_view", { filter: activeFilter });
    async function fetchTrades() {
      if (!isAuthenticated || !token) { setLoading(false); return; }
      setLoading(true);
      setError(null);
      try {
        const statusParam = activeFilter === "all" ? undefined : activeFilter;
        const response = await api.trades.list(token, { status: statusParam, page, limit: PAGE_SIZE });
        setTrades(response.items);
        setTotalPages(response.pagination.totalPages);
      } catch (err) {
        let errorMessage = "Failed to load trades";
        let status = 0;
        if (err instanceof ApiError) { errorMessage = err.message; status = err.status ?? 0; }
        else if (err instanceof Error) { errorMessage = err.message; }
        trackApiFailure("/trades", status, { message: errorMessage, filter: activeFilter });
        setError(errorMessage);
      } finally {
        setLoading(false);
      }
    }
    fetchTrades();
  }, [token, isAuthenticated, activeFilter, page, trackApiFailure, trackFunnelStep]);

  function handleFilter(value: TradeFilter) {
    setActiveFilter(value);
    setPage(1);
  }

  const handleSort = useCallback((key: string, direction: SortDirection) => {
    setSortKey(key);
    setSortDirection(direction);
  }, []);

  const sortedTrades = useMemo(() => {
    if (!sortKey || sortDirection === "none") return trades;
    return [...trades].sort((a, b) => {
      let av: string | number = "";
      let bv: string | number = "";
      if (sortKey === "tradeId") { av = a.tradeId; bv = b.tradeId; }
      else if (sortKey === "counterparty") { av = a.sellerAddress; bv = b.sellerAddress; }
      else if (sortKey === "amount") {
        av = parseFloat(a.amountCngn.replace(/,/g, "")) || 0;
        bv = parseFloat(b.amountCngn.replace(/,/g, "")) || 0;
      } else if (sortKey === "status") { av = a.status; bv = b.status; }
      else if (sortKey === "created") {
        av = new Date(a.createdAt).getTime();
        bv = new Date(b.createdAt).getTime();
      }
      if (av < bv) return sortDirection === "ascending" ? -1 : 1;
      if (av > bv) return sortDirection === "ascending" ? 1 : -1;
      return 0;
    });
  }, [trades, sortKey, sortDirection]);

  const columns: DataTableColumn<TradeResponse>[] = [
    {
      key: "tradeId",
      label: "ID",
      sortable: true,
      cellClassName: "font-mono text-gold",
      render: (trade) => (
        <Link
          href={`/trades/${trade.tradeId}`}
          className="hover:underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold focus-visible:outline-offset-2 rounded"
        >
          {trade.tradeId.slice(0, 8)}&hellip;
        </Link>
      ),
    },
    {
      key: "counterparty",
      label: "Counterparty",
      sortable: true,
      cellClassName: "font-mono text-text-secondary",
      render: (trade) => <>{formatAddress(trade.sellerAddress)}</>,
    },
    {
      key: "amount",
      label: "Amount",
      sortable: true,
      cellClassName: "text-text-primary",
      render: (trade) => <>{trade.amountCngn} cNGN</>,
    },
    {
      key: "status",
      label: "Status",
      sortable: true,
      render: (trade) => (
        <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ${STATUS_STYLES[trade.status] ?? "text-text-muted"}`}>
          {trade.status}
        </span>
      ),
    },
    {
      key: "created",
      label: "Created",
      sortable: true,
      cellClassName: "text-text-secondary",
      render: (trade) => <>{formatDate(trade.createdAt)}</>,
    },
  ];

  return (
    <div className="px-6 py-8 max-w-6xl mx-auto">
      {/* Toast demo strip */}
      <div className="flex items-center justify-end gap-2 mb-6">
        <div className="hidden md:flex items-center gap-2 mr-2 border-r border-border-default pr-4">
          <button type="button" onClick={() => addToast({ type: "success", title: "Success", message: "Trade completed successfully!" })} className="px-3 py-1.5 rounded-md bg-status-success/10 border border-status-success/30 text-status-success text-xs font-medium hover:bg-status-success/20 transition-colors">Success</button>
          <button type="button" onClick={() => addToast({ type: "error", title: "Error", message: "Failed to complete trade." })} className="px-3 py-1.5 rounded-md bg-status-danger/10 border border-status-danger/30 text-status-danger text-xs font-medium hover:bg-status-danger/20 transition-colors">Error</button>
          <button type="button" onClick={() => addToast({ type: "warning", title: "Warning", message: "Trade is disputed." })} className="px-3 py-1.5 rounded-md bg-status-warning/10 border border-status-warning/30 text-status-warning text-xs font-medium hover:bg-status-warning/20 transition-colors">Warning</button>
          <button type="button" onClick={() => addToast({ type: "info", title: "Info", message: "New message received." })} className="px-3 py-1.5 rounded-md bg-status-info/10 border border-status-info/30 text-status-info text-xs font-medium hover:bg-status-info/20 transition-colors">Info</button>
        </div>
        <Link href="/trades/create">
          <Button variant="primary">Create Trade</Button>
        </Link>
      </div>

      {/* Filter tabs */}
      <div className="mb-6" role="tablist" aria-label="Trade filters">
        <div className="flex items-center gap-2">
          {FILTERS.map((filter) => {
            const isActive = activeFilter === filter.value;
            return (
              <NavButton key={filter.value} type="button" role="tab" aria-selected={isActive} onClick={() => handleFilter(filter.value)} isActive={isActive}>
                {filter.label}
              </NavButton>
            );
          })}
        </div>
      </div>

      {loading && <TradesTableSkeleton />}

      {error && !loading && (
        <div role="alert" className="rounded-lg border border-status-danger/40 bg-status-danger/15 px-4 py-3 text-center">
          <p className="text-status-danger text-sm">{error}</p>
        </div>
      )}

      {!loading && !error && (
        <>
          {trades.length === 0 ? (
            <div className="rounded-lg border border-border-default bg-surface-1 shadow-elev-1">
              <EmptyState
                icon={
                  <svg aria-hidden="true" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="1.5" style={{ width: 32, height: 32 }}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                }
                title="No trades yet"
                description="Get started by creating your first trade to begin settling agricultural transactions securely on the blockchain."
                action={
                  <Link href="/trades/create">
                    <Button variant="primary" size="lg">Create Your First Trade</Button>
                  </Link>
                }
                className="py-20"
              />
            </div>
          ) : (
            <>
              {/* Desktop — accessible DataTable */}
              <div className="hidden md:block">
                <DataTable
                  caption={`Trades — ${activeFilter === "all" ? "all statuses" : activeFilter}`}
                  captionHidden
                  columns={columns}
                  rows={sortedTrades}
                  keyExtractor={(trade) => trade.tradeId}
                  sortKey={sortKey}
                  sortDirection={sortDirection}
                  onSort={handleSort}
                  resultCount={sortedTrades.length}
                  resultNoun="trades"
                  scrollLabel="Trades table"
                  emptyState={<span className="text-text-muted">No trades match the current filter.</span>}
                />
              </div>

              {/* Mobile stacked cards */}
              <div className="md:hidden flex flex-col gap-3">
                {sortedTrades.map((trade) => (
                  <Link key={trade.tradeId} href={`/trades/${trade.tradeId}`} className="block rounded-lg border border-border-default bg-surface-1 px-4 py-4 hover:bg-surface-2 transition-colors shadow-elev-1">
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <span className="text-gold font-mono text-sm">{trade.tradeId.slice(0, 12)}&hellip;</span>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize flex-shrink-0 ${STATUS_STYLES[trade.status] ?? "text-text-muted"}`}>{trade.status}</span>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                      <dt className="text-text-muted">Counterparty</dt>
                      <dd className="text-text-secondary font-mono truncate">{formatAddress(trade.sellerAddress)}</dd>
                      <dt className="text-text-muted">Amount</dt>
                      <dd className="text-text-primary">{trade.amountCngn} cNGN</dd>
                      <dt className="text-text-muted">Created</dt>
                      <dd className="text-text-secondary">{formatDate(trade.createdAt)}</dd>
                    </dl>
                  </Link>
                ))}
              </div>
            </>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-between mt-6 text-sm text-text-secondary">
              <span>Page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} aria-label="Previous page" className="px-3 py-1.5 rounded-md border border-border-default hover:border-border-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors">Previous</button>
                <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages} aria-label="Next page" className="px-3 py-1.5 rounded-md border border-border-default hover:border-border-hover disabled:opacity-40 disabled:cursor-not-allowed transition-colors">Next</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
