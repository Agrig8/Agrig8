"use client";

import { useOffline, type UseOfflineReturn } from "./useOffline";

export type OfflineBannerStatus = "online" | "offline" | "reconnecting";

export interface UseOfflineBannerReturn extends UseOfflineReturn {
  status: OfflineBannerStatus;
  showBanner: boolean;
  message: string | null;
}

/**
 * Banner-oriented view over `useOffline`. Derives the visible state and copy
 * so layouts can render a consistent offline/restored status banner.
 */
export function useOfflineBanner(): UseOfflineBannerReturn {
  const offline = useOffline();
  const status: OfflineBannerStatus = offline.isOffline
    ? "offline"
    : offline.wasOffline
      ? "reconnecting"
      : "online";

  const message =
    status === "offline"
      ? "You're offline. Cached data is available and navigation falls back to the offline page."
      : status === "reconnecting"
        ? "Connection restored. Pending actions will sync when ready."
        : null;

  return {
    ...offline,
    status,
    showBanner: status !== "online",
    message,
  };
}
