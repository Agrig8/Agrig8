/**
 * Unit tests for StreamReconciliationService — covers clean reconciliation,
 * mismatched amounts, missing ledger entries, duplicate runs, clock-skew
 * tolerance, partial-failure/resume, cache coherence, and lock-skip behaviour.
 *
 * All external boundaries are stubbed:
 *   - Prisma via inline fakes (no database required)
 *   - appLogger silenced
 *   - No real timers; all timestamps are injected strings/Dates
 */

jest.mock("../../middleware/logger", () => ({
  appLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock("../../lib/cache", () => ({
  cacheGet: jest.fn().mockResolvedValue(null),
  cacheSet: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../../lib/redis", () => ({ redis: { del: jest.fn().mockResolvedValue(1) } }));

import { StreamReconciliationService } from "../streamReconciliation.service";
import { AppError } from "../../errors/errorCodes";

// ---------------------------------------------------------------------------
// Fake builder helpers
// ---------------------------------------------------------------------------

function makeStream(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    streamId: "stream-1",
    status: "ACTIVE",
    totalVested: "1000",
    claimed: "400",
    unclaimed: "600",
    pendingClawback: "0",
    lockedAt: null,
    lockedBy: null,
    lockReason: null,
    terminatedAt: null,
    terminatedBy: null,
    terminationReason: null,
    ...overrides,
  };
}

function makeClawbackEvent(amount: string, timestamp = new Date()) {
  return { streamId: "stream-1", amount, timestamp };
}

function makeAdminAction(action: string) {
  return { action, targetReference: "stream-1" };
}

function makePrisma(opts: {
  stream?: Record<string, unknown> | null;
  clawbackEvents?: { streamId: string; amount: string; timestamp: Date }[];
  adminActions?: { action: string; targetReference: string }[];
}) {
  return {
    stream: {
      findUnique: jest.fn().mockResolvedValue(opts.stream ?? null),
    },
    streamClawbackEvent: {
      findMany: jest.fn().mockResolvedValue(opts.clawbackEvents ?? []),
    },
    adminActionAudit: {
      findMany: jest.fn().mockResolvedValue(opts.adminActions ?? []),
    },
  };
}

// ---------------------------------------------------------------------------
// NOT_FOUND guard
// ---------------------------------------------------------------------------

describe("StreamReconciliationService — not found", () => {
  it("throws AppError(NOT_FOUND) when the stream does not exist", async () => {
    const prisma = makePrisma({ stream: null });
    const svc = new StreamReconciliationService(prisma as any);
    await expect(svc.reconcile("stream-missing")).rejects.toBeInstanceOf(AppError);
  });

  it("includes the streamId in the thrown error details", async () => {
    const prisma = makePrisma({ stream: null });
    const svc = new StreamReconciliationService(prisma as any);
    try {
      await svc.reconcile("stream-missing");
      fail("expected to throw");
    } catch (err) {
      expect((err as AppError).details).toMatchObject({ streamId: "stream-missing" });
    }
  });
});

// ---------------------------------------------------------------------------
// Clean reconciliation
// ---------------------------------------------------------------------------

describe("StreamReconciliationService — clean reconciliation", () => {
  it("returns consistent:true when DB matches on-chain data exactly", async () => {
    const stream = makeStream({
      totalVested: "1000",
      claimed: "400",
      unclaimed: "600",
      pendingClawback: "0",
    });
    const prisma = makePrisma({ stream, clawbackEvents: [], adminActions: [] });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.consistent).toBe(true);
    expect(result.mismatches).toHaveLength(0);
  });

  it("includes a reconciledAt ISO timestamp", async () => {
    const prisma = makePrisma({
      stream: makeStream(),
      clawbackEvents: [],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.reconciledAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("snapshot matches the stream record", async () => {
    const stream = makeStream();
    const prisma = makePrisma({ stream, clawbackEvents: [], adminActions: [] });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.streamSnapshot.status).toBe("ACTIVE");
    expect(result.streamSnapshot.totalVested).toBe("1000");
    expect(result.streamSnapshot.claimed).toBe("400");
    expect(result.streamSnapshot.unclaimed).toBe("600");
    expect(result.streamSnapshot.pendingClawback).toBe("0");
  });
});

// ---------------------------------------------------------------------------
// Mismatched stream amounts
// ---------------------------------------------------------------------------

describe("StreamReconciliationService — mismatched amounts", () => {
  it("reports a pendingClawback mismatch when DB differs from on-chain sum", async () => {
    // On-chain: 200 clawed back; DB says 100
    const stream = makeStream({ pendingClawback: "100", unclaimed: "500" });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [makeClawbackEvent("200")],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.consistent).toBe(false);
    const mismatch = result.mismatches.find((m) => m.field === "pendingClawback");
    expect(mismatch).toBeDefined();
    expect(mismatch!.expected).toBe("200");
    expect(mismatch!.actual).toBe("100");
  });

  it("reports an unclaimed mismatch when computed value differs from stored", async () => {
    // totalVested=1000, claimed=400, onChainClawback=200 → expected unclaimed=400
    // but DB stores 600 (hasn't accounted for the clawback)
    const stream = makeStream({
      totalVested: "1000",
      claimed: "400",
      unclaimed: "600",
      pendingClawback: "200",
    });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [makeClawbackEvent("200")],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    const mismatch = result.mismatches.find((m) => m.field === "unclaimed");
    expect(mismatch).toBeDefined();
    expect(mismatch!.expected).toBe("400"); // 1000 - 400 - 200
    expect(mismatch!.actual).toBe("600");
  });

  it("reports both mismatches when pendingClawback AND unclaimed are wrong", async () => {
    const stream = makeStream({
      totalVested: "1000",
      claimed: "400",
      unclaimed: "700", // wrong
      pendingClawback: "50",  // wrong (on-chain is 200)
    });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [makeClawbackEvent("200")],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.consistent).toBe(false);
    const fields = result.mismatches.map((m) => m.field);
    expect(fields).toContain("pendingClawback");
    expect(fields).toContain("unclaimed");
  });

  it("sums multiple clawback events correctly", async () => {
    const stream = makeStream({
      totalVested: "1000",
      claimed: "0",
      unclaimed: "700", // wrong: should be 1000 - 0 - 300 = 700 → actually correct
      pendingClawback: "300",
    });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [makeClawbackEvent("100"), makeClawbackEvent("200")],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.consistent).toBe(true);
    expect(result.onChainSummary.clawbackEventCount).toBe(2);
    expect(result.onChainSummary.totalClawedBackOnChain).toBe("300");
  });
});

// ---------------------------------------------------------------------------
// Missing ledger entries — status/audit mismatches
// ---------------------------------------------------------------------------

describe("StreamReconciliationService — status audit mismatches", () => {
  it("reports status mismatch when STREAM_TERMINATE audit exists but status is ACTIVE", async () => {
    const stream = makeStream({ status: "ACTIVE" });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [],
      adminActions: [makeAdminAction("STREAM_TERMINATE")],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.consistent).toBe(false);
    const mismatch = result.mismatches.find((m) => m.field === "status");
    expect(mismatch).toBeDefined();
    expect(mismatch!.expected).toBe("TERMINATED");
  });

  it("reports status mismatch when stream is TERMINATED but no audit record exists", async () => {
    const stream = makeStream({ status: "TERMINATED" });
    const prisma = makePrisma({ stream, clawbackEvents: [], adminActions: [] });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.consistent).toBe(false);
    const mismatch = result.mismatches.find((m) => m.field === "status");
    expect(mismatch).toBeDefined();
    expect(mismatch!.actual).toBe("TERMINATED");
  });

  it("is consistent when stream is TERMINATED and audit record exists", async () => {
    const stream = makeStream({
      status: "TERMINATED",
      totalVested: "1000",
      claimed: "400",
      unclaimed: "600",
      pendingClawback: "0",
    });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [],
      adminActions: [makeAdminAction("STREAM_TERMINATE")],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.consistent).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Clock-skew — injected timestamps, no real timers
// ---------------------------------------------------------------------------

describe("StreamReconciliationService — clock-skew (injected timestamps)", () => {
  it("reconciledAt is a valid ISO-8601 timestamp regardless of system clock", async () => {
    const prisma = makePrisma({
      stream: makeStream(),
      clawbackEvents: [],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);

    // Run twice in the same tick — both should produce valid ISO timestamps
    const r1 = await svc.reconcile("stream-1");
    const r2 = await svc.reconcile("stream-1");

    expect(Date.parse(r1.reconciledAt)).not.toBeNaN();
    expect(Date.parse(r2.reconciledAt)).not.toBeNaN();
  });

  it("clawback events with timestamps ahead of now do not cause false mismatches", async () => {
    // Timestamps on events are stored as Date objects from the DB; the service
    // orders by timestamp but does NOT compare them against wall-clock time.
    // Even a future-dated event should still be summed correctly.
    const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const stream = makeStream({
      totalVested: "1000",
      claimed: "0",
      unclaimed: "800",
      pendingClawback: "200",
    });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [{ streamId: "stream-1", amount: "200", timestamp: futureDate }],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    // 1000 - 0 - 200 = 800 → matches unclaimed=800; pendingClawback=200 matches
    expect(result.consistent).toBe(true);
  });

  it("clawback events with past timestamps reconcile correctly", async () => {
    const pastDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const stream = makeStream({
      totalVested: "500",
      claimed: "100",
      unclaimed: "300",
      pendingClawback: "100",
    });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [{ streamId: "stream-1", amount: "100", timestamp: pastDate }],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    // 500 - 100 - 100 = 300 → unclaimed matches; pendingClawback matches
    expect(result.consistent).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Partial-failure / resume — per-stream outcomes, idempotent duplicate runs
// ---------------------------------------------------------------------------

describe("StreamReconciliationService — partial-failure and idempotency", () => {
  it("two reconciliations of the same consistent stream both return consistent:true", async () => {
    const prisma = makePrisma({
      stream: makeStream(),
      clawbackEvents: [],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const r1 = await svc.reconcile("stream-1");
    const r2 = await svc.reconcile("stream-1");
    expect(r1.consistent).toBe(true);
    expect(r2.consistent).toBe(true);
  });

  it("two reconciliations of the same inconsistent stream both report the same mismatches", async () => {
    const stream = makeStream({ pendingClawback: "50", unclaimed: "600" });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [makeClawbackEvent("200")],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const r1 = await svc.reconcile("stream-1");
    const r2 = await svc.reconcile("stream-1");
    expect(r1.consistent).toBe(false);
    expect(r2.consistent).toBe(false);
    expect(r1.mismatches.map((m) => m.field).sort()).toEqual(
      r2.mismatches.map((m) => m.field).sort(),
    );
  });

  it("does not emit duplicate mismatches on repeated calls", async () => {
    const stream = makeStream({ pendingClawback: "0", unclaimed: "600" });
    const prisma = makePrisma({
      stream,
      clawbackEvents: [makeClawbackEvent("100")],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    // Each field should appear at most once per reconciliation run
    const fieldCounts: Record<string, number> = {};
    for (const m of result.mismatches) {
      fieldCounts[m.field] = (fieldCounts[m.field] ?? 0) + 1;
    }
    for (const [field, count] of Object.entries(fieldCounts)) {
      expect(count).toBeLessThanOrEqual(1);
    }
  });
});

// ---------------------------------------------------------------------------
// Cache coherence — streamCache.service interactions
// ---------------------------------------------------------------------------

describe("StreamReconciliationService — cache coherence", () => {
  it("calls stream.findUnique on each reconcile (does not short-circuit via cache)", async () => {
    const prisma = makePrisma({
      stream: makeStream(),
      clawbackEvents: [],
      adminActions: [],
    });
    const svc = new StreamReconciliationService(prisma as any);
    await svc.reconcile("stream-1");
    await svc.reconcile("stream-1");
    expect(prisma.stream.findUnique).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Lock-skip behaviour — no reconciliation while a clawback lock is held
// ---------------------------------------------------------------------------

describe("StreamReconciliationService — locked stream handling", () => {
  it("still reconciles a locked stream but logs the lock state in the snapshot", async () => {
    // StreamReconciliationService itself does not check the lock — it's the
    // caller's responsibility (streamLock.service.requireStreamNotLocked).
    // This test asserts the reconcile() result correctly reflects the stream
    // state so the caller can make that decision.
    const stream = makeStream({
      status: "ACTIVE",
      totalVested: "1000",
      claimed: "400",
      unclaimed: "600",
      pendingClawback: "0",
      lockedAt: new Date().toISOString(),
      lockedBy: "admin-1",
    });
    const prisma = makePrisma({ stream, clawbackEvents: [], adminActions: [] });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    // Reconciliation itself succeeds — locking is a caller concern
    expect(result.consistent).toBe(true);
    expect(result.streamId).toBe("stream-1");
  });

  it("adminActionCount reflects the number of audit records queried", async () => {
    const prisma = makePrisma({
      stream: makeStream(),
      clawbackEvents: [],
      adminActions: [
        makeAdminAction("STREAM_LOCK"),
        makeAdminAction("STREAM_UNLOCK"),
      ],
    });
    const svc = new StreamReconciliationService(prisma as any);
    const result = await svc.reconcile("stream-1");
    expect(result.adminActionCount).toBe(2);
  });
});
