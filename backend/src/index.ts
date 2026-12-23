import "./config/loadEnv";
import express from "express";
import fs from "fs";
import path from "path";
import swaggerUi from "swagger-ui-express";
import YAML from "yamljs";
import { prisma } from "./lib/db";
import { EventListenerService } from "./services/eventListener.service";
import { createApp } from "./app";
import { env } from "./config/env";
import { appLogger } from "./middleware/logger";
import { initializeTracing } from "./config/tracing";
import { HealthService } from "./services/health.service";
import { QueueMetricsService } from "./services/queueMetrics.service";
import { createReconciliationWorker } from "./jobs/workers/reconciliation.worker";
import { createTreasuryReconciliationWorker } from "./jobs/workers/treasuryReconciliation.worker";
import { createWebhookSecretPurgeWorker } from "./jobs/workers/webhookSecretPurge.worker";
import { createPiiLogScannerWorker } from "./jobs/workers/piiLogScanner.worker";
import { createPilotFeedbackSLAWorker } from "./jobs/workers/pilotFeedbackSla.worker";
import { reconciliationQueue, piiScanQueue, webhookSecretPurgeQueue, treasuryReconciliationQueue, pilotFeedbackSlaCheckQueue, closeAllQueues } from "./jobs/queue";
import { closeDeadLetterQueues } from "./jobs/deadLetter";
import { WorkerShutdownManager, wrapBullWorker } from "./jobs/workerShutdown";
import { redis } from "./lib/redis";
import { ShutdownOrchestrator, Shutdownable } from "./lib/shutdown";
import { formatConfigFingerprint } from "./config/env";

void env;

// Initialize distributed tracing before any other imports
initializeTracing();

const drainTimeoutMs = Number(process.env.SHUTDOWN_DRAIN_TIMEOUT_MS ?? 20_000);
const shutDownOrchestrator = new ShutdownOrchestrator({
  drainTimeoutMs,
  forceExitTimeoutMs: Number(process.env.SHUTDOWN_FORCE_EXIT_TIMEOUT_MS ?? 30_000),
});
const workerShutdownManager = new WorkerShutdownManager({
  workerDrainTimeoutMs: drainTimeoutMs,
});

const app = createApp(() => shutDownOrchestrator.isShuttingDown());
const port = env.PORT;

const docsDir = path.join(__dirname, "docs");
const openapiYamlPath = path.join(docsDir, "openapi.yaml");
const openapiJsonPath = path.join(docsDir, "openapi.json");

let openapiSpec: Record<string, unknown> | null = null;
try {
  openapiSpec = YAML.load(openapiYamlPath) as Record<string, unknown>;
} catch (error) {
  appLogger.warn({ error }, "OpenAPI spec could not be loaded");
}

if (env.NODE_ENV !== "production" && openapiSpec) {
  // Override server URL from env so Try It Out links work in deployed environments
  if (env.API_PUBLIC_URL && Array.isArray(openapiSpec.servers)) {
    openapiSpec.servers = [{ url: env.API_PUBLIC_URL }];
  }

  // Auto-generate stable operationId for every operation so generated docs
  // have consistent anchor links and code-gen-friendly function names
  if (typeof openapiSpec.paths === "object" && openapiSpec.paths) {
    for (const [path, methods] of Object.entries(
      openapiSpec.paths as Record<string, unknown>,
    )) {
      for (const [method, operation] of Object.entries(
        methods as Record<string, unknown>,
      )) {
        if (typeof operation === "object" && operation !== null && !(operation as Record<string, unknown>).operationId) {
          const safePath = path
            .replace(/[{}]/g, "")
            .replace(/[^a-zA-Z0-9_/]/g, "_")
            .replace(/\/+/g, ".")
            .replace(/^\.|\.$/g, "")
            .replace(/\.+/g, ".");
          (operation as Record<string, unknown>).operationId = `${method}${safePath ? `.${safePath}` : ""}`;
        }
      }
    }
  }

  try {
    fs.writeFileSync(openapiJsonPath, JSON.stringify(openapiSpec, null, 2));
  } catch (error) {
    appLogger.warn({ error }, "OpenAPI spec could not be exported");
  }

  app.get("/api/docs/openapi.json", (_req, res) => {
    res.json(openapiSpec);
  });

  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openapiSpec));
}

const eventListenerService = new EventListenerService(prisma);
const healthService = new HealthService();
const queueMetricsService = new QueueMetricsService();

let reconciliationWorker: ReturnType<typeof createReconciliationWorker> | undefined;
let treasuryReconciliationWorker: ReturnType<typeof createTreasuryReconciliationWorker> | undefined;
let webhookSecretPurgeWorker: ReturnType<typeof createWebhookSecretPurgeWorker> | undefined;
let piiLogScannerWorker: ReturnType<typeof createPiiLogScannerWorker> | undefined;
let pilotFeedbackSLAWorker: ReturnType<typeof createPilotFeedbackSLAWorker> | undefined;

async function startReconciliationCron() {
  if (!env.RECONCILIATION_CRON_ENABLED) {
    appLogger.info("Reconciliation cron is disabled");
    return;
  }

  try {
    reconciliationWorker = createReconciliationWorker();
    workerShutdownManager.registerWorker(
      wrapBullWorker("reconciliation-worker", reconciliationWorker),
    );
    appLogger.info("Reconciliation worker started");

    // Schedule daily sweep at 02:00 UTC
    await reconciliationQueue.add(
      "daily-sweep",
      {},
      {
        repeat: {
          pattern: "0 2 * * *",
        },
      },
    );
    appLogger.info("Reconciliation daily sweep scheduled (02:00 UTC)");
  } catch (error) {
    appLogger.error({ error }, "Failed to start reconciliation cron");
  }
}

async function startTreasuryReconciliationCron() {
  try {
    treasuryReconciliationWorker = createTreasuryReconciliationWorker();
    workerShutdownManager.registerWorker(
      wrapBullWorker("treasury-reconciliation-worker", treasuryReconciliationWorker),
    );
    appLogger.info("Treasury reconciliation worker started");

    // Schedule nightly at 03:00 UTC — offset from the account reconciliation sweep.
    await treasuryReconciliationQueue.add(
      "nightly-treasury-recon",
      {},
      { repeat: { pattern: "0 3 * * *" } },
    );
    appLogger.info("Treasury reconciliation nightly sweep scheduled (03:00 UTC)");
  } catch (error) {
    appLogger.error({ error }, "Failed to start treasury reconciliation cron");
  }
}

async function startWebhookSecretPurge() {
  try {
    webhookSecretPurgeWorker = createWebhookSecretPurgeWorker();
    workerShutdownManager.registerWorker(
      wrapBullWorker("webhook-secret-purge-worker", webhookSecretPurgeWorker),
    );
    await webhookSecretPurgeQueue.add("purge", {}, { repeat: { pattern: "*/15 * * * *" } });
    appLogger.info("Webhook secret purge scheduled (every 15 minutes)");
  } catch (error) {
    appLogger.error({ error }, "Failed to start webhook secret purge job");
  }
}

async function startPiiScanCron() {
  if (!env.PII_SCANNER_CRON_ENABLED) {
    appLogger.info("PII log scanner cron is disabled");
    return;
  }

  try {
    piiLogScannerWorker = createPiiLogScannerWorker();
    workerShutdownManager.registerWorker(
      wrapBullWorker("pii-worker", piiLogScannerWorker),
    );
    appLogger.info("PII log scanner worker started");

    // Weekly sweep, Sunday 03:00 UTC — offset from the reconciliation sweep
    // to avoid contending for the same Redis connection/CPU window.
    await piiScanQueue.add(
      "weekly-scan",
      {},
      {
        repeat: {
          pattern: "0 3 * * 0",
        },
      },
    );
    appLogger.info("PII log scan scheduled (Sundays 03:00 UTC)");
  } catch (error) {
    appLogger.error({ error }, "Failed to start PII log scanner cron");
  }
}

async function startPilotFeedbackSLACron() {
  try {
    pilotFeedbackSLAWorker = createPilotFeedbackSLAWorker();
    workerShutdownManager.registerWorker(
      wrapBullWorker("pilot-feedback-sla-worker", pilotFeedbackSLAWorker),
    );
    appLogger.info("Pilot feedback SLA worker started");

    // Run twice daily at 06:00 and 18:00 UTC to check for SLA violations
    // Spaced 12 hours apart to balance coverage without excessive frequency
    await pilotFeedbackSlaCheckQueue.add(
      "sla-check",
      {},
      {
        repeat: {
          pattern: "0 6,18 * * *",
        },
      },
    );
    appLogger.info("Pilot feedback SLA check scheduled (06:00 and 18:00 UTC)");
  } catch (error) {
    appLogger.error({ error }, "Failed to start pilot feedback SLA cron");
  }
}

async function bootstrap() {
  const isTest = (process.env.NODE_ENV ?? env.NODE_ENV) === "test";

  // Sanitized effective-config fingerprint. Secret values are redacted to a
  // stable marker so the boot log confirms which secrets are present without
  // ever exposing them.
  appLogger.info(
    { effectiveConfig: formatConfigFingerprint({ ...process.env }) },
    "Effective configuration fingerprint",
  );

  if (!isTest) {
    appLogger.info("Performing startup readiness check...");
    try {
      const startupCheck = await healthService.performStartupCheck();
      if (startupCheck.status !== "ready") {
        appLogger.fatal({ checks: startupCheck.checks }, "Critical startup dependencies are not ready. Exiting.");
        process.exit(1);
      }
      appLogger.info("Startup readiness check passed.");
    } catch (error) {
      appLogger.fatal({ error }, "Failed to perform startup check. Exiting.");
      process.exit(1);
    }
  }

  const server = app.listen(port, async () => {
    appLogger.info({ port }, "innov8 backend listening");

    try {
      await eventListenerService.start();
      appLogger.info("EventListenerService started successfully");
    } catch (error) {
      appLogger.error({ error }, "Failed to start EventListenerService");
    }

    queueMetricsService.start();
    appLogger.info("QueueMetricsService started successfully");

    await startReconciliationCron();
    await startTreasuryReconciliationCron();
    await startPiiScanCron();
    await startWebhookSecretPurge();
    await startPilotFeedbackSLACron();
  });

  // Ordered, bounded, logged graceful shutdown.
  // 1. Readiness probes return 503 (createApp wired to orchestrator state)
  // 2. HTTP server drains in-flight requests
  // 3. Event listener drains in-flight poll and logs the last cursor
  // 4. Queue metrics service stops collection
  // 5. BullMQ workers drain active jobs (pause new pickup via worker.close)
  // 6. Queue producer connections close
  // 7. Redis singleton disconnects
  // 8. Prisma/Postgres disconnects
  const shutdown = async (signal: string) => {
    const services: Shutdownable[] = [
      {
        name: "event-listener",
        stop: async () => {
          await eventListenerService.drain();
        },
      },
      {
        name: "queue-metrics-service",
        stop: async () => {
          queueMetricsService.stop();
        },
      },
      {
        name: "bullmq-workers",
        stop: async () => {
          const results = await workerShutdownManager.drainWorkers();
          const failed = results.filter((r) => r.status !== "drained");
          if (failed.length > 0) {
            throw new Error(
              `Workers did not drain cleanly: ${failed.map((f) => `${f.name} (${f.status})`).join(", ")}`,
            );
          }
        },
      },
      {
        name: "dead-letter-queues",
        stop: async () => {
          await closeDeadLetterQueues();
        },
      },
      {
        name: "queue-connections",
        stop: async () => {
          await closeAllQueues();
        },
      },
      {
        name: "redis",
        stop: async () => {
          await redis.quit();
        },
      },
      { name: "database", stop: () => prisma.$disconnect() },
    ];
    await shutDownOrchestrator.shutdown(signal, server, services);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

bootstrap().catch((error) => {
  appLogger.fatal({ error }, "Fatal bootstrap error");
  process.exit(1);
});
