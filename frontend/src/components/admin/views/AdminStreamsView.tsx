"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { DataTable, DataTableColumn, SortDirection } from "@/components/ui/DataTable";
import type { AdminDashboardFilters } from "../AdminDashboardFilters";

interface StreamItem {
  streamId: string;
  recipient: string;
  totalVested: string;
  claimed: string;
  status: string;
  createdAt: string;
}

interface AdminStreamsViewProps {
  filters: AdminDashboardFilters;
}

/**
 * Admin streams view — fully accessible table (issue #326).
 *
 * Uses the shared DataTable primitive for caption, scoped headers,
 * aria-sort, keyboard-operable sorting, and an aria-live result count.
 */
export function AdminStreamsView({ filters }: AdminStreamsViewProps) {
  const [streams, setStreams] = useState<StreamItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState<string | undefined>(undefined);
  const [sortDirection, setSortDirection] = useState<SortDirection>("none");
  const limit = 20;

  useEffect(() => {
    const fetchStreams = async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        params.set("page", String(page));
        params.set("limit", String(limit));
        if (filters.status)   params.set("status",   filters.status);
        if (filters.search)   params.set("search",   filters.search);
        if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
        if (filters.dateTo)   params.set("dateTo",   filters.dateTo);

        const response = await fetch(`/api/admin/streams?${params.toString()}`, {
          method: "GET",
          headers: { "Content-Type": "application/json" },
        });

        if (!response.ok) throw new Error(`Failed to fetch streams: ${response.statusText}`);

        const data = await response.json();
        setStreams(data.streams || []);
        setTotal(data.pagination?.total || 0);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load streams. Please try again.");
      } finally {
        setLoading(false);
      }
    };

    fetchStreams();
  }, [filters, page]);

  const handleSort = useCallback((key: string, direction: SortDirection) => {
    setSortKey(key);
    setSortDirection(direction);
  }, []);

  const sortedStreams = useMemo(() => {
    if (!sortKey || sortDirection === "none") return streams;
    return [...streams].sort((a, b) => {
      let av: string | number = "";
      let bv: string | number = "";
      if (sortKey === "streamId")    { av = a.streamId;    bv = b.streamId; }
      if (sortKey === "recipient")   { av = a.recipient;   bv = b.recipient; }
      if (sortKey === "totalVested") { av = parseFloat(a.totalVested.replace(/[^0-9.]/g, "")) || 0; bv = parseFloat(b.totalVested.replace(/[^0-9.]/g, "")) || 0; }
      if (sortKey === "claimed")     { av = parseFloat(a.claimed.replace(/[^0-9.]/g, "")) || 0;     bv = parseFloat(b.claimed.replace(/[^0-9.]/g, "")) || 0; }
      if (sortKey === "status")      { av = a.status;      bv = b.status; }
      if (sortKey === "createdAt")   { av = new Date(a.createdAt).getTime(); bv = new Date(b.createdAt).getTime(); }
      if (av < bv) return sortDirection === "ascending" ? -1 : 1;
      if (av > bv) return sortDirection === "ascending" ? 1 : -1;
      return 0;
    });
  }, [streams, sortKey, sortDirection]);

  const columns: DataTableColumn<StreamItem>[] = [
    {
      key: "streamId",
      label: "Stream ID",
      sortable: true,
      cellClassName: "font-mono text-xs text-text-primary",
      render: (s) => <>{s.streamId.slice(0, 8)}&hellip;</>,
    },
    {
      key: "recipient",
      label: "Recipient",
      sortable: true,
      cellClassName: "font-mono text-xs text-text-secondary",
      render: (s) => <>{s.recipient.slice(0, 6)}&hellip;</>,
    },
    {
      key: "totalVested",
      label: "Total Vested",
      sortable: true,
      cellClassName: "text-text-primary font-semibold",
    },
    {
      key: "claimed",
      label: "Claimed",
      sortable: true,
      cellClassName: "text-text-secondary",
    },
    {
      key: "status",
      label: "Status",
      sortable: true,
      render: (s) => (
        <span className="inline-block px-2 py-1 rounded-full text-xs bg-emerald/10 text-emerald capitalize">
          {s.status}
        </span>
      ),
    },
    {
      key: "createdAt",
      label: "Created",
      sortable: true,
      cellClassName: "text-text-secondary text-xs",
      render: (s) => <>{new Date(s.createdAt).toLocaleDateString()}</>,
    },
  ];

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <div className="inline-block animate-spin w-8 h-8 text-gold mb-3">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
              <path d="M12 2a10 10 0 0 1 10 10" />
            </svg>
          </div>
          <p className="text-text-secondary">Loading streams&hellip;</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="rounded-lg bg-status-danger/10 border border-status-danger/30 p-6 text-center">
        <p className="text-status-danger mb-4">{error}</p>
        <button
          onClick={() => window.location.reload()}
          className="px-4 py-2 rounded-full bg-status-danger text-white text-sm font-medium hover:opacity-90 transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-status-danger"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <DataTable
        caption="Admin vested token streams"
        captionHidden
        columns={columns}
        rows={sortedStreams}
        keyExtractor={(s) => s.streamId}
        sortKey={sortKey}
        sortDirection={sortDirection}
        onSort={handleSort}
        resultCount={sortedStreams.length}
        resultNoun="streams"
        scrollLabel="Admin streams table"
        emptyState={
          <span className="text-text-secondary">No streams found matching your filters.</span>
        }
      />

      {/* Pagination */}
      <div className="flex items-center justify-between py-4">
        <p className="text-sm text-text-secondary">
          Showing {streams.length === 0 ? 0 : (page - 1) * limit + 1} to{" "}
          {Math.min(page * limit, total)} of {total} streams
        </p>
        <div className="flex gap-2">
          <button
            onClick={() => setPage(Math.max(1, page - 1))}
            disabled={page === 1}
            aria-label="Previous page"
            className="px-3 py-2 rounded-md border border-border-default text-text-secondary hover:text-text-primary disabled:opacity-40 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
          >
            &larr; Previous
          </button>
          <button
            onClick={() => setPage(page + 1)}
            disabled={page * limit >= total}
            aria-label="Next page"
            className="px-3 py-2 rounded-md border border-border-default text-text-secondary hover:text-text-primary disabled:opacity-40 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
          >
            Next &rarr;
          </button>
        </div>
      </div>
    </div>
  );
}
