"use client";

/**
 * Route-level error boundary for the /trades segment.
 *
 * Trade flows are wallet-critical (Issue description calls them out
 * explicitly). This boundary renders the same branded fallback as the root
 * boundary but uses "Back to trades" as the recovery link.
 */

import { useEffect, useMemo } from "react";
import { generateCorrelationId, resolveCorrelationId } from "@/lib/correlationId";
import { reportBoundaryError } from "@/lib/errorReporter";
import { classifyError } from "@/lib/errorHandler";
import { ErrorBoundaryFallbackPage } from "@/components/ui/ErrorBoundaryFallbackPage";

interface TradesErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function TradesError({ error, reset }: TradesErrorProps) {
  const correlationId = resolveCorrelationId(
    error,
    error.digest ?? generateCorrelationId(),
  );

  const classification = useMemo(() => classifyError(error), [error]);
  const isRetryable = classification.retryable;

  useEffect(() => {
    reportBoundaryError({
      error,
      componentStack: null,
      correlationId,
      route:
        typeof window !== "undefined" ? window.location.pathname : "/trades",
      meta: {
        segment: "trades",
        digest: error.digest,
        category: classification.category,
        retryable: isRetryable,
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ErrorBoundaryFallbackPage
      correlationId={correlationId}
      onRetry={isRetryable ? reset : undefined}
      retryable={isRetryable}
      errorCategory={classification.category}
      errorMessage={
        process.env.NODE_ENV !== "production" ? error.message : undefined
      }
      backLabel={t("trade.backToTradesLink")}
      backHref="/trades"
    />
  );
}