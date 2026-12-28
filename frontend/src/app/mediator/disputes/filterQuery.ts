export type DisputeStatusFilter = 'all' | 'open' | 'under_review' | 'resolved' | 'closed';
export type DisputeAgeFilter = 'all' | 'under_48h' | 'over_48h';
export type DisputeCategoryFilter = 'all' | 'payment' | 'delivery' | 'quality' | 'communication' | 'other';

export interface DisputeFilters {
  status: DisputeStatusFilter;
  age: DisputeAgeFilter;
  category: DisputeCategoryFilter;
}

export const DISPUTE_STATUS_FILTERS: readonly DisputeStatusFilter[] = [
  'all',
  'open',
  'under_review',
  'resolved',
  'closed',
];

export const DISPUTE_AGE_FILTERS: readonly DisputeAgeFilter[] = ['all', 'under_48h', 'over_48h'];

export const DISPUTE_CATEGORY_FILTERS: readonly DisputeCategoryFilter[] = [
  'all',
  'payment',
  'delivery',
  'quality',
  'communication',
  'other',
];

export const DEFAULT_DISPUTE_FILTERS: DisputeFilters = {
  status: 'all',
  age: 'all',
  category: 'all',
};

export const FILTER_QUERY_KEYS = {
  status: 'status',
  age: 'age',
  category: 'category',
} as const;

export const AGE_THRESHOLD_HOURS = 48;

function isStatusFilter(value: string | null): value is DisputeStatusFilter {
  return value !== null && (DISPUTE_STATUS_FILTERS as readonly string[]).includes(value);
}

function isAgeFilter(value: string | null): value is DisputeAgeFilter {
  return value !== null && (DISPUTE_AGE_FILTERS as readonly string[]).includes(value);
}

function isCategoryFilter(value: string | null): value is DisputeCategoryFilter {
  return value !== null && (DISPUTE_CATEGORY_FILTERS as readonly string[]).includes(value);
}

export type FilterQueryInput = URLSearchParams | string | Record<string, string | string[] | undefined | null>;

function toSearchParams(input: FilterQueryInput): URLSearchParams {
  if (input instanceof URLSearchParams) {
    return input;
  }
  if (typeof input === 'string') {
    return new URLSearchParams(input.startsWith('?') ? input.slice(1) : input);
  }
  const params = new URLSearchParams();
  for (const [key, raw] of Object.entries(input)) {
    if (raw === undefined || raw === null) continue;
    if (Array.isArray(raw)) {
      if (raw.length > 0) params.set(key, raw[0]);
    } else {
      params.set(key, raw);
    }
  }
  return params;
}

/**
 * Parse filter values from a query string, URLSearchParams, or Next.js searchParams object.
 * Missing or invalid values fall back to defaults.
 */
export function parseDisputeFilters(input: FilterQueryInput): DisputeFilters {
  const params = toSearchParams(input);

  const rawStatus = params.get(FILTER_QUERY_KEYS.status);
  const rawAge = params.get(FILTER_QUERY_KEYS.age);
  const rawCategory = params.get(FILTER_QUERY_KEYS.category);

  return {
    status: isStatusFilter(rawStatus) ? rawStatus : DEFAULT_DISPUTE_FILTERS.status,
    age: isAgeFilter(rawAge) ? rawAge : DEFAULT_DISPUTE_FILTERS.age,
    category: isCategoryFilter(rawCategory) ? rawCategory : DEFAULT_DISPUTE_FILTERS.category,
  };
}

/**
 * Serialize filters into a URLSearchParams instance. Default values are omitted
 * so URLs stay clean and round-trip to the same filter shape.
 */
export function serializeDisputeFilters(filters: Partial<DisputeFilters>): URLSearchParams {
  const params = new URLSearchParams();
  const status = filters.status ?? DEFAULT_DISPUTE_FILTERS.status;
  const age = filters.age ?? DEFAULT_DISPUTE_FILTERS.age;
  const category = filters.category ?? DEFAULT_DISPUTE_FILTERS.category;

  if (status !== DEFAULT_DISPUTE_FILTERS.status && isStatusFilter(status)) {
    params.set(FILTER_QUERY_KEYS.status, status);
  }
  if (age !== DEFAULT_DISPUTE_FILTERS.age && isAgeFilter(age)) {
    params.set(FILTER_QUERY_KEYS.age, age);
  }
  if (category !== DEFAULT_DISPUTE_FILTERS.category && isCategoryFilter(category)) {
    params.set(FILTER_QUERY_KEYS.category, category);
  }

  return params;
}

/**
 * Serialize filters to a query string without a leading "?".
 */
export function serializeDisputeFiltersToString(filters: Partial<DisputeFilters>): string {
  return serializeDisputeFilters(filters).toString();
}

/**
 * Merge filter values into an existing query string, preserving unrelated params
 * (such as saved-view identifiers) so saved views and URL filters compose.
 */
export function mergeFiltersIntoQuery(
  existingQuery: FilterQueryInput,
  filters: Partial<DisputeFilters>,
): string {
  const params = toSearchParams(existingQuery);
  const serialized = serializeDisputeFilters(filters);

  for (const key of Object.values(FILTER_QUERY_KEYS)) {
    params.delete(key);
  }
  serialized.forEach((value, key) => {
    params.set(key, value);
  });

  return params.toString();
}

export function areFiltersEqual(a: DisputeFilters, b: DisputeFilters): boolean {
  return a.status === b.status && a.age === b.age && a.category === b.category;
}

export function hasActiveFilters(filters: DisputeFilters): boolean {
  return !areFiltersEqual(filters, DEFAULT_DISPUTE_FILTERS);
}

export interface DisputeFilterable {
  status?: string | null;
  category?: string | null;
  createdAt?: string | Date | null;
  deadline?: string | Date | null;
  tradeDeadline?: string | Date | null;
}

function toDate(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Determine whether a dispute is under or over the 48h age threshold relative
 * to its trade deadline. Returns null when no usable deadline is available.
 */
export function getDisputeAgeBucket(
  dispute: DisputeFilterable,
  now: Date = new Date(),
): DisputeAgeFilter | null {
  const deadline = toDate(dispute.tradeDeadline ?? dispute.deadline);
  if (!deadline) return null;

  const elapsedHours = (now.getTime() - deadline.getTime()) / (1000 * 60 * 60);
  return elapsedHours < AGE_THRESHOLD_HOURS ? 'under_48h' : 'over_48h';
}

export function matchesDisputeFilters(
  dispute: DisputeFilterable,
  filters: DisputeFilters,
  now: Date = new Date(),
): boolean {
  if (filters.status !== 'all') {
    const status = (dispute.status ?? '').toLowerCase();
    if (status !== filters.status) return false;
  }

  if (filters.category !== 'all') {
    const category = (dispute.category ?? '').toLowerCase();
    if (category !== filters.category) return false;
  }

  if (filters.age !== 'all') {
    const bucket = getDisputeAgeBucket(dispute, now);
    if (bucket !== filters.age) return false;
  }

  return true;
}

export function filterDisputes<T extends DisputeFilterable>(
  disputes: readonly T[],
  filters: DisputeFilters,
  now: Date = new Date(),
): T[] {
  return disputes.filter((dispute) => matchesDisputeFilters(dispute, filters, now));
}