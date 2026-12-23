"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import {
  trackAdminEvent,
  trackApiFailure,
  trackAuthEvent,
  trackEvent,
  trackFailure,
  trackFunnelStep,
} from "@/lib/analytics";
import { validateAnalyticsEvent } from "@/lib/analytics-events";

function warnInvalidEvent(eventName: string, errors: string[]) {
  if (process.env.NODE_ENV === "production") {
    return;
  }
  console.warn(
    `[analytics] Dropping invalid event "${eventName}": ${errors.join("; ")}`
  );
}

function isValidEvent(eventName: string, payload: Record<string, unknown>): boolean {
  const result = validateAnalyticsEvent(eventName, payload);
  if (!result.valid) {
    warnInvalidEvent(eventName, result.errors);
    return false;
  }
  return true;
}

interface AnalyticsContextValue {
  trackEvent: (eventName: string, payload?: Record<string, unknown>) => void;
  trackFunnelStep: (step: string, metadata?: Record<string, unknown>) => void;
  trackFailure: (errorType: string, metadata?: Record<string, unknown>) => void;
  trackApiFailure: (endpoint: string, status: number, metadata?: Record<string, unknown>) => void;
  trackAuthEvent: (step: string, status: "started" | "success" | "failed", metadata?: Record<string, unknown>) => void;
  trackAdminEvent: (action: string, status: "viewed" | "success" | "failed", metadata?: Record<string, unknown>) => void;
}

const AnalyticsContext = createContext<AnalyticsContextValue | null>(null);

export function AnalyticsProvider({ children }: { children: ReactNode }) {
  const trackEventCallback = useCallback(
    (eventName: string, payload: Record<string, unknown> = {}) => {
      if (!isValidEvent(eventName, payload)) {
        return;
      }
      trackEvent(eventName, payload);
    },
    []
  );

  const trackFunnel = useCallback(
    (step: string, metadata: Record<string, unknown> = {}) => {
      const payload = { step, ...metadata };
      if (!isValidEvent("funnel_step", payload)) {
        return;
      }
      trackFunnelStep(step, metadata);
    },
    []
  );

  const trackFailureCallback = useCallback(
    (errorType: string, metadata: Record<string, unknown> = {}) => {
      const payload = { error_type: errorType, ...metadata };
      if (!isValidEvent("failure", payload)) {
        return;
      }
      trackFailure(errorType, metadata);
    },
    []
  );

  const trackApiFailureCallback = useCallback(
    (endpoint: string, status: number, metadata: Record<string, unknown> = {}) => {
      const payload = { endpoint, status, ...metadata };
      if (!isValidEvent("api_failure", payload)) {
        return;
      }
      trackApiFailure(endpoint, status, metadata);
    },
    []
  );

  const trackAuthEventCallback = useCallback(
    (step: string, status: "started" | "success" | "failed", metadata: Record<string, unknown> = {}) => {
      const payload = { step, status, ...metadata };
      if (!isValidEvent("auth_event", payload)) {
        return;
      }
      trackAuthEvent(step, status, metadata);
    },
    []
  );

  const trackAdminEventCallback = useCallback(
    (action: string, status: "viewed" | "success" | "failed", metadata: Record<string, unknown> = {}) => {
      const payload = { action, status, ...metadata };
      if (!isValidEvent("admin_event", payload)) {
        return;
      }
      trackAdminEvent(action, status, metadata);
    },
    []
  );

  const value = useMemo(
    () => ({
      trackEvent: trackEventCallback,
      trackFunnelStep: trackFunnel,
      trackFailure: trackFailureCallback,
      trackApiFailure: trackApiFailureCallback,
      trackAuthEvent: trackAuthEventCallback,
      trackAdminEvent: trackAdminEventCallback,
    }),
    [
      trackEventCallback,
      trackFailureCallback,
      trackFunnel,
      trackApiFailureCallback,
      trackAuthEventCallback,
      trackAdminEventCallback,
    ]
  );

  return <AnalyticsContext.Provider value={value}>{children}</AnalyticsContext.Provider>;
}

export function useAnalytics() {
  const context = useContext(AnalyticsContext);
  if (!context) {
    throw new Error("useAnalytics must be used within an AnalyticsProvider");
  }
  return context;
}
