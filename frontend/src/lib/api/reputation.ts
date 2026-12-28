import { createQueryString, request } from "./client";
import type {
  ReputationCohort,
  ReputationHistoryPoint,
  ReputationResponse,
} from "./types";

export interface ReputationHistoryQuery {
  from?: string;
  to?: string;
  cursor?: number;
  limit?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function normalizeHistoryPoint(value: unknown): ReputationHistoryPoint | null {
  if (!isRecord(value)) return null;

  const score =
    readFiniteNumber(value.score) ??
    readFiniteNumber(value.trustScore) ??
    readFiniteNumber(value.value);
  const recordedAt =
    readString(value.recordedAt) ??
    readString(value.createdAt) ??
    readString(value.timestamp);

  if (score === null || recordedAt === null) return null;

  return { score, recordedAt };
}

/**
 * Normalizes the reputation history payloads accepted by the API (the
 * paginated snapshot shape and the simple `{ history }` / array shapes) into a
 * single series shape for the chart.
 */
export function normalizeReputationHistory(payload: unknown): ReputationHistoryPoint[] {
  let rawPoints: unknown = payload;

  if (Array.isArray(payload)) {
    rawPoints = payload;
  } else if (isRecord(payload)) {
    if (Array.isArray(payload.history)) {
      rawPoints = payload.history;
    } else if (Array.isArray(payload.data)) {
      rawPoints = payload.data;
    } else if (Array.isArray(payload.scoreHistory)) {
      rawPoints = payload.scoreHistory;
    } else {
      rawPoints = [];
    }
  }

  if (!Array.isArray(rawPoints)) return [];

  return rawPoints
    .map(normalizeHistoryPoint)
    .filter((point): point is ReputationHistoryPoint => point !== null);
}

/**
 * Normalizes API-provided cohort metadata. Returns `null` when the API did not
 * supply a valid percentile so the UI never invents a percentile locally.
 */
export function normalizeReputationCohort(payload: unknown): ReputationCohort | null {
  const source = isRecord(payload) && isRecord(payload.cohort) ? payload.cohort : payload;
  if (!isRecord(source)) return null;

  const percentile =
    readFiniteNumber(source.percentile) ??
    readFiniteNumber(source.percentileRank) ??
    readFiniteNumber(source.cohortPercentile);
  if (percentile === null) return null;

  const cohortSize =
    readFiniteNumber(source.cohortSize) ??
    readFiniteNumber(source.size) ??
    readFiniteNumber(source.totalTraders) ??
    undefined;
  const averageScore =
    readFiniteNumber(source.averageScore) ??
    readFiniteNumber(source.avgScore) ??
    undefined;

  return { percentile, cohortSize, averageScore };
}

async function fetchReputationHistory(
  address: string,
  query: ReputationHistoryQuery = {},
  token?: string | null,
): Promise<ReputationHistoryPoint[]> {
  const qs = createQueryString({
    from: query.from,
    to: query.to,
    cursor: query.cursor,
    limit: query.limit,
  });
  const response = await request<unknown>(
    `/users/${encodeURIComponent(address)}/history${qs}`,
    token ? { token } : undefined,
  );
  return normalizeReputationHistory(response);
}

export const reputationApi = {
  getMyReputation: (token: string) =>
    request<ReputationResponse>("/users/me/reputation", { token }),

  getUserReputation: (address: string) =>
    request<ReputationResponse>(`/users/${address}/reputation`),

  getReputationHistory: (
    address: string,
    query?: ReputationHistoryQuery,
    token?: string | null,
  ) => fetchReputationHistory(address, query, token),

  /**
   * Fetches the signed-in user's score history. When the wallet address is
   * known we use the public `/users/:address/history` snapshots endpoint; the
   * `/users/me/reputation/history` alias is used as a fallback otherwise.
   */
  getMyReputationHistory: async (
    token: string,
    address?: string | null,
  ): Promise<ReputationHistoryPoint[]> => {
    if (address) {
      return fetchReputationHistory(address, { limit: 100 }, token);
    }
    const response = await request<unknown>("/users/me/reputation/history", { token });
    return normalizeReputationHistory(response);
  },
};
