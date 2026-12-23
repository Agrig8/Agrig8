"use client";

/**
 * Root route-segment error boundary (Next.js special file).
 *
 * This file is picked up automatically by Next.js App Router for any
 * unhandled render error in the root segment and its children, except those
 * caught by a nested error.tsx closer to the throwing component.
 *
 * It renders the shared branded fallback with full recovery actions and
 * exposes a correlation ID the user can quote to support.
 */

import { useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  generateCorrelationId,
  getLastCorrelationId,
  resolveCorrelationId,
} from "@/lib/correlationId";
import { classifyError } from "@/lib/errorHandler";
import { reportBoundaryError } from "@/lib/errorReporter";
import { ErrorBoundaryFallbackPage } from "@/components/ui/ErrorBoundaryFallbackPage";

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  const router = useRouter();

  // Next.js injects `error.digest` as an opaque server-side trace token.
  // We prefer the backend correlationId if it is embedded on the error, then
  // the digest, then the last correlation ID captured by useTracedFetch, and
  // finally generate a fresh client-side ID.
  const correlationId = resolveCorrelationId(
    error,
    error.digest ?? getLastCorrelationId() ?? generateCorrelationId(),
  );

  const classification = useMemo(() => classifyError(error), [error]);
  const retryable = classification.retryable;

  useEffect(() => {
    reportBoundaryError({
      error,
      componentStack: null,
      correlationId,
      route:
        typeof window !== "undefined" ? window.location.pathname : "unknown",
      meta: {
        digest: error.digest,
        category: classification.category,
        retryable,
      },
    });
    // Report once on mount — deps intentionally omit stable refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRetry = () => {
    reset();
    router.refresh();
  };

  return (
    <ErrorBoundaryFallbackPage
      correlationId={correlationId}
      onRetry={retryable ? handleRetry : undefined}
      retryable={retryable}
      errorCategory={classification.category}
      errorMessage={
        process.env.NODE_ENV !== "production" ? error.message : undefined
      }
    />
  );
}
