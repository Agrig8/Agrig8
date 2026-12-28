export interface RegisterServiceWorkerOptions {
  onRegistered?: (registration: ServiceWorkerRegistration) => void;
  onUpdateAvailable?: (worker: ServiceWorker) => void;
  onOfflineReady?: () => void;
  onError?: (error: unknown) => void;
}

export function isServiceWorkerSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator
  );
}

/**
 * Ask the waiting service worker to activate immediately. The page reloads once
 * the browser emits `controllerchange` for the newly activated worker.
 */
export function activateWaitingWorker(
  worker: ServiceWorker | null | undefined,
): boolean {
  if (!worker || typeof worker.postMessage !== "function") return false;
  worker.postMessage({ type: "SKIP_WAITING" });
  return true;
}

/**
 * Register `/sw.js` with update detection. Returns a cleanup function that
 * removes listeners and ignores late registration callbacks.
 */
export function registerServiceWorker(
  options: RegisterServiceWorkerOptions = {},
): () => void {
  if (!isServiceWorkerSupported()) return () => {};

  let disposed = false;
  const cleanupFns: Array<() => void> = [];
  const observedWorkers = new WeakSet<ServiceWorker>();

  const observeWorker = (worker: ServiceWorker | null | undefined) => {
    if (!worker || observedWorkers.has(worker)) return;
    observedWorkers.add(worker);

    const handleStateChange = () => {
      if (disposed || worker.state !== "installed") return;
      if (navigator.serviceWorker.controller) {
        options.onUpdateAvailable?.(worker);
      } else {
        options.onOfflineReady?.();
      }
    };

    worker.addEventListener("statechange", handleStateChange);
    cleanupFns.push(() =>
      worker.removeEventListener("statechange", handleStateChange),
    );
  };

  const register = () => {
    if (disposed) return;

    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        if (disposed) return;
        options.onRegistered?.(registration);

        if (registration.waiting) {
          if (navigator.serviceWorker.controller) {
            options.onUpdateAvailable?.(registration.waiting);
          } else {
            options.onOfflineReady?.();
          }
        }

        observeWorker(registration.installing);

        const handleUpdateFound = () => {
          observeWorker(registration.installing);
        };

        if (typeof registration.addEventListener === "function") {
          registration.addEventListener("updatefound", handleUpdateFound);
          cleanupFns.push(() =>
            registration.removeEventListener("updatefound", handleUpdateFound),
          );
        }
      })
      .catch((error: unknown) => {
        if (disposed) return;
        options.onError?.(error);
        console.warn("[SW] Service worker registration failed:", error);
      });
  };

  const handleLoad = () => register();

  if (document.readyState === "complete") {
    register();
  } else {
    window.addEventListener("load", handleLoad);
    cleanupFns.push(() => window.removeEventListener("load", handleLoad));
  }

  return () => {
    disposed = true;
    cleanupFns.splice(0).forEach((cleanup) => cleanup());
  };
}
