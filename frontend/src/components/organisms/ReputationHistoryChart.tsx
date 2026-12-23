"use client";

import React, { useId } from "react";
import type { ReputationHistoryPoint } from "@/lib/api/types";

export interface ReputationHistoryChartProps {
  /** Score snapshots supplied by the reputation API. */
  points: ReputationHistoryPoint[];
  className?: string;
  title?: string;
}

const VIEW_WIDTH = 560;
const VIEW_HEIGHT = 220;
const PADDING = { top: 16, right: 20, bottom: 34, left: 44 };
const SCORE_MIN = 0;
const SCORE_MAX = 100;
const Y_TICKS = [100, 50, 0];

function clampScore(score: number): number {
  if (!Number.isFinite(score)) return SCORE_MIN;
  return Math.min(SCORE_MAX, Math.max(SCORE_MIN, score));
}

function parseTimestamp(iso: string): number {
  const time = new Date(iso).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function formatAxisDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatFullDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/** Sorts a copy of the series oldest-first without mutating the input. */
export function sortReputationHistory(
  points: ReputationHistoryPoint[],
): ReputationHistoryPoint[] {
  return [...points].sort(
    (a, b) => parseTimestamp(a.recordedAt) - parseTimestamp(b.recordedAt),
  );
}

export function summarizeReputationHistory(
  points: ReputationHistoryPoint[],
): string {
  if (points.length === 0) return "No reputation score history yet.";
  const first = points[0].score;
  const latest = points[points.length - 1].score;
  if (points.length === 1) {
    return `Current trust score is ${latest}, based on 1 recorded snapshot.`;
  }
  const delta = latest - first;
  const trend =
    delta > 0
      ? `up ${delta} point${delta === 1 ? "" : "s"}`
      : delta < 0
        ? `down ${Math.abs(delta)} point${Math.abs(delta) === 1 ? "" : "s"}`
        : "unchanged";
  return `Current trust score is ${latest}, ${trend} across ${points.length} recorded snapshots.`;
}

function EmptyState() {
  return (
    <div
      data-testid="reputation-history-empty"
      role="status"
      aria-label="No reputation score history yet"
      className="flex flex-col items-center justify-center gap-3 py-10 text-center"
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border-default bg-bg-card">
        <svg
          className="h-5 w-5 text-text-secondary"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M3 17l4-8 4 4 4-6 4 10" />
        </svg>
      </div>
      <p className="text-sm font-medium text-text-primary">No score history yet</p>
      <p className="max-w-xs text-xs text-text-secondary">
        Complete trades to start recording how your trust score changes over
        time.
      </p>
    </div>
  );
}

export function ReputationHistoryChart({
  points,
  className = "",
  title = "Reputation Score History",
}: ReputationHistoryChartProps) {
  const headingId = useId();
  const titleId = useId();
  const descId = useId();
  const sorted = sortReputationHistory(points);
  const summary = summarizeReputationHistory(sorted);

  const innerWidth = VIEW_WIDTH - PADDING.left - PADDING.right;
  const innerHeight = VIEW_HEIGHT - PADDING.top - PADDING.bottom;

  const coordinates = sorted.map((point, index) => {
    const x =
      sorted.length === 1
        ? PADDING.left + innerWidth / 2
        : PADDING.left + (index / (sorted.length - 1)) * innerWidth;
    const score = clampScore(point.score);
    const y =
      PADDING.top + ((SCORE_MAX - score) / (SCORE_MAX - SCORE_MIN)) * innerHeight;
    return { ...point, x, y };
  });

  const xLabelIndexes = Array.from(
    new Set(
      sorted.length <= 3
        ? sorted.map((_, index) => index)
        : [0, Math.floor((sorted.length - 1) / 2), sorted.length - 1],
    ),
  );

  return (
    <section
      data-testid="reputation-history-chart"
      aria-labelledby={headingId}
      className={`rounded-lg border border-border-default bg-bg-elevated p-6 ${className}`}
    >
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 id={headingId} className="text-xl font-semibold text-text-primary">
            {title}
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Your trust score over time
          </p>
        </div>
        {sorted.length > 0 ? (
          <span className="shrink-0 text-xs font-medium text-text-secondary">
            {sorted.length} snapshot{sorted.length === 1 ? "" : "s"}
          </span>
        ) : null}
      </div>

      {sorted.length === 0 ? (
        <EmptyState />
      ) : (
        <>
          <figure className="m-0">
            <svg
              data-testid="reputation-history-svg"
              role="img"
              aria-labelledby={titleId}
              aria-describedby={descId}
              viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
              className="h-56 w-full"
              preserveAspectRatio="xMidYMid meet"
            >
              <title id={titleId}>Reputation score history chart</title>
              <desc id={descId}>{summary}</desc>

              {Y_TICKS.map((tick) => {
                const y =
                  PADDING.top +
                  ((SCORE_MAX - tick) / (SCORE_MAX - SCORE_MIN)) * innerHeight;
                return (
                  <g key={tick} aria-hidden="true">
                    <line
                      x1={PADDING.left}
                      x2={PADDING.left + innerWidth}
                      y1={y}
                      y2={y}
                      stroke="var(--border-default)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={PADDING.left - 8}
                      y={y + 4}
                      textAnchor="end"
                      className="fill-current text-text-secondary"
                      fontSize="10"
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              <line
                x1={PADDING.left}
                x2={PADDING.left}
                y1={PADDING.top}
                y2={PADDING.top + innerHeight}
                stroke="var(--border-raised)"
                aria-hidden="true"
              />
              <line
                x1={PADDING.left}
                x2={PADDING.left + innerWidth}
                y1={PADDING.top + innerHeight}
                y2={PADDING.top + innerHeight}
                stroke="var(--border-raised)"
                aria-hidden="true"
              />

              {coordinates.length > 1 ? (
                <polyline
                  points={coordinates.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill="none"
                  stroke="var(--gold)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  data-testid="reputation-history-line"
                />
              ) : null}

              {coordinates.map((point, index) => (
                <circle
                  key={`${point.recordedAt}-${index}`}
                  cx={point.x}
                  cy={point.y}
                  r="4"
                  fill="var(--surface-1)"
                  stroke="var(--gold)"
                  strokeWidth="2"
                  data-testid="reputation-history-point"
                />
              ))}

              {xLabelIndexes.map((index) => {
                const point = coordinates[index];
                const anchor =
                  coordinates.length === 1
                    ? "middle"
                    : index === 0
                      ? "start"
                      : index === coordinates.length - 1
                        ? "end"
                        : "middle";
                return (
                  <text
                    key={`label-${index}`}
                    x={point.x}
                    y={VIEW_HEIGHT - 8}
                    textAnchor={anchor}
                    className="fill-current text-text-secondary"
                    fontSize="10"
                    aria-hidden="true"
                  >
                    {formatAxisDate(point.recordedAt)}
                  </text>
                );
              })}
            </svg>
            <figcaption className="sr-only">{summary}</figcaption>
          </figure>

          {/* Data-table alternative for assistive technology. */}
          <div className="sr-only">
            <table data-testid="reputation-history-table">
              <caption>Reputation score history data</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Trust score</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((point, index) => (
                  <tr key={`${point.recordedAt}-${index}`}>
                    <td>
                      <time dateTime={point.recordedAt}>
                        {formatFullDate(point.recordedAt)}
                      </time>
                    </td>
                    <td>{point.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
