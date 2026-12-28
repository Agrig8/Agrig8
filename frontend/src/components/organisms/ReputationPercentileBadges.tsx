"use client";

import React, { useId } from "react";
import type { ReputationCohort } from "@/lib/api/types";

export interface PercentileBand {
  id: string;
  label: string;
  /** Minimum API-provided percentile required to earn this band. */
  minPercentile: number;
}

/**
 * Descending so the highest achieved band wins. Thresholds are inclusive:
 * a percentile of exactly 90 qualifies for the top 10% band.
 */
export const REPUTATION_PERCENTILE_BANDS: readonly PercentileBand[] = [
  { id: "top-10", label: "Top 10%", minPercentile: 90 },
  { id: "top-25", label: "Top 25%", minPercentile: 75 },
  { id: "top-50", label: "Top 50%", minPercentile: 50 },
];

export interface ReputationPercentileBadgesProps {
  /** API-provided cohort comparison data. */
  cohort?: ReputationCohort | null;
  /** Convenience prop when a cohort object is not used. */
  percentile?: number;
  cohortSize?: number;
  averageScore?: number;
  className?: string;
}

function isValidPercentile(value: number | null | undefined): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100
  );
}

export function getEarnedReputationPercentileBands(
  percentile: number,
  bands: readonly PercentileBand[] = REPUTATION_PERCENTILE_BANDS,
): PercentileBand[] {
  if (!isValidPercentile(percentile)) return [];
  return bands.filter((band) => percentile >= band.minPercentile);
}

export function getReputationPercentileBand(
  percentile: number,
  bands: readonly PercentileBand[] = REPUTATION_PERCENTILE_BANDS,
): PercentileBand | null {
  return getEarnedReputationPercentileBands(percentile, bands)[0] ?? null;
}

export function formatPercentileOrdinal(percentile: number): string {
  const rounded = Math.floor(percentile);
  const mod100 = rounded % 100;
  const mod10 = rounded % 10;
  let suffix = "th";
  if (mod100 < 11 || mod100 > 13) {
    if (mod10 === 1) suffix = "st";
    else if (mod10 === 2) suffix = "nd";
    else if (mod10 === 3) suffix = "rd";
  }
  return `${rounded}${suffix} percentile`;
}

export function ReputationPercentileBadges({
  cohort,
  percentile,
  cohortSize,
  averageScore,
  className = "",
}: ReputationPercentileBadgesProps) {
  const headingId = useId();
  const value = cohort ? cohort.percentile : percentile;

  if (!isValidPercentile(value)) return null;

  const band = getReputationPercentileBand(value);
  const resolvedCohortSize = cohort?.cohortSize ?? cohortSize;
  const resolvedAverageScore = cohort?.averageScore ?? averageScore;

  return (
    <section
      data-testid="reputation-percentile-badges"
      aria-labelledby={headingId}
      className={`rounded-lg border border-border-default bg-bg-elevated p-6 ${className}`}
    >
      <div className="mb-4">
        <h2 id={headingId} className="text-xl font-semibold text-text-primary">
          Cohort Standing
        </h2>
        <p className="mt-1 text-sm text-text-secondary">
          How your trust score compares with other traders
        </p>
      </div>

      <ul
        className="flex flex-wrap items-center gap-2"
        aria-label="Reputation percentile badges"
      >
        {band ? (
          <li
            data-testid="percentile-band-badge"
            className="inline-flex items-center rounded-full border border-gold/40 bg-gold-muted px-3 py-1 text-xs font-semibold text-text-primary"
          >
            {band.label}
          </li>
        ) : null}
        <li
          data-testid="percentile-value-badge"
          className="inline-flex items-center rounded-full border border-border-default bg-bg-card px-3 py-1 text-xs font-semibold text-text-primary"
        >
          {formatPercentileOrdinal(value)}
        </li>
      </ul>

      {resolvedCohortSize !== undefined || resolvedAverageScore !== undefined ? (
        <p className="mt-3 text-xs text-text-secondary">
          {resolvedCohortSize !== undefined
            ? `Based on ${resolvedCohortSize.toLocaleString("en-US")} traders in your cohort`
            : null}
          {resolvedCohortSize !== undefined && resolvedAverageScore !== undefined
            ? " · "
            : null}
          {resolvedAverageScore !== undefined
            ? `Cohort average trust score: ${resolvedAverageScore}`
            : null}
        </p>
      ) : null}
    </section>
  );
}
