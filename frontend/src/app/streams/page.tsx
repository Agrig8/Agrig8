"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Breadcrumb, DataTable, type DataTableColumn } from "@/components/ui";
import { NavButton } from "@/components/ui/Navigation";

export type StreamStatusFilter = "all" | "active" | "paused" | "completed";

export interface StreamTableRow {
  streamId: string;
  recipient: string;
  token: string;
  vestedAmount: number;
  totalAmount: number;
  status: Exclude<StreamStatusFilter, "all">;
  endDate: string;
}

const STREAM_FILTERS: { label: string; value: StreamStatusFilter }[] = [
  { label: "All", value: "all" },
  { label: "Active", value: "active" },
  { label: "Paused", value: "paused" },
  { label: "Completed", value: "completed" },
];

const STREAM_STATUS_STYLES: Record<StreamTableRow["status"], string> = {
  active:
    "text-status-success bg-status-success/10 border border-status-success/20",
  paused:
    "text-status-warning bg-status-warning/10 border border-status-warning/20",
  completed:
    "text-text-secondary bg-surface-2 border border-border-default",
};

const SAMPLE_STREAMS: ReadonlyArray<StreamTableRow> = [
  {
    streamId: "example-stream-123",
    recipient: "GCFX4L7K9N2M8Q3R5T6V7W8X9Y0Z1A2B3C4D5E6F7G8H",
    token: "cNGN",
    vestedAmount: 250000,
    totalAmount: 500000,
    status: "active",
    endDate: "2026-12-31T00:00:00Z",
  },
  {
    streamId: "stream-maize-042",
    recipient: "GB7P9Q2W4E6R8T0Y2U4I6O8P0A2S4D6F8G0H2J4K6L8M",
    token: "USDC",
    vestedAmount: 18000,
    totalAmount: 24000,
    status: "paused",
    endDate: "2026-10-15T00:00:00Z",
  },
  {
    streamId: "stream-cocoa-009",
    recipient: "GD1Z3X5C7V9B1N3M5Q7W9E1R3T5Y7U9I1O3P5A7S9D1F",
    token: "cNGN",
    vestedAmount: 420000,
    totalAmount: 420000,
    status: "completed",
    endDate: "2026-08-01T00:00:00Z",
  },
];

function formatAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function formatDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatNumber(amount: number): string {
  return amount.toLocaleString("en-US");
}

export default function StreamsPage() {
  const [statusFilter, setStatusFilter] = useState<StreamStatusFilter>("all");

  const breadcrumbItems = [
    { label: "Home", path: "/" },
    { label: "Streams" },
  ];

  const filteredStreams = useMemo(() => {
    if (statusFilter === "all") return SAMPLE_STREAMS;
    return SAMPLE_STREAMS.filter((stream) => stream.status === statusFilter);
  }, [statusFilter]);

  const columns = useMemo<DataTableColumn<StreamTableRow>[]>(
    () => [
      {
        id: "streamId",
        header: "Stream ID",
        sortable: true,
        isRowHeader: true,
        sortAccessor: (stream) => stream.streamId,
        cell: (stream) => (
          <Link
            href={`/streams/${stream.streamId}`}
            className="text-gold font-mono hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold rounded"
          >
            {stream.streamId}
          </Link>
        ),
      },
      {
        id: "recipient",
        header: "Recipient",
        sortable: true,
        sortAccessor: (stream) => stream.recipient,
        cell: (stream) => (
          <span className="font-mono text-text-secondary">
            {formatAddress(stream.recipient)}
          </span>
        ),
      },
      {
        id: "vestedAmount",
        header: "Vested / Total",
        sortable: true,
        sortAccessor: (stream) => stream.vestedAmount,
        cell: (stream) => (
          <span className="text-text-primary font-medium">
            {formatNumber(stream.vestedAmount)} / {formatNumber(stream.totalAmount)}{" "}
            <span className="text-text-muted font-normal">{stream.token}</span>
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        sortable: true,
        sortAccessor: (stream) => stream.status,
        cell: (stream) => (
          <span
            className={`px-2 py-0.5 rounded-full text-xs font-medium capitalize ${STREAM_STATUS_STYLES[stream.status]}`}
          >
            {stream.status}
          </span>
        ),
      },
      {
        id: "endDate",
        header: "Unlock Date",
        sortable: true,
        sortAccessor: (stream) => new Date(stream.endDate).getTime(),
        cell: (stream) => (
          <span className="text-text-secondary">{formatDate(stream.endDate)}</span>
        ),
      },
    ],
    [],
  );

  return (
    <section className="min-h-full bg-bg-primary px-6 py-8 lg:px-10">
      <div className="mx-auto max-w-7xl space-y-6">
        {/* Breadcrumb */}
        <Breadcrumb items={breadcrumbItems} />

        {/* Page header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-text-primary">Vested Token Streams</h1>
            <p className="mt-0.5 text-xs text-text-secondary">
              View and manage your vested token streams
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex rounded-lg border border-border-default bg-bg-elevated px-4 py-2 text-sm font-medium text-text-secondary hover:border-border-hover hover:bg-card hover:text-text-primary transition-colors"
          >
            Back to Home
          </Link>
        </div>

        {/* Status filters */}
        <div role="tablist" aria-label="Stream status filters" className="flex flex-wrap items-center gap-2">
          {STREAM_FILTERS.map((filter) => {
            const isActive = statusFilter === filter.value;
            return (
              <NavButton
                key={filter.value}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setStatusFilter(filter.value)}
                isActive={isActive}
              >
                {filter.label}
              </NavButton>
            );
          })}
        </div>

        {/* Accessible sortable streams table */}
        <DataTable
          caption="Vested token payment streams"
          columns={columns}
          data={filteredStreams}
          keyExtractor={(stream) => stream.streamId}
          initialSort={{ columnId: "endDate", direction: "asc" }}
          itemLabel={{ singular: "stream", plural: "streams" }}
          filterSummary={statusFilter === "all" ? undefined : statusFilter}
          emptyState={
            <p className="text-sm text-text-secondary">
              No streams match the selected filter.
            </p>
          }
          testId="streams-data-table"
        />

        {/* Quick access */}
        <div className="rounded-2xl border border-border-default bg-card p-5">
          <p className="text-xs uppercase tracking-[0.22em] text-text-secondary mb-3">
            Quick Access
          </p>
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
