import type { Worker } from "bullmq";
import { appLogger } from "../middleware/logger";

export interface DrainableWorker {
  name: string;
  /** Stop accepting new jobs without aborting currently active jobs. */
  pause?: (doNotWaitActive?: boolean) => Promise<void> | void;
  /** Drain in-flight jobs and close worker; passing force=true aborts active jobs. */
  close: (force?: boolean) => Promise<void> | void;
  /** Optional hook reporting whether the worker is currently running. */
  isRunning?: () => boolean;
}

export interface ExternalResource {
  name: string;
  close: () => Promise<void> | void;
}

export interface WorkerShutdownOptions {
  /** Max time (ms) to wait for each worker to finish active jobs before force-closing. Default: 20_000. */
  workerDrainTimeoutMs?: number;
  /** Max time (ms) to wait for each external resource to close. Default: 10_000. */
  resourceCloseTimeoutMs?: number;
  /** Max time (ms) to wait for a forced worker close after a drain timeout. Default: 5_000. */
  forceCloseTimeoutMs?: number;
  /** Optional callback invoked after shutdown completes (e.g. process.exit). */
  onComplete?: (exitCode: number, report: WorkerShutdownReport) => void;
}

export interface WorkerDrainResult {
  name: string;
  status: "drained" | "forced" | "error";
  durationMs: number;
  error?: string;
}

export interface ResourceCloseResult {
  name: string;
  status: "closed" | "timeout" | "error";
  durationMs: number;
  error?: string;
}

export interface WorkerShutdownReport {
  signal: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  workers: WorkerDrainResult[];
  resources: ResourceCloseResult[];
  hasErrors: boolean;
}

const DEFAULT_WORKER_DRAIN_TIMEOUT_MS = 20_000;
const DEFAULT_RESOURCE_CLOSE_TIMEOUT_MS = 10_000;
const DEFAULT_FORCE_CLOSE_TIMEOUT_MS = 5_000;

class StepTimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(`Shutdown step "${label}" timed out after ${ms}ms`);
    this.name = "StepTimeoutError";
  }
}

function runWithTimeout<T>(
  label: string,
  timeoutMs: number,
  fn: () => Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new StepTimeoutError(label, timeoutMs));
    }, timeoutMs);

    fn()
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Adapts a BullMQ Worker instance into a DrainableWorker suitable for
 * registration with WorkerShutdownManager.
 */
export function wrapBullWorker(
  name: string,
  worker: Pick<Worker, "pause" | "close" | "isRunning">,
): DrainableWorker {
  return {
    name,
    pause: (doNotWaitActive = true) => worker.pause(doNotWaitActive),
    close: (force = false) => worker.close(force),
    isRunning: () => worker.isRunning(),
  };
}

/**
 * Coordinates graceful shutdown for background workers and external resources:
 *
 *  1. Pauses all registered workers (`pause(true)`) so no new jobs are claimed.
 *  2. Drains in-flight jobs across all workers in parallel (`close(false)`),
 *     bounded by `workerDrainTimeoutMs`, falling back to `close(true)` on timeout.
 *  3. Closes all registered external resources (queues, DLQs, Redis, database,
 *     telemetry) in deterministic registration order, continuing even if an
 *     individual resource fails so downstream connections are never leaked.
 *
 * Calling `shutdown()` multiple times is idempotent: concurrent or repeated
 * signals share the in-flight shutdown promise rather than double-closing.
 */
export class WorkerShutdownManager {
  private readonly workers: DrainableWorker[] = [];
  private readonly resources: ExternalResource[] = [];
  private readonly workerDrainTimeoutMs: number;
  private readonly resourceCloseTimeoutMs: number;
  private readonly forceCloseTimeoutMs: number;
  private readonly onComplete?: (
    exitCode: number,
    report: WorkerShutdownReport,
  ) => void;

  private shuttingDown = false;
  private shutdownPromise: Promise<WorkerShutdownReport> | null = null;

  constructor(options: WorkerShutdownOptions = {}) {
    this.workerDrainTimeoutMs =
      options.workerDrainTimeoutMs ?? DEFAULT_WORKER_DRAIN_TIMEOUT_MS;
    this.resourceCloseTimeoutMs =
      options.resourceCloseTimeoutMs ?? DEFAULT_RESOURCE_CLOSE_TIMEOUT_MS;
    this.forceCloseTimeoutMs =
      options.forceCloseTimeoutMs ?? DEFAULT_FORCE_CLOSE_TIMEOUT_MS;
    this.onComplete = options.onComplete;
  }

  registerWorker(worker: DrainableWorker): void {
    const existingIndex = this.workers.findIndex((w) => w.name === worker.name);
    if (existingIndex >= 0) {
      this.workers[existingIndex] = worker;
      return;
    }
    this.workers.push(worker);
  }

  unregisterWorker(name: string): boolean {
    const index = this.workers.findIndex((w) => w.name === name);
    if (index < 0) return false;
    this.workers.splice(index, 1);
    return true;
  }

  registerResource(resource: ExternalResource): void {
    const existingIndex = this.resources.findIndex(
      (r) => r.name === resource.name,
    );
    if (existingIndex >= 0) {
      this.resources[existingIndex] = resource;
      return;
    }
    this.resources.push(resource);
  }

  unregisterResource(name: string): boolean {
    const index = this.resources.findIndex((r) => r.name === name);
    if (index < 0) return false;
    this.resources.splice(index, 1);
    return true;
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  getRegisteredWorkers(): string[] {
    return this.workers.map((w) => w.name);
  }

  getRegisteredResources(): string[] {
    return this.resources.map((r) => r.name);
  }

  /**
   * Pauses all registered workers to stop picking up new jobs, then drains
   * active jobs in parallel up to `workerDrainTimeoutMs`. Any worker that
   * exceeds the drain timeout is force-closed with `close(true)`.
   */
  async drainWorkers(): Promise<WorkerDrainResult[]> {
    if (this.workers.length === 0) {
      return [];
    }

    const workersSnapshot = [...this.workers];

    // Phase 1: Pause all workers immediately so no new jobs are claimed while draining.
    await Promise.allSettled(
      workersSnapshot.map(async (worker) => {
        const pauseWorker = worker.pause;
        if (!pauseWorker) return;
        try {
          await runWithTimeout(
            `pause:${worker.name}`,
            this.forceCloseTimeoutMs,
            () => Promise.resolve(pauseWorker(true)),
          );
          appLogger.info({ worker: worker.name }, "Worker paused for shutdown");
        } catch (err) {
          appLogger.warn(
            { worker: worker.name, error: formatError(err) },
            "Failed to pause worker cleanly; proceeding to drain",
          );
        }
      }),
    );

    // Phase 2: Drain active jobs in parallel, falling back to force-close on timeout.
    return Promise.all(
      workersSnapshot.map((worker) => this.drainSingleWorker(worker)),
    );
  }

  /**
   * Closes all registered external resources in deterministic registration
   * order. Failures are logged and captured without aborting remaining closes.
   */
  async closeResources(): Promise<ResourceCloseResult[]> {
    const results: ResourceCloseResult[] = [];
    const resourcesSnapshot = [...this.resources];

    for (const resource of resourcesSnapshot) {
      const startMs = Date.now();
      try {
        await runWithTimeout(
          `resource:${resource.name}`,
          this.resourceCloseTimeoutMs,
          () => Promise.resolve(resource.close()),
        );
        const durationMs = Date.now() - startMs;
        appLogger.info(
          { resource: resource.name, durationMs },
          "External resource closed",
        );
        results.push({
          name: resource.name,
          status: "closed",
          durationMs,
        });
      } catch (err) {
        const durationMs = Date.now() - startMs;
        const errorMessage = formatError(err);
        const isTimeout = err instanceof StepTimeoutError;
        appLogger.error(
          { resource: resource.name, durationMs, error: errorMessage },
          isTimeout
            ? "External resource close timed out"
            : "Failed to close external resource",
        );
        results.push({
          name: resource.name,
          status: isTimeout ? "timeout" : "error",
          durationMs,
          error: errorMessage,
        });
      }
    }

    return results;
  }

  /**
   * Executes the full worker graceful shutdown sequence idempotently.
   */
  shutdown(signal = "SIGTERM"): Promise<WorkerShutdownReport> {
    if (this.shutdownPromise) {
      appLogger.info(
        { signal },
        "Worker shutdown already in progress — ignoring duplicate signal",
      );
      return this.shutdownPromise;
    }

    this.shuttingDown = true;
    this.shutdownPromise = this.executeShutdown(signal);
    return this.shutdownPromise;
  }

  /**
   * Attaches OS signal listeners that trigger graceful shutdown.
   * Returns an unsubscribe function that detaches the registered listeners.
   */
  installSignalHandlers(
    signals: NodeJS.Signals[] = ["SIGTERM", "SIGINT"],
  ): () => void {
    const handlers = new Map<NodeJS.Signals, () => void>();

    for (const signal of signals) {
      const handler = () => {
        void this.shutdown(signal);
      };
      handlers.set(signal, handler);
      process.on(signal, handler);
    }

    return () => {
      for (const [signal, handler] of handlers.entries()) {
        process.removeListener(signal, handler);
      }
      handlers.clear();
    };
  }

  private async executeShutdown(signal: string): Promise<WorkerShutdownReport> {
    const startMs = Date.now();
    const startedAt = new Date(startMs).toISOString();

    appLogger.info(
      {
        signal,
        workerCount: this.workers.length,
        resourceCount: this.resources.length,
      },
      "Worker graceful shutdown initiated",
    );

    const workers = await this.drainWorkers();
    const resources = await this.closeResources();

    const endMs = Date.now();
    const completedAt = new Date(endMs).toISOString();
    const durationMs = endMs - startMs;

    const hasErrors =
      workers.some((w) => w.status !== "drained") ||
      resources.some((r) => r.status !== "closed");

    const report: WorkerShutdownReport = {
      signal,
      startedAt,
      completedAt,
      durationMs,
      workers,
      resources,
      hasErrors,
    };

    if (hasErrors) {
      appLogger.error(
        { signal, durationMs, workers, resources },
        "Worker graceful shutdown completed with errors",
      );
    } else {
      appLogger.info(
        {
          signal,
          durationMs,
          drainedWorkers: workers.length,
          closedResources: resources.length,
        },
        "Worker graceful shutdown completed cleanly",
      );
    }

    this.onComplete?.(hasErrors ? 1 : 0, report);
    return report;
  }

  private async drainSingleWorker(
    worker: DrainableWorker,
  ): Promise<WorkerDrainResult> {
    const startMs = Date.now();

    try {
      await runWithTimeout(
        `drain:${worker.name}`,
        this.workerDrainTimeoutMs,
        () => Promise.resolve(worker.close(false)),
      );
      const durationMs = Date.now() - startMs;
      appLogger.info(
        { worker: worker.name, durationMs },
        "Worker drained active jobs and closed",
      );
      return {
        name: worker.name,
        status: "drained",
        durationMs,
      };
    } catch (err) {
      if (err instanceof StepTimeoutError) {
        const timeoutMsg = err.message;
        appLogger.warn(
          {
            worker: worker.name,
            timeoutMs: this.workerDrainTimeoutMs,
          },
          "Worker drain timed out — attempting forced close",
        );

        try {
          await runWithTimeout(
            `force-close:${worker.name}`,
            this.forceCloseTimeoutMs,
            () => Promise.resolve(worker.close(true)),
          );
          return {
            name: worker.name,
            status: "forced",
            durationMs: Date.now() - startMs,
            error: timeoutMsg,
          };
        } catch (forceErr) {
          const forceErrorMsg = `${timeoutMsg}; force close failed: ${formatError(forceErr)}`;
          appLogger.error(
            { worker: worker.name, error: forceErrorMsg },
            "Worker force close failed",
          );
          return {
            name: worker.name,
            status: "error",
            durationMs: Date.now() - startMs,
            error: forceErrorMsg,
          };
        }
      }

      const errorMessage = formatError(err);
      appLogger.error(
        { worker: worker.name, error: errorMessage },
        "Worker close failed",
      );
      return {
        name: worker.name,
        status: "error",
        durationMs: Date.now() - startMs,
        error: errorMessage,
      };
    }
  }
}
