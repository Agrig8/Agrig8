"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  evaluateFlagRollout,
  fetchFlagSnapshot,
  getFeatureFlags,
  getFlagSources,
  type FeatureFlags,
  type FlagName,
  type FlagSources,
} from "@/lib/featureFlags";

interface UseFeatureFlagsResult extends FeatureFlags {
  /** True while the first server fetch is in flight. */
  isLoading: boolean;
  /** Where each flag's effective value came from. */
  sources: FlagSources;
  /** Returns true if the named flag is enabled. */
  isFeatureEnabled: (feature: FlagName) => boolean;
  /** Returns true if the flag is enabled for this user, including sticky rollout. */
  isFeatureEnabledForUser: (
    feature: FlagName,
    userKey?: string | null,
  ) => boolean;
  /** Manually trigger a flag refresh (e.g. after admin toggle). */
  refresh: () => void;
}

/**
 * Hook to access live feature flags in React components.
 *
 * Behaviour:
 *  - Initialises synchronously from env-var snapshot (no flicker on first render).
 *  - Triggers a server fetch on mount and replaces flags with the live values.
 *  - Respects the stale-while-revalidate cache in featureFlags.ts — subsequent
 *    renders are instantaneous if the cache is fresh.
 *  - On fetch failure the env-var snapshot remains (kill-switch / fail-safe).
 */
export function useFeatureFlags(): UseFeatureFlagsResult {
  // Synchronous initial value from env vars — avoids a loading flash on first render.
  const [flags, setFlags] = useState<FeatureFlags>(() => getFeatureFlags());
  const [sources, setSources] = useState<FlagSources>(() => getFlagSources());
  const [isLoading, setIsLoading] = useState(true);
  const mountedRef = useRef(true);

  const load = useCallback(() => {
    setIsLoading(true);
    void fetchFlagSnapshot().then((snapshot) => {
      if (!mountedRef.current) return;
      setFlags(snapshot.flags);
      setSources(snapshot.sources);
      setIsLoading(false);
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const timer = setTimeout(load, 0);
    return () => {
      clearTimeout(timer);
      mountedRef.current = false;
    };
  }, [load]);

  const isFeatureEnabled = useCallback(
    (feature: FlagName) => flags[feature],
    [flags],
  );

  const isFeatureEnabledForUser = useCallback(
    (feature: FlagName, userKey?: string | null) =>
      evaluateFlagRollout(feature, flags, { userKey }),
    [flags],
  );

  return useMemo(
    () => ({
      ...flags,
      isLoading,
      sources,
      isFeatureEnabled,
      isFeatureEnabledForUser,
      refresh: load,
    }),
    [flags, isLoading, sources, isFeatureEnabled, isFeatureEnabledForUser, load],
  );
}
