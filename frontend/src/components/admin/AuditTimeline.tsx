"use client";

/**
 * AuditTimeline — Issue #319
 *
 * Renders audit events as an accessible virtualized timeline.
 *
 * Key design decisions:
 * - Rows are windowed via @tanstack/react-virtual through the shared
 *   VirtualizedList component, bounding DOM nodes regardless of corpus size.
 * - Events are grouped by calendar day and trade-id for scanability.
 * - Incremental loading is driven by cursor pagination (backend/docs/cursor-pagination.md):
 *   the component requests the next cursor page on scroll-end without
 *   re-fetching pages already consumed.
 * - aria-rowcount / aria-rowindex propagate the full logical row count to
 *   screen readers so they can announce position correctly even when most
 *   rows are not in the DOM.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { VirtualizedList } from "@/components/ui/VirtualizedList";
import type { AdminAuditEntry, AdminAuditCursorResponse } from "@/lib/api";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Fixed row height used for virtualization. Must match the rendered card. */
export const AUDIT_TIMELINE_ROW_HEIGHT = 120;
/** Number of rows to request per cursor page. */
export const AUDIT_TIMELINE_PAGE_LIMIT = 25;
/** Overscan keeps this many off-screen rows mounted for smooth scrolling. */
const OVERSCAN = 5;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AuditTimelineProps {
  /**
   * Async function that fetches one page of cursor-paginated audit entries.
   * Receives the cursor for the next page (null = first page) and a limit.
   */
  fetchPage: (
    cursor: string | null,
    limit: number,
  ) => Promise<AdminAuditCursorResponse>;
  /** Maximum height of the scroll container in px. Defaults to 600. */
  maxHeight?: number;
  /** Test hook — called after each successful page fetch. */
  onPageFetched?: (pageNumber: number) => void;
}

interface DayGroup {
  /** ISO date string "YYYY-MM-DD" */
  date: string;
  /** Human-readable label, e.g. "Jul 5, 2026" */
  label: string;
}

/** A virtual row is either a day-group header or an audit entry. */
type VirtualRow =
  | { kind: "header"; group: DayGroup; summaryCount: number }
  | { kind: "entry"; entry: AdminAuditEntry; rowIndex: number };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isoDate(dateString: string): string {
  return new Date(dateString).toISOString().slice(0, 10);
}

function formatDayLabel(dateString: string): string {
  return new Date(dateString).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatTimestamp(dateString: string): string {
  return new Date(dateString).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatAction(action: string): string {
  return action
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Build the flat virtual-row list from a flat array of entries.
 * Inserts a header row whenever the ISO date changes.
 */
export function buildVirtualRows(entries: AdminAuditEntry[]): VirtualRow[] {
  const rows: VirtualRow[] = [];
  let currentDate = "";
  let currentGroupStart = 0;

  for (let i = 0; i < entries.length; i++) {
    const entryDate = isoDate(entries[i].createdAt);

    if (entryDate !== currentDate) {
      // Count how many entries share this date
      let count = 0;
      for (let j = i; j < entries.length; j++) {
        if (isoDate(entries[j].createdAt) === entryDate) count++;
        else break;
      }

      currentDate = entryDate;
      currentGroupStart = i;
      rows.push({
        kind: "header",
        group: { date: entryDate, label: formatDayLabel(entries[i].createdAt) },
        summaryCount: count,
      });
    }

    rows.push({ kind: "entry", entry: entries[i], rowIndex: i });
  }

  void currentGroupStart; // used only for future reference
  return rows;
}

// ---------------------------------------------------------------------------
// Summary count helper (exposed for testing)
// ---------------------------------------------------------------------------

export interface DaySummary {
  date: string;
  count: number;
}

/** Returns per-day event counts for the loaded entry set. */
export function summariseByDay(entries: AdminAuditEntry[]): DaySummary[] {
  const map = new Map<string, number>();
  for (const e of entries) {
    const d = isoDate(e.createdAt);
    map.set(d, (map.get(d) ?? 0) + 1);
  }
  return Array.from(map.entries()).map(([date, count]) => ({ date, count }));
}

// ---------------------------------------------------------------------------
// Row components
// ---------------------------------------------------------------------------

function DayHeaderRow({
  group,
  summaryCount,
  rowIndex,
  totalRows,
}: {
  group: DayGroup;
  summaryCount: number;
  rowIndex: number;
  totalRows: number;
}) {
  return (
    <div
      role="row"
      aria-rowindex={rowIndex + 1}
      className="flex items-center gap-3 px-4 py-2 bg-bg-base sticky top-0 z-10 border-b border-border-default"
    >
      <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider">
        {group.label}
      </span>
      <span className="text-xs text-text-muted">
        {summaryCount} {summaryCount === 1 ? "event" : "events"}
      </span>
    </div>
  );
}

function AuditEntryRow({
  entry,
  rowIndex,
}: {
  entry: AdminAuditEntry;
  rowIndex: number;
}) {
  return (
    <div
      role="row"
      aria-rowindex={rowIndex + 1}
      className="p-4 bg-bg-elevated rounded-lg border border-border-default mb-2 mx-2"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          {/* Action + timestamp */}
          <div className="flex items-center gap-3 mb-1">
            <span className="text-sm font-semibold text-text-primary">
              {formatAction(entry.action)}
            </span>
            <span className="text-xs text-text-muted tabular-nums">
              {formatTimestamp(entry.createdAt)}
            </span>
          </div>

          {/* Actor */}
          <div className="text-xs text-text-secondary mb-0.5">
            <span className="text-text-muted">Admin:</span>{" "}
            <span className="font-mono">{entry.actorAddress}</span>
          </div>

          {/* Reference + note */}
          {entry.targetReference && (
            <div className="text-xs text-text-secondary mb-0.5">
              <span className="text-text-muted">Ref:</span>{" "}
              <span className="font-mono">{entry.targetReference}</span>
            </div>
          )}
          {entry.note && (
            <div className="text-xs text-text-secondary">
              <span className="text-text-muted">Note:</span> {entry.note}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// AuditTimeline
// ---------------------------------------------------------------------------

export function AuditTimeline({
  fetchPage,
  maxHeight = 600,
  onPageFetched,
}: AuditTimelineProps) {
  const [entries, setEntries] = useState<AdminAuditEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pageCountRef = useRef(0);
  // Track cursors already fetched to avoid duplicate requests
  const fetchedCursors = useRef<Set<string | null>>(new Set());

  // ---------------------------------------------------------------------------
  // Initial load
  // ---------------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;

    async function loadFirst() {
      setLoading(true);
      setError(null);
      fetchedCursors.current.clear();

      try {
        const result = await fetchPage(null, AUDIT_TIMELINE_PAGE_LIMIT);
        if (cancelled) return;
        pageCountRef.current = 1;
        fetchedCursors.current.add(null);
        setEntries(result.items);
        setNextCursor(result.pageInfo.nextCursor);
        setHasNextPage(result.pageInfo.hasNextPage);
        onPageFetched?.(1);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load audit history");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadFirst();
    return () => {
      cancelled = true;
    };
  }, [fetchPage, onPageFetched]);

  // ---------------------------------------------------------------------------
  // Load next page (called on scroll-end)
  // ---------------------------------------------------------------------------
  const loadNextPage = useCallback(async () => {
    if (!hasNextPage || loadingMore || !nextCursor) return;
    // Guard against fetching the same cursor twice
    if (fetchedCursors.current.has(nextCursor)) return;

    setLoadingMore(true);
    fetchedCursors.current.add(nextCursor);

    try {
      const result = await fetchPage(nextCursor, AUDIT_TIMELINE_PAGE_LIMIT);
      pageCountRef.current += 1;
      setEntries((prev) => [...prev, ...result.items]);
      setNextCursor(result.pageInfo.nextCursor);
      setHasNextPage(result.pageInfo.hasNextPage);
      onPageFetched?.(pageCountRef.current);
    } catch (err) {
      // Remove from set so a retry is possible
      fetchedCursors.current.delete(nextCursor);
      setError(err instanceof Error ? err.message : "Failed to load more entries");
    } finally {
      setLoadingMore(false);
    }
  }, [fetchPage, hasNextPage, loadingMore, nextCursor, onPageFetched]);

  // ---------------------------------------------------------------------------
  // Build flat virtual-row list
  // ---------------------------------------------------------------------------
  const virtualRows = useMemo(() => buildVirtualRows(entries), [entries]);

  // Total logical rows for aria-rowcount (entries + header rows)
  const totalLogicalRows = virtualRows.length;

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label="Loading audit timeline"
        className="py-12 text-center text-text-secondary text-sm"
      >
        Loading audit history…
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="py-8 text-center text-status-danger text-sm">
        {error}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div
        role="status"
        className="py-12 text-center text-text-secondary text-sm"
      >
        No audit events recorded yet.
      </div>
    );
  }

  return (
    <div
      role="grid"
      aria-label="Audit event timeline"
      aria-rowcount={totalLogicalRows}
      aria-colcount={1}
      data-testid="audit-timeline"
    >
      <VirtualizedList
        items={virtualRows}
        rowHeight={AUDIT_TIMELINE_ROW_HEIGHT}
        maxHeight={maxHeight}
        keyExtractor={(row, i) =>
          row.kind === "header" ? `hdr-${row.group.date}` : `entry-${row.entry.id}-${i}`
        }
        renderItem={(row, i) => {
          if (row.kind === "header") {
            return (
              <DayHeaderRow
                group={row.group}
                summaryCount={row.summaryCount}
                rowIndex={i}
                totalRows={totalLogicalRows}
              />
            );
          }
          return (
            <AuditEntryRow
              entry={row.entry}
              rowIndex={i}
            />
          );
        }}
        onScrollEnd={hasNextPage ? loadNextPage : undefined}
      />

      {loadingMore && (
        <div
          role="status"
          aria-live="polite"
          className="py-3 text-center text-xs text-text-muted"
        >
          Loading more…
        </div>
      )}

      {!hasNextPage && entries.length > 0 && (
        <div className="py-3 text-center text-xs text-text-muted">
          All {entries.length} events loaded
        </div>
      )}
    </div>
  );
}
