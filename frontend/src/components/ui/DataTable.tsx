"use client";

/**
 * DataTable — shared accessible table primitive (issue #326)
 *
 * Features:
 * - <caption> for programmatic table description
 * - scope="col" on every header cell
 * - aria-sort state on sortable columns (keyboard + click)
 * - aria-live result-count region that announces on sort/filter changes
 * - Full keyboard operability (Enter/Space toggles sort on focused header)
 * - Generic typed columns so callers keep type safety
 */

import React, { useId, useRef } from "react";

// ─── Types ───────────────────────────────────────────────────────────────────

export type SortDirection = "ascending" | "descending" | "none";

export interface DataTableColumn<TRow> {
  /** Unique key — also used as the sort key when sortable */
  key: string;
  /** Header label rendered inside <th> */
  label: string;
  /** Whether users can sort by this column. Defaults to false. */
  sortable?: boolean;
  /** Custom cell renderer. Receives the row and its index. */
  render?: (row: TRow, rowIndex: number) => React.ReactNode;
  /** Optional extra className for the <td> */
  cellClassName?: string;
  /** Optional extra className for the <th> */
  headerClassName?: string;
}

export interface DataTableProps<TRow> {
  /** Accessible description of the table (rendered as <caption>). Required. */
  caption: string;
  /** Whether to visually hide the caption (still read by screen readers). Defaults to false. */
  captionHidden?: boolean;
  /** Column definitions */
  columns: DataTableColumn<TRow>[];
  /** Row data */
  rows: TRow[];
  /** Key extractor for rows */
  keyExtractor: (row: TRow, index: number) => string;
  /** Currently sorted column key (controlled) */
  sortKey?: string;
  /** Current sort direction (controlled) */
  sortDirection?: SortDirection;
  /** Called when user activates a sortable header */
  onSort?: (key: string, direction: SortDirection) => void;
  /** Shown below the table in an aria-live region */
  resultCount?: number;
  /** Label prefix for the live region, e.g. "streams" → "12 streams" */
  resultNoun?: string;
  /** className applied to the outer wrapper div */
  className?: string;
  /** className applied to the <table> element */
  tableClassName?: string;
  /** Rendered when rows is empty */
  emptyState?: React.ReactNode;
  /** aria-label for the scrollable wrapper when table overflows */
  scrollLabel?: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function nextDirection(
  current: SortDirection,
  key: string,
  activeKey: string | undefined,
): SortDirection {
  if (key !== activeKey || current === "none") return "ascending";
  if (current === "ascending") return "descending";
  return "ascending";
}

// ─── Component ───────────────────────────────────────────────────────────────

export function DataTable<TRow>({
  caption,
  captionHidden = false,
  columns,
  rows,
  keyExtractor,
  sortKey,
  sortDirection = "none",
  onSort,
  resultCount,
  resultNoun = "results",
  className = "",
  tableClassName = "",
  emptyState,
  scrollLabel,
}: DataTableProps<TRow>) {
  const liveId = useId();
  const tableRef = useRef<HTMLTableElement>(null);

  function handleHeaderActivate(col: DataTableColumn<TRow>) {
    if (!col.sortable || !onSort) return;
    const next = nextDirection(sortDirection, col.key, sortKey);
    onSort(col.key, next);
  }

  function handleHeaderKeyDown(
    e: React.KeyboardEvent<HTMLTableCellElement>,
    col: DataTableColumn<TRow>,
  ) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleHeaderActivate(col);
    }
  }

  const displayCount = resultCount ?? rows.length;

  return (
    <div className={`space-y-2 ${className}`}>
      {/* Scrollable wrapper with accessible label for overflow scenarios */}
      <div
        className="overflow-x-auto rounded-lg border border-border-default shadow-elev-1"
        role="region"
        aria-label={scrollLabel ?? caption}
        tabIndex={0}
      >
        <table
          ref={tableRef}
          className={`w-full text-sm ${tableClassName}`}
        >
          {/* Caption — required for screen readers */}
          <caption
            className={
              captionHidden
                ? "sr-only"
                : "caption-top px-4 py-2 text-left text-xs text-text-muted"
            }
          >
            {caption}
          </caption>

          <thead>
            <tr className="border-b border-border-default bg-surface-1">
              {columns.map((col) => {
                const isActive = sortKey === col.key;
                const ariaSortValue: React.AriaAttributes["aria-sort"] =
                  col.sortable
                    ? isActive
                      ? sortDirection === "ascending"
                        ? "ascending"
                        : "descending"
                      : "none"
                    : undefined;

                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={ariaSortValue}
                    tabIndex={col.sortable ? 0 : undefined}
                    onClick={
                      col.sortable
                        ? () => handleHeaderActivate(col)
                        : undefined
                    }
                    onKeyDown={
                      col.sortable
                        ? (e) => handleHeaderKeyDown(e, col)
                        : undefined
                    }
                    className={[
                      "text-left px-4 py-3 text-text-muted font-medium select-none",
                      col.sortable
                        ? "cursor-pointer hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold focus-visible:outline-offset-[-2px] transition-colors"
                        : "",
                      isActive && col.sortable ? "text-text-primary" : "",
                      col.headerClassName ?? "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <span className="inline-flex items-center gap-1">
                      {col.label}
                      {col.sortable && (
                        <SortIcon
                          direction={isActive ? sortDirection : "none"}
                        />
                      )}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody className="divide-y divide-border-default bg-surface-0">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-4 py-12 text-center text-text-muted"
                >
                  {emptyState ?? "No data available."}
                </td>
              </tr>
            ) : (
              rows.map((row, rowIndex) => (
                <tr
                  key={keyExtractor(row, rowIndex)}
                  className={`transition-colors hover:bg-surface-2 ${
                    rowIndex % 2 === 0 ? "bg-surface-0" : "bg-surface-1"
                  }`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-3 ${col.cellClassName ?? ""}`}
                    >
                      {col.render
                        ? col.render(row, rowIndex)
                        : String((row as Record<string, unknown>)[col.key] ?? "")}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* aria-live result count — announced on every sort/filter change */}
      <p
        id={liveId}
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {`${displayCount} ${resultNoun}`}
      </p>
    </div>
  );
}

// ─── SortIcon ────────────────────────────────────────────────────────────────

function SortIcon({ direction }: { direction: SortDirection }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      className="inline-block shrink-0"
    >
      {/* Up chevron — highlights when ascending */}
      <path
        d="M6 2L10 7H2L6 2Z"
        fill={direction === "ascending" ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
        className={direction === "ascending" ? "opacity-100" : "opacity-30"}
      />
      {/* Down chevron — highlights when descending */}
      <path
        d="M6 10L2 5H10L6 10Z"
        fill={direction === "descending" ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
        className={direction === "descending" ? "opacity-100" : "opacity-30"}
      />
    </svg>
  );
}
