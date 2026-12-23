"use client";

/**
 * Global error boundary (Next.js special file).
 *
 * `global-error.tsx` catches errors thrown by the root layout itself.
 * It replaces the entire document, so it must include its own <html> and
 * <body> tags and cannot rely on layout providers (fonts, theme, etc.).
 *
 * We keep this intentionally minimal so it cannot crash itself.
 */

import { useEffect, useState } from "react";
import { generateCorrelationId, resolveCorrelationId } from "@/lib/correlationId";
import { reportBoundaryError } from "@/lib/errorReporter";
import { classifyError } from "@/lib/errorHandler";
import { useTranslations } from "@/lib/i18n";

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function GlobalError({ error, reset }: GlobalErrorProps) {
  const correlationId = resolveCorrelationId(
    error,
    error.digest ?? generateCorrelationId(),
  );
  const classification = classifyError(error);
  const retryable = classification.retryable;
  const t = useTranslations();
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard
      .writeText(correlationId)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };

  useEffect(() => {
    reportBoundaryError({
      error,
      componentStack: null,
      correlationId,
      route:
        typeof window !== "undefined" ? window.location.pathname : "unknown",
      meta: { level: "global", digest: error.digest },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0B1A14",
          color: "#F0F5F1",
          fontFamily: "system-ui, sans-serif",
          padding: "2rem",
        }}
      >
        <div
          role="alert"
          aria-live="assertive"
          data-testid="global-error-fallback"
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "1.5rem",
            maxWidth: "28rem",
            width: "100%",
            textAlign: "center",
          }}
        >
          {/* Icon */}
          <div
            style={{
              width: "3.5rem",
              height: "3.5rem",
              borderRadius: "50%",
              background: "rgba(239,68,68,0.12)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg
              width="28"
              height="28"
              fill="none"
              viewBox="0 0 24 24"
              stroke="#EF4444"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
              />
            </svg>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            <h1 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600 }}>
              {t("errors.global.title")}
            </h1>
            <p style={{ margin: 0, fontSize: "0.875rem", color: "#8BA89A" }}>
              {retryable
                ? t("errors.global.retryableDescription")
                : t("errors.global.terminalDescription")}
            </p>
          </div>

          {/* Correlation ID */}
          <div
            style={{
              width: "100%",
              background: "#1A3D2C",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: "0.5rem",
              padding: "0.75rem 1rem",
              display: "flex",
              flexDirection: "column",
              gap: "0.25rem",
            }}
          >
            <span
              style={{
                fontSize: "0.7rem",
                textTransform: "uppercase",
                letterSpacing: "0.08em",
                color: "#8BA89A",
              }}
            >
              {t("errors.correlationIdLabel")}
            </span>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                justifyContent: "space-between",
              }}
            >
              <code
                data-testid="global-correlation-id"
                style={{
                  fontSize: "0.8rem",
                  fontFamily: "monospace",
                  color: "#D4A853",
                  wordBreak: "break-all",
                  userSelect: "all",
                }}
              >
                {correlationId}
              </code>
              <button
                type="button"
                onClick={handleCopy}
                data-testid="global-copy-correlation-id"
                aria-label={t("errors.copyCorrelationId")}
                style={{
                  flexShrink: 0,
                  padding: "0.25rem 0.5rem",
                  background: "transparent",
                  color: "#F0F5F1",
                  border: "1px solid rgba(255,255,255,0.15)",
                  borderRadius: "0.375rem",
                  fontSize: "0.7rem",
                  cursor: "pointer",
                }}
              >
                {copied ? t("errors.copied") : t("errors.copy")}
              </button>
            </div>
          </div>

          {/* Actions */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
              width: "100%",
            }}
          >
            {retryable ? (
              <button
                type="button"
                onClick={reset}
                data-testid="global-retry-button"
                style={{
                  padding: "0.625rem 1.25rem",
                  background: "#D4A853",
                  color: "#0B1A14",
                  border: "none",
                  borderRadius: "0.5rem",
                  fontSize: "0.875rem",
                  fontWeight: 600,
                  cursor: "pointer",
                  width: "100%",
                }}
              >
                {t("errors.retryNow")}
              </button>
            ) : (
              <p
                data-testid="global-terminal-copy"
                style={{
                  margin: 0,
                  fontSize: "0.8rem",
                  color: "#8BA89A",
                }}
              >
                {t("errors.cannotRetry")}
              </p>
            )}
            <a
              href="/dashboard"
              style={{
                padding: "0.625rem 1.25rem",
                background: "#1A3D2C",
                color: "#F0F5F1",
                border: "1px solid rgba(255,255,255,0.1)",
                borderRadius: "0.5rem",
                fontSize: "0.875rem",
                fontWeight: 600,
                textDecoration: "none",
                display: "block",
              }}
            >
              {t("errors.backToDashboard")}
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
