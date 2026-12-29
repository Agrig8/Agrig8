"use client";

import { useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { Breadcrumb } from "@/components/ui";
import { DataTable, DataTableColumn, SortDirection } from "@/components/ui/DataTable";

// ── Types ────────────────────────────────────────────────────────────────────

interface StreamRow {
  streamId: string;
  recipient: string;
  totalVested: string;
  claimed: string;
  status: string;
  createdAt: string;
}

// ── Static placeholder data (replaced by real API once endpoint ships) ───────

const PLACEHOLDER_STREAMS: StreamRow[] = [
  {
    streamId: "stream-001-agrig8",
    recipient: "0xAbCdEf1234567890AbCdEf1234567890AbCdEf12",
    totalVested: "10,000 cNGN",
    claimed: "2,500 cNGN",
    status: "active",
    createdAt: "2026-10-01T08:00:00Z",
  },
  {
    streamId: "stream-002-agrig8",
    recipient: "0x9876FeDcBa9876FeDcBa9876FeDcBa9876FeDcBa",
    totalVested: "50,000 cNGN",
    claimed: "50,000 cNGN",
    status: "completed",
    createdAt: "2026-09-15T12:30:00Z",
  },
  {
    streamId: "stream-003-agrig8",
    recipient: "0x1111222233334444555566667777888899990000",
    totalVested: "5,000 cNGN",
    claimed: "0 cNGN",
    status: "pending",
    createdAt: "2026-11-01T09:00:00Z",
  },
];

const STATUS_STYLES: Record<string, string> = {
  active:    "bg-emerald/10 text-emerald border border-emerald/30",
  completed: "bg-status-info/10 text-status-info border border-status-info/30",
  pending:   "bg-status-warning/10 text-status-warning border border-status-warning/30",
  cancelled: "bg-status-danger/10 text-status-danger border border-status-danger/30",
};

function formatDate(ds: string) {
  return new Date(ds).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
}

function truncateAddress(addr: string) {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}\u2026${addr.slice(-4)}`;
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function StreamsPage() {
  const breadcrumbItems = [
    { label: "Home", path: "/" },
    { label: "Streams" },
  ];

  const [sortKey, setSortKey] = useState<string | undefined>(undefined);
  const [sortDirection, setSortDirection] = useState<SortDirection>("none");

  const handleSort = useCallback((key: string, direction: SortDirection) => {
    setSortKey(key);
    setSortDirection(direction);
  }, []);

  const sortedStreams = useMemo(() => {
    if (!sortKey || sortDirection === "none") return PLACEHOLDER_STREAMS;
    return [...PLACEHOLDER_STREAMS].sort((a, b) => {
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
  }, [sortKey, sortDirection]);

  const columns: DataTableColumn<StreamRow>[] = [
    {
      key: "streamId",
      label: "Stream ID",
      sortable: true,
      cellClassName: "font-mono text-xs text-text-primary",
      render: (row) => (
        <Link
          href={`/streams/${row.streamId}`}
          className="text-gold hover:underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold focus-visible:outline-offset-2 rounded"
        >
          {row.streamId.slice(0, 12)}&hellip;
        </Link>
      ),
    },
    {
      key: "recipient",
      label: "Recipient",
      sortable: true,
      cellClassName: "font-mono text-xs text-text-secondary",
      render: (row) => <>{truncateAddress(row.recipient)}</>,
    },
    {
      key: "totalVested",
      label: "Total Vested",
      sortable: true,
      cellClassName: "text-text-primary font-semibold",
      render: (row) => <>{row.totalVested}</>,
    },
    {
      key: "claimed",
      label: "Claimed",
      sortable: true,
      cellClassName: "text-text-secondary",
      render: (row) => <>{row.claimed}</>,
    },
    {
      key: "status",
      label: "Status",
      sortable: true,
      render: (row) => (
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium capitalize ${STATUS_STYLES[row.status] ?? "text-text-muted"}`}>
          <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-current" />
          {row.status}
        </span>
      ),
    },
    {
      key: "createdAt",
      label: "Created",
      sortable: true,
      cellClassName: "text-text-secondary text-xs",
      render: (row) => <>{formatDate(row.createdAt)}</>,
    },
  ];

  return (
    <section className="min-h-full bg-bg-primary px-6 py-8 lg:px-10">
      <div className="mx-auto max-w-7xl space-y-6">
        <Breadcrumb items={breadcrumbItems} />

        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-text-primary">Vested Token Streams</h1>
            <p className="mt-0.5 text-xs text-text-secondary">
              View and manage your vested token streams
            </p>
          </div>
        </div>

        {/* Accessible streams table */}
        <DataTable
          caption="Vested token streams"
          captionHidden
          columns={columns}
          rows={sortedStreams}
          keyExtractor={(row) => row.streamId}
          sortKey={sortKey}
          sortDirection={sortDirection}
          onSort={handleSort}
          resultCount={sortedStreams.length}
          resultNoun="streams"
          scrollLabel="Vested token streams table"
          emptyState={
            <span className="text-text-muted">No streams available. Check back once streaming is live.</span>
          }
        />

        {/* Quick access */}
        <div className="rounded-2xl border border-border-default bg-card p-5">
          <p className="text-xs uppercase tracking-[0.22em] text-text-secondary mb-3">Quick Access</p>
          <p className="text-sm text-text-muted mb-4">
            To view a specific stream, navigate to:{" "}
            <code className="rounded bg-bg-elevated px-2 py-1 text-xs text-text-primary font-mono">
              /streams/[streamId]
            </code>
          </p>
          <div className="flex gap-3">
            <Link
              href="/streams/example-stream-123"
              className="rounded-lg border border-border-default bg-bg-elevated px-4 py-2 text-sm font-medium text-text-secondary hover:border-border-hover hover:bg-card hover:text-text-primary transition-colors"
            >
              View Example Stream
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
