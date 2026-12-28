import { Server } from "http";
import {
  WorkerShutdownManager,
  DrainableWorker,
  wrapBullWorker,
} from "../jobs/workerShutdown";
import { ShutdownOrchestrator, Shutdownable } from "../lib/shutdown";

jest.mock("../middleware/logger", () => ({
  appLogger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
    debug: jest.fn(),
  },
}));

const mockDlqClose = jest.fn().mockResolvedValue(undefined);
jest.mock("bullmq", () => ({
  Queue: jest.fn().mockImplementation(() => ({
    add: jest.fn().mockResolvedValue({ id: "1" }),
    count: jest.fn().mockResolvedValue(0),
    close: (...args: unknown[]) => mockDlqClose(...args),
  })),
  Worker: jest.fn(),
}));

jest.mock("ioredis", () =>
  jest.fn().mockImplementation(() => ({
    on: jest.fn(),
    quit: jest.fn().mockResolvedValue("OK"),
  })),
);

import {
  getDeadLetterQueue,
  closeDeadLetterQueues,
} from "../jobs/deadLetter";

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe("WorkerShutdownManager", () => {
  it("pauses all workers, drains active jobs in parallel, then closes external resources in order", async () => {
    const timeline: string[] = [];

    let resolveActiveJob!: () => void;
    const activeJobDone = new Promise<void>((resolve) => {
      resolveActiveJob = resolve;
    });

    const workerA: DrainableWorker = {
      name: "reconciliation-worker",
      pause: jest.fn(async (doNotWaitActive?: boolean) => {
        expect(doNotWaitActive).toBe(true);
        timeline.push("pause:workerA");
      }),
      close: jest.fn(async (force?: boolean) => {
        expect(force).toBe(false);
        timeline.push("drain-start:workerA");
        await activeJobDone;
        timeline.push("drain-end:workerA");
      }),
    };

    const workerB: DrainableWorker = {
      name: "pii-worker",
      pause: jest.fn(async () => {
        timeline.push("pause:workerB");
      }),
      close: jest.fn(async () => {
        timeline.push("drain-end:workerB");
      }),
    };

    const onComplete = jest.fn();
    const manager = new WorkerShutdownManager({
      workerDrainTimeoutMs: 1000,
      resourceCloseTimeoutMs: 1000,
      onComplete,
    });

    manager.registerWorker(workerA);
    manager.registerWorker(workerB);
    manager.registerResource({
      name: "queues",
      close: async () => {
        timeline.push("close:queues");
      },
    });
    manager.registerResource({
      name: "redis",
      close: async () => {
        timeline.push("close:redis");
      },
    });
    manager.registerResource({
      name: "database",
      close: async () => {
        timeline.push("close:database");
      },
    });

    const shutdownPromise = manager.shutdown("SIGTERM");
    expect(manager.isShuttingDown()).toBe(true);

    // Let active job finish shortly after shutdown starts
    setTimeout(() => resolveActiveJob(), 15);

    const report = await shutdownPromise;

    expect(report.signal).toBe("SIGTERM");
    expect(report.hasErrors).toBe(false);
    expect(report.workers.map((w) => [w.name, w.status])).toEqual([
      ["reconciliation-worker", "drained"],
      ["pii-worker", "drained"],
    ]);
    expect(report.resources.map((r) => [r.name, r.status])).toEqual([
      ["queues", "closed"],
      ["redis", "closed"],
      ["database", "closed"],
    ]);
    expect(onComplete).toHaveBeenCalledWith(0, report);

    // Pauses happen before draining finishes, and all draining completes before resources close
    const drainEndAIdx = timeline.indexOf("drain-end:workerA");
    const drainEndBIdx = timeline.indexOf("drain-end:workerB");
    const queuesIdx = timeline.indexOf("close:queues");
    const redisIdx = timeline.indexOf("close:redis");
    const dbIdx = timeline.indexOf("close:database");

    expect(timeline.indexOf("pause:workerA")).toBeLessThan(drainEndAIdx);
    expect(timeline.indexOf("pause:workerB")).toBeLessThan(drainEndBIdx);
    expect(drainEndAIdx).toBeLessThan(queuesIdx);
    expect(drainEndBIdx).toBeLessThan(queuesIdx);
    expect(queuesIdx).toBeLessThan(redisIdx);
    expect(redisIdx).toBeLessThan(dbIdx);
  });

  it("force-closes a stuck worker after drain timeout and still closes external resources", async () => {
    const closeCalls: Array<boolean | undefined> = [];
    const closedResources: string[] = [];

    const stuckWorker: DrainableWorker = {
      name: "stuck-worker",
      pause: jest.fn(async () => undefined),
      close: jest.fn((force?: boolean) => {
        closeCalls.push(force);
        if (force) {
          return Promise.resolve();
        }
        return new Promise<void>(() => {
          // Simulates an active job that never resolves within the drain budget
        });
      }),
    };

    const onComplete = jest.fn();
    const manager = new WorkerShutdownManager({
      workerDrainTimeoutMs: 40,
      forceCloseTimeoutMs: 200,
      resourceCloseTimeoutMs: 200,
      onComplete,
    });

    manager.registerWorker(stuckWorker);
    manager.registerResource({
      name: "redis",
      close: async () => {
        closedResources.push("redis");
      },
    });
    manager.registerResource({
      name: "database",
      close: async () => {
        closedResources.push("database");
      },
    });

    const report = await manager.shutdown("SIGTERM");

    expect(closeCalls).toEqual([false, true]);
    expect(report.workers[0].status).toBe("forced");
    expect(report.workers[0].error).toContain("timed out");
    expect(closedResources).toEqual(["redis", "database"]);
    expect(report.resources.every((r) => r.status === "closed")).toBe(true);
    expect(report.hasErrors).toBe(true);
    expect(onComplete).toHaveBeenCalledWith(1, report);
  });

  it("continues closing remaining external resources even if one fails", async () => {
    const closedResources: string[] = [];
    const manager = new WorkerShutdownManager({
      workerDrainTimeoutMs: 200,
      resourceCloseTimeoutMs: 200,
    });

    manager.registerResource({
      name: "queues",
      close: async () => {
        throw new Error("queue disconnect failed");
      },
    });
    manager.registerResource({
      name: "redis",
      close: async () => {
        closedResources.push("redis");
      },
    });
    manager.registerResource({
      name: "database",
      close: async () => {
        closedResources.push("database");
      },
    });

    const report = await manager.shutdown("SIGINT");

    expect(closedResources).toEqual(["redis", "database"]);
    expect(report.resources.map((r) => [r.name, r.status])).toEqual([
      ["queues", "error"],
      ["redis", "closed"],
      ["database", "closed"],
    ]);
    expect(report.resources[0].error).toContain("queue disconnect failed");
    expect(report.hasErrors).toBe(true);
  });

  it("is idempotent when triggered concurrently by multiple signals", async () => {
    const closeWorker = jest.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const closeDb = jest.fn(async () => undefined);

    const manager = new WorkerShutdownManager();
    manager.registerWorker({ name: "worker-1", close: closeWorker });
    manager.registerResource({ name: "database", close: closeDb });

    const [firstReport, secondReport] = await Promise.all([
      manager.shutdown("SIGTERM"),
      manager.shutdown("SIGINT"),
    ]);

    expect(firstReport).toBe(secondReport);
    expect(closeWorker).toHaveBeenCalledTimes(1);
    expect(closeDb).toHaveBeenCalledTimes(1);
  });

  it("installs and removes OS signal handlers cleanly", async () => {
    const manager = new WorkerShutdownManager();
    const closeDb = jest.fn(async () => undefined);
    manager.registerResource({ name: "database", close: closeDb });

    const beforeCount = process.listenerCount("SIGTERM");
    const uninstall = manager.installSignalHandlers(["SIGTERM", "SIGINT"]);

    expect(process.listenerCount("SIGTERM")).toBe(beforeCount + 1);

    uninstall();
    expect(process.listenerCount("SIGTERM")).toBe(beforeCount);
  });

  it("supports registering, replacing, and unregistering workers and resources", () => {
    const manager = new WorkerShutdownManager();
    manager.registerWorker({ name: "w1", close: jest.fn() });
    manager.registerWorker({ name: "w1", close: jest.fn() });
    manager.registerResource({ name: "r1", close: jest.fn() });
    manager.registerResource({ name: "r1", close: jest.fn() });

    expect(manager.getRegisteredWorkers()).toEqual(["w1"]);
    expect(manager.getRegisteredResources()).toEqual(["r1"]);

    expect(manager.unregisterWorker("w1")).toBe(true);
    expect(manager.unregisterWorker("w1")).toBe(false);
    expect(manager.unregisterResource("r1")).toBe(true);
    expect(manager.unregisterResource("r1")).toBe(false);
  });

  it("adapts a BullMQ worker via wrapBullWorker", async () => {
    const bullWorker = {
      pause: jest.fn().mockResolvedValue(undefined),
      close: jest.fn().mockResolvedValue(undefined),
      isRunning: jest.fn().mockReturnValue(true),
    };

    const adapted = wrapBullWorker("webhooks-worker", bullWorker);
    expect(adapted.name).toBe("webhooks-worker");
    expect(adapted.isRunning?.()).toBe(true);

    await adapted.pause?.(true);
    await adapted.close(false);

    expect(bullWorker.pause).toHaveBeenCalledWith(true);
    expect(bullWorker.close).toHaveBeenCalledWith(false);
  });
});

describe("closeDeadLetterQueues", () => {
  it("closes all initialized dead-letter queues and clears the registry", async () => {
    getDeadLetterQueue("webhooks-shutdown-test");
    getDeadLetterQueue("notifications-shutdown-test");

    await closeDeadLetterQueues();
    expect(mockDlqClose).toHaveBeenCalledTimes(2);

    mockDlqClose.mockClear();
    await closeDeadLetterQueues();
    expect(mockDlqClose).not.toHaveBeenCalled();
  });
});

describe("ShutdownOrchestrator resilience on step failure", () => {
  it("still closes downstream resources when an earlier worker step fails, then exits with code 1", async () => {
    const server = {
      close: jest.fn((cb?: (err?: Error) => void) => {
        cb?.();
        return {} as Server;
      }),
    } as unknown as Server;

    const executed: string[] = [];
    const services: Shutdownable[] = [
      {
        name: "failing-worker",
        stop: async () => {
          executed.push("failing-worker");
          throw new Error("worker drain failed");
        },
      },
      {
        name: "redis",
        stop: async () => {
          executed.push("redis");
        },
      },
      {
        name: "database",
        stop: async () => {
          executed.push("database");
        },
      },
    ];

    const exitSpy = jest
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as unknown as (code?: number) => never);

    const orchestrator = new ShutdownOrchestrator({
      drainTimeoutMs: 500,
      forceExitTimeoutMs: 2000,
    });

    await orchestrator.shutdown("SIGTERM", server, services);

    expect(executed).toEqual(["failing-worker", "redis", "database"]);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
