'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AGE_BUCKETS,
  DEFAULT_DISPUTE_FILTERS,
  DISPUTE_CATEGORIES,
  DISPUTE_STATUSES,
  DisputeFilters as DisputeFilterValues,
  AgeBucket,
  DisputeCategory,
  DisputeStatus,
  filtersEqual,
  parseFilterQuery,
  serializeFilterQuery,
} from '@/app/mediator/disputes/filterQuery';

export interface DisputeFiltersProps {
  /**
   * Optional controlled value. When provided, the component will not manage
   * its own filter state and will instead call `onChange` with the next
   * filter values. URL syncing still happens unless `syncToUrl` is false.
   */
  value?: DisputeFilterValues;
  /**
   * Called whenever the filter values change (either from user interaction or
   * from URL changes on navigation). Receives the fully parsed filter values.
   */
  onChange?: (filters: DisputeFilterValues) => void;
  /**
   * When true (default), filter state is mirrored into the URL query string so
   * views are bookmarkable and back-button safe.
   */
  syncToUrl?: boolean;
  /**
   * When true (default), URL updates use `router.replace` so filter tweaks do
   * not flood the history stack. Set to false to push new history entries.
   */
  replaceHistory?: boolean;
  /**
   * Optional extra query params that must be preserved when the URL is
   * updated (for example saved-view identifiers). These are merged with the
   * serialized filter query so saved views and filters never clobber one
   * another.
   */
  preserveParams?: string[];
  className?: string;
}

const STATUS_LABELS: Record<DisputeStatus, string> = {
  all: 'All statuses',
  open: 'Open',
  awaiting_evidence: 'Awaiting evidence',
  under_review: 'Under review',
  resolved: 'Resolved',
  closed: 'Closed',
};

const AGE_LABELS: Record<AgeBucket, string> = {
  all: 'Any age',
  under_48h: 'Under 48h',
  over_48h: 'Over 48h',
};

const CATEGORY_LABELS: Record<DisputeCategory, string> = {
  all: 'All categories',
  payment: 'Payment',
  delivery: 'Delivery',
  quality: 'Quality',
  communication: 'Communication',
  other: 'Other',
};

function isStatus(value: string): value is DisputeStatus {
  return (DISPUTE_STATUSES as readonly string[]).includes(value);
}

function isAgeBucket(value: string): value is AgeBucket {
  return (AGE_BUCKETS as readonly string[]).includes(value);
}

function isCategory(value: string): value is DisputeCategory {
  return (DISPUTE_CATEGORIES as readonly string[]).includes(value);
}

export default function DisputeFilters({
  value,
  onChange,
  syncToUrl = true,
  replaceHistory = true,
  preserveParams = [],
  className,
}: DisputeFiltersProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const urlFilters = useMemo(() => {
    const query = searchParams ? searchParams.toString() : '';
    return parseFilterQuery(query);
  }, [searchParams]);

  const isControlled = value !== undefined;
  const [internalFilters, setInternalFilters] = useState<DisputeFilterValues>(
    () => (isControlled ? value : urlFilters),
  );

  // Keep internal state in sync with URL changes (back/forward navigation,
  // bookmarks, or external links) when uncontrolled.
  useEffect(() => {
    if (isControlled) return;
    setInternalFilters((prev) => (filtersEqual(prev, urlFilters) ? prev : urlFilters));
  }, [isControlled, urlFilters]);

  const currentFilters = isControlled ? value : internalFilters;

  const buildNextUrl = useCallback(
    (next: DisputeFilterValues) => {
      const params = new URLSearchParams(searchParams ? searchParams.toString() : '');

      // Preserve explicitly requested params (e.g. saved view ids) so filters
      // and saved views compose without clobbering each other.
      const preserved = new Map<string, string>();
      for (const key of preserveParams) {
        const existing = params.get(key);
        if (existing !== null) preserved.set(key, existing);
      }

      const serialized = serializeFilterQuery(next);
      const filterParams = new URLSearchParams(serialized);

      // Remove any filter keys that are no longer present in the serialized
      // query so defaults do not linger in the URL.
      for (const key of ['status', 'age', 'category']) {
        params.delete(key);
      }

      filterParams.forEach((v, k) => {
        params.set(k, v);
      });

      preserved.forEach((v, k) => {
        params.set(k, v);
      });

      const query = params.toString();
      return query ? `${pathname}?${query}` : pathname;
    },
    [pathname, preserveParams, searchParams],
  );

  const applyFilters = useCallback(
    (next: DisputeFilterValues) => {
      if (!isControlled) {
        setInternalFilters(next);
      }
      onChange?.(next);

      if (syncToUrl) {
        const url = buildNextUrl(next);
        if (replaceHistory) {
          router.replace(url, { scroll: false });
        } else {
          router.push(url, { scroll: false });
        }
      }
    },
    [buildNextUrl, isControlled, onChange, replaceHistory, router, syncToUrl],
  );

  const handleStatusChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const raw = event.target.value;
      const nextStatus: DisputeStatus = isStatus(raw) ? raw : DEFAULT_DISPUTE_FILTERS.status;
      applyFilters({ ...currentFilters, status: nextStatus });
    },
    [applyFilters, currentFilters],
  );

  const handleAgeChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const raw = event.target.value;
      const nextAge: AgeBucket = isAgeBucket(raw) ? raw : DEFAULT_DISPUTE_FILTERS.age;
      applyFilters({ ...currentFilters, age: nextAge });
    },
    [applyFilters, currentFilters],
  );

  const handleCategoryChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const raw = event.target.value;
      const nextCategory: DisputeCategory = isCategory(raw)
        ? raw
        : DEFAULT_DISPUTE_FILTERS.category;
      applyFilters({ ...currentFilters, category: nextCategory });
    },
    [applyFilters, currentFilters],
  );

  const handleReset = useCallback(() => {
    applyFilters({ ...DEFAULT_DISPUTE_FILTERS });
  }, [applyFilters]);

  const hasActiveFilters =
    currentFilters.status !== DEFAULT_DISPUTE_FILTERS.status ||
    currentFilters.age !== DEFAULT_DISPUTE_FILTERS.age ||
    currentFilters.category !== DEFAULT_DISPUTE_FILTERS.category;

  return (
    <form
      className={className}
      role="search"
      aria-label="Filter disputes"
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="dispute-filter-status"
            className="text-sm font-medium text-gray-700"
          >
            Status
          </label>
          <select
            id="dispute-filter-status"
            name="status"
            value={currentFilters.status}
            onChange={handleStatusChange}
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {DISPUTE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="dispute-filter-age"
            className="text-sm font-medium text-gray-700"
          >
            Age
          </label>
          <select
            id="dispute-filter-age"
            name="age"
            value={currentFilters.age}
            onChange={handleAgeChange}
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {AGE_BUCKETS.map((bucket) => (
              <option key={bucket} value={bucket}>
                {AGE_LABELS[bucket]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="dispute-filter-category"
            className="text-sm font-medium text-gray-700"
          >
            Category
          </label>
          <select
            id="dispute-filter-category"
            name="category"
            value={currentFilters.category}
            onChange={handleCategoryChange}
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {DISPUTE_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {CATEGORY_LABELS[category]}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleReset}
          disabled={!hasActiveFilters}
          className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Reset filters
        </button>
      </div>
    </form>
  );
}