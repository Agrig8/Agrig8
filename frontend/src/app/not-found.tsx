"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { EmptyState } from "@/components/ui/EmptyState";
import { getCorrelationId } from "@/lib/correlationId";

function NotFoundIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-6 w-6"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
      <line x1="11" y1="8" x2="11" y2="11" />
      <line x1="11" y1="14" x2="11.01" y2="14" />
    </svg>
  );
}

export default function NotFoundPage() {
  const [correlationId, setCorrelationId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      const id = getCorrelationId();
      if (id) {
        setCorrelationId(id);
      }
    } catch {
      // Correlation ID is best-effort; never block rendering the page.
    }
  }, []);

  const handleCopy = async () => {
    if (!correlationId) return;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(correlationId);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      // Clipboard access may be unavailable; the ID remains visible to copy manually.
    }
  };

  return (
    <div
      className="min-h-screen bg-bg-primary flex items-center justify-center"
      data-testid="not-found-page"
    >
      <EmptyState
        icon={<NotFoundIcon />}
        title="Page not found"
        description="The page you're looking for doesn't exist or has been moved."
        action={
          <div className="flex flex-col items-center gap-3">
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/dashboard"
                className="rounded-lg bg-gold px-5 py-2 text-sm font-semibold text-text-inverse hover:bg-gold-hover transition-colors"
                data-testid="not-found-dashboard-link"
              >
                Go to dashboard
              </Link>
              <Link
                href="/trades"
                className="rounded-lg border border-border-primary px-5 py-2 text-sm font-semibold text-text-primary hover:bg-bg-secondary transition-colors"
                data-testid="not-found-trades-link"
              >
                View trades
              </Link>
              <Link
                href="/"
                className="rounded-lg border border-border-primary px-5 py-2 text-sm font-semibold text-text-primary hover:bg-bg-secondary transition-colors"
                data-testid="not-found-home-link"
              >
                Go home
              </Link>
            </div>
            {correlationId ? (
              <div
                className="flex items-center gap-2 text-xs text-text-secondary"
                data-testid="not-found-correlation-id"
              >
                <span>Reference ID:</span>
                <code className="rounded bg-bg-secondary px-2 py-1 font-mono text-text-primary">
                  {correlationId}
                </code>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="rounded border border-border-primary px-2 py-1 text-xs font-medium text-text-primary hover:bg-bg-secondary transition-colors"
                  aria-label="Copy reference ID"
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            ) : null}
          </div>
        }
      />
    </div>
  );
}