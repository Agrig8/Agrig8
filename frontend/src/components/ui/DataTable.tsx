"use client";

import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

export type SortDirection = "asc" | "desc";

export interface SortState {
  columnId: string;
  direction: SortDirection;
}

export type SortableValue = string | number | Date | null | undefined;

export interface DataTableColumn<T> {
  /** Unique column identifier used for React keys and sort state. */
  id: string;
  /** Visible column header text. */
  header: string;
  /** Renders the cell content for a given row. */
  cell: (row: T, index: number) => React.ReactNode;
  /** Whether the column supports keyboard-operable sorting. */
  sortable?: boolean;
  /** Value extractor used by the default comparator when sorting. */
  sortAccessor?: (row: T) => SortableValue;
  /** Optional custom comparator overriding `sortAccessor`. */
  sortFn?: (a: T, b: T) => number;
  /** Renders the cell as `<th scope="row">` to announce row identity. */
  isRowHeader?: boolean;
  /** Additional classes applied to the `<th>` header cell. */
  headerClassName?: string;
  /** Additional classes applied to each body cell. */
  cellClassName?: string;
}

export interface DataTableProps<T> {
  /** Accessible table caption describing the dataset. */
  caption: string;
  /** Whether to visually hide the caption while keeping it available to screen readers. Defaults to true. */
  captionHidden?: boolean;
  /** Column definitions. */
  columns: ReadonlyArray<DataTableColumn<T>>;
  /** Row data to display. */
  data: ReadonlyArray<T>;
  /** Stable key extractor for each row. */
  keyExtractor: (row: T, index: number) => string;
  /** Initial uncontrolled sort state. */
  initialSort?: SortState | null;
  /** Controlled sort state (pair with `onSortChange`). */
  sort?: SortState | null;
  /** Callback fired when the user toggles a sortable column header. */
  onSortChange?: (nextSort: SortState) => void;
  /** Singular/plural noun used in live-region result announcements. */
  itemLabel?: { singular: string; plural: string };
  /** Optional description of active filters included in live-region announcements. */
  filterSummary?: string;
  /** Rendered inside the table body when `data` is empty. */
  emptyState?: React.ReactNode;
  /** Additional classes applied to the outer container. */
  className?: string;
  /** Additional classes applied to the `<table>` element. */
  tableClassName?: string;
  /** Optional `data-testid` for the outer wrapper. */
  testId?: string;
}

function compareValues(a: SortableValue, b: SortableValue): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;

  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }

  if (a instanceof Date && b instanceof Date) {
    return a.getTime() - b.getTime();
  }

  return String(a).localeCompare(String(b), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

/**
 * Shared accessible data table primitive.
 *
 * Provides semantic `<caption>`, `<th scope="col">` headers, optional
 * `<th scope="row">` row headers, WAI-ARIA `aria-sort` state, keyboard-operable
 * sort buttons (Enter/Space/Click), and an `aria-live="polite"` status region
 * that announces result counts and sort/filter updates to assistive technology.
 */
export function DataTable<T>({
  caption,
  captionHidden = true,
  columns,
  data,
  keyExtractor,
  initialSort = null,
  sort: controlledSort,
  onSortChange,
  itemLabel = { singular: "result", plural: "results" },
  filterSummary,
  emptyState,
  className = "",
  tableClassName = "",
  testId,
}: DataTableProps<T>) {
  const [uncontrolledSort, setUncontrolledSort] = useState<SortState | null>(
    initialSort,
  );

  const isControlled = controlledSort !== undefined;
  const activeSort = isControlled ? controlledSort : uncontrolledSort;

  const activeSortColumn = useMemo(
    () =>
      activeSort
        ? columns.find((col) => col.id === activeSort.columnId && col.sortable)
        : undefined,
    [activeSort, columns],
  );

  const sortedData = useMemo(() => {
    if (!activeSort || !activeSortColumn) {
      return data;
    }

    const directionMultiplier = activeSort.direction === "asc" ? 1 : -1;

    return [...data].sort((rowA, rowB) => {
      if (activeSortColumn.sortFn) {
        return activeSortColumn.sortFn(rowA, rowB) * directionMultiplier;
      }
      if (activeSortColumn.sortAccessor) {
        return (
          compareValues(
            activeSortColumn.sortAccessor(rowA),
            activeSortColumn.sortAccessor(rowB),
          ) * directionMultiplier
        );
      }
      return 0;
    });
  }, [data, activeSort, activeSortColumn]);

  function handleSortToggle(columnId: string) {
    const nextDirection: SortDirection =
      activeSort?.columnId === columnId && activeSort.direction === "asc"
        ? "desc"
        : "asc";
    const nextSort: SortState = { columnId, direction: nextDirection };

    if (!isControlled) {
      setUncontrolledSort(nextSort);
    }
    onSortChange?.(nextSort);
  }

  const countNoun =
    sortedData.length === 1 ? itemLabel.singular : itemLabel.plural;
  const filterPart = filterSummary ? ` (filtered by ${filterSummary})` : "";
  const sortPart =
    activeSort && activeSortColumn
      ? `, sorted by ${activeSortColumn.header} ${activeSort.direction === "asc" ? "ascending" : "descending"}`
      : "";
  const liveAnnouncement = `Showing ${sortedData.length} ${countNoun}${filterPart}${sortPart}.`;

  return (
    <div
      className={`rounded-lg border border-border-default overflow-x-auto shadow-elev-1 ${className}`.trim()}
      data-testid={testId}
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="data-table-status"
      >
        {liveAnnouncement}
      </div>

      <table className={`w-full text-sm border-collapse ${tableClassName}`.trim()}>
        <caption
          className={
            captionHidden
              ? "sr-only"
              : "px-4 py-3 text-left text-sm font-semibold text-text-primary border-b border-border-default bg-surface-1"
          }
        >
          {caption}
        </caption>
        <thead>
          <tr className="border-b border-border-default bg-surface-1">
            {columns.map((column) => {
              const isSorted =
                Boolean(column.sortable) && activeSort?.columnId === column.id;
              const ariaSort: "ascending" | "descending" | "none" | undefined =
                column.sortable
                  ? isSorted
                    ? activeSort?.direction === "asc"
                      ? "ascending"
                      : "descending"
                    : "none"
                  : undefined;

              return (
                <th
                  key={column.id}
                  scope="col"
                  aria-sort={ariaSort}
                  className={`text-left px-4 py-3 text-text-muted font-medium whitespace-nowrap ${column.headerClassName ?? ""}`.trim()}
                >
                  {column.sortable ? (
                    <button
                      type="button"
                      onClick={() => handleSortToggle(column.id)}
                      className="inline-flex items-center gap-1.5 rounded text-left font-medium text-text-muted hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-surface-1 transition-colors"
                    >
                      <span>{column.header}</span>
                      {isSorted && activeSort?.direction === "asc" ? (
                        <ArrowUp aria-hidden="true" className="h-3.5 w-3.5 text-gold" />
                      ) : isSorted && activeSort?.direction === "desc" ? (
                        <ArrowDown aria-hidden="true" className="h-3.5 w-3.5 text-gold" />
                      ) : (
                        <ArrowUpDown aria-hidden="true" className="h-3.5 w-3.5 opacity-60" />
                      )}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-default">
          {sortedData.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length}
                className="px-4 py-8 text-center text-text-secondary bg-surface-0"
              >
                {emptyState ?? `No ${itemLabel.plural} found.`}
              </td>
            </tr>
          ) : (
            sortedData.map((row, rowIndex) => (
              <tr
                key={keyExtractor(row, rowIndex)}
                className={`hover:bg-surface-2 transition-colors ${
                  rowIndex % 2 === 0 ? "bg-surface-0" : "bg-surface-1"
                }`}
              >
                {columns.map((column) =>
                  column.isRowHeader ? (
                    <th
                      key={column.id}
                      scope="row"
                      className={`px-4 py-3 text-left font-normal ${column.cellClassName ?? ""}`.trim()}
                    >
                      {column.cell(row, rowIndex)}
                    </th>
                  ) : (
                    <td
                      key={column.id}
                      className={`px-4 py-3 ${column.cellClassName ?? ""}`.trim()}
                    >
                      {column.cell(row, rowIndex)}
                    </td>
                  ),
                )}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
