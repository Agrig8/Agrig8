"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  activateWaitingWorker,
  isServiceWorkerSupported,
  registerServiceWorker,
} from "@/lib/register-sw";

export interface RegisterSWProps {
  /** Override page reload (used by tests). Defaults to `window.location.reload()`. */
  reloadPage?: () => void;
}

export default function RegisterSW({ reloadPage }: RegisterSWProps = {}) {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const reloadRequestedRef = useRef(false);

  const triggerReload = useCallback(() => {
    if (reloadPage) {
      reloadPage();
    } else {
      window.location.reload();
    }
  }, [reloadPage]);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    try {
      cleanup = registerServiceWorker({
        onUpdateAvailable: (worker) => setWaitingWorker(worker),
      });
    } catch (error) {
      console.warn("[SW] Failed to initialize service worker registration:", error);
    }
    return () => cleanup?.();
  }, []);

  useEffect(() => {
    if (!isServiceWorkerSupported() || typeof window === "undefined") return;
    const container = navigator.serviceWorker;
    if (typeof container.addEventListener !== "function") return;

    const handleControllerChange = () => {
      if (!reloadRequestedRef.current) return;
      reloadRequestedRef.current = false;
      triggerReload();
    };

    container.addEventListener("controllerchange", handleControllerChange);
    return () =>
      container.removeEventListener?.("controllerchange", handleControllerChange);
  }, [triggerReload]);

  const handleReload = useCallback(() => {
    if (activateWaitingWorker(waitingWorker)) {
      reloadRequestedRef.current = true;
      return;
    }
    triggerReload();
  }, [waitingWorker, triggerReload]);

  const handleDismiss = useCallback(() => {
    setWaitingWorker(null);
  }, []);

  if (!waitingWorker) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Application update available"
      data-testid="sw-update-prompt"
      className="fixed bottom-4 right-4 z-[110] w-[calc(100%-2rem)] max-w-sm rounded-xl border border-border-default bg-bg-elevated p-4 shadow-card"
    >
      <p className="text-sm font-semibold text-text-primary">Update available</p>
      <p className="mt-1 text-sm text-text-secondary">
        A new version of the app is ready. Reload to load the latest changes.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleReload}
          className="rounded-full bg-gradient-gold-cta px-4 py-2 text-xs font-semibold text-text-inverse focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
        >
          Reload to update
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          className="rounded-full border border-border-default px-4 py-2 text-xs font-semibold text-text-primary hover:bg-bg-input focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
        >
          Later
        </button>
      </div>
    </div>
  );
}
