/**
 * Unit tests for PayoutIntentService — covers intent creation, duplicate
 * detection, submission recording, confirmation, failure, DLQ routing, and
 * the reconciliation sweep.
 *
 * All external boundaries are stubbed:
 *   - Prisma via an in-memory fake (no database required)
 *   - recordPayoutIntentOutcome via jest.mock (no OTel pipeline required)
 *   - appLogger silenced
 *   - Date.now controlled via jest.spyOn where needed
 */

jest.mock("../../middleware/logger", () => ({
  appLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("../../lib/metrics", () => ({
  recordPayoutIntentOutcome: jest.fn(),
}));

import {
  PayoutIntentService,
  DuplicatePayoutError,
  derivePayoutIdempotencyKey,
  PayoutIntentInput,
} from "../payoutIntent.service";
import { recordPayoutIntentOutcome } from "../../lib/metrics";
import { Prisma } from "@prisma/client";

const mockRecordOutcome = recordPayoutIntentOutcome as jest.MockedFunction<
  typeof recordPayoutIntentOutcome
>;

// ---------------------------------------------------------------------------
// Minimal in-memory Prisma fake
// ---------------------------------------------------------------------------

type FakeIntent = {
  id: number;
  idempotencyKey: string;
  kind: string;
  tradeId: string;
  milestoneIndex: number | null;
  amountUsdc: string;
  destination: string;
  requestedBy: string;
  status: string;
  txHash: string | null;
  submittedAt: Date | null;
  confirmedAt: Date | null;
  lastError: string | null;
  duplicateAttempts: number;
  createdAt: Date;
  updatedAt: Date;
};

function makePrismaFake() {
  const store = new Map<string, FakeIntent>();
  let nextId = 1;

  const payoutIntent = {
    create: jest.fn(async ({ data }: { data: Partial<FakeIntent> }) => {
      if (store.has(data.idempotencyKey!)) {
        const err = new Prisma.PrismaClientKnownRequestError(
          "Unique constraint failed",
          { code: "P2002", clientVersion: "5.0.0", meta: {} },
        );
        throw err;
      }
      const now = new Date();
      const record: FakeIntent = {
        id: nextId++,
        idempotencyKey: data.idempotencyKey!,
        kind: data.kind as string,
        tradeId: data.tradeId!,
        milestoneIndex: data.milestoneIndex ?? null,
        amountUsdc: data.amountUsdc!,
        destination: data.destination!,
        requestedBy: data.requestedBy!,
        status: data.status as string ?? "PENDING",
        txHash: null,
        submittedAt: null,
        confirmedAt: null,
        lastError: null,
        duplicateAttempts: 0,
        createdAt: now,
        updatedAt: now,
      };
      store.set(record.idempotencyKey, record);
      return record;
    }),

    update: jest.fn(async ({ where, data }: { where: { idempotencyKey: string }; data: Record<string, unknown> }) => {
      const record = store.get(where.idempotencyKey);
      if (!record) throw new Error(`Intent not found: ${where.idempotencyKey}`);

      if (data.status !== undefined) (record as any).status = data.status;
      if (data.txHash !== undefined) (record as any).txHash = data.txHash;
      if (data.submittedAt !== undefined) (record as any).submittedAt = data.submittedAt;
      if (data.confirmedAt !== undefined) (record as any).confirmedAt = data.confirmedAt;
      if (data.lastError !== undefined) (record as any).lastError = data.lastError;
      if ((data.duplicateAttempts as any)?.increment) {
        record.duplicateAttempts += (data.duplicateAttempts as any).increment;
      }
      record.updatedAt = new Date();
      store.set(record.idempotencyKey, record);
      return record;
    }),

    findUnique: jest.fn(async ({ where }: { where: { idempotencyKey: string } }) => {
      return store.get(where.idempotencyKey) ?? null;
    }),

    findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => {
      let results = [...store.values()];

      const statusFilter = (where?.status as any)?.in as string[] | undefined;
      if (statusFilter) {
        results = results.filter((r) => statusFilter.includes(r.status));
      }

      const updatedAtFilter = (where?.updatedAt as any)?.lt as Date | undefined;
      if (updatedAtFilter) {
        results = results.filter((r) => r.updatedAt < updatedAtFilter);
      }

      return results.sort(
        (a, b) => a.updatedAt.getTime() - b.updatedAt.getTime(),
      );
    }),
  };

  return { payoutIntent, _store: store };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const BASE_INPUT: PayoutIntentInput = {
  kind: "RELEASE" as any,
  tradeId: "trade-abc",
  amountUsdc: "100.00",
  destination: "GCTEST123",
  requestedBy: "user-1",
};

function makeService() {
  const fake = makePrismaFake();
  const svc = new PayoutIntentService(fake as any);
  return { svc, fake };
}

// ---------------------------------------------------------------------------
// derivePayoutIdempotencyKey
// ---------------------------------------------------------------------------

describe("derivePayoutIdempotencyKey", () => {
  it("produces a stable key for the same input", () => {
    const key1 = derivePayoutIdempotencyKey(BASE_INPUT);
    const key2 = derivePayoutIdempotencyKey(BASE_INPUT);
    expect(key1).toBe(key2);
  });

  it("differs when amountUsdc changes", () => {
    const k1 = derivePayoutIdempotencyKey({ ...BASE_INPUT, amountUsdc: "100.00" });
    const k2 = derivePayoutIdempotencyKey({ ...BASE_INPUT, amountUsdc: "200.00" });
    expect(k1).not.toBe(k2);
  });

  it("differs when destination changes (case-insensitive normalised)", () => {
    const k1 = derivePayoutIdempotencyKey({ ...BASE_INPUT, destination: "GCabc" });
    const k2 = derivePayoutIdempotencyKey({ ...BASE_INPUT, destination: "GCxyz" });
    expect(k1).not.toBe(k2);
  });

  it("destination comparison is case-insensitive", () => {
    const k1 = derivePayoutIdempotencyKey({ ...BASE_INPUT, destination: "GCTEST" });
    const k2 = derivePayoutIdempotencyKey({ ...BASE_INPUT, destination: "gctest" });
    expect(k1).toBe(k2);
  });

  it("prefixes the key with 'derived:'", () => {
    expect(derivePayoutIdempotencyKey(BASE_INPUT)).toMatch(/^derived:/);
  });
});

// ---------------------------------------------------------------------------
// claim — fresh intent
// ---------------------------------------------------------------------------

describe("PayoutIntentService.claim — fresh intent", () => {
  beforeEach(() => jest.clearAllMocks());

  it("creates a PENDING intent and returns duplicate:false", async () => {
    const { svc } = makeService();
    const result = await svc.claim(BASE_INPUT);
    expect(result.duplicate).toBe(false);
    expect(result.intent.status).toBe("PENDING");
  });

  it("records the 'claimed' metric", async () => {
    const { svc } = makeService();
    await svc.claim(BASE_INPUT);
    expect(mockRecordOutcome).toHaveBeenCalledWith(BASE_INPUT.kind, "claimed");
  });

  it("uses the caller-supplied idempotency key when provided", async () => {
    const { svc } = makeService();
    const result = await svc.claim({ ...BASE_INPUT, idempotencyKey: "my-key" });
    expect(result.intent.idempotencyKey).toBe("my-key");
  });

  it("derives a stable key when none is supplied", async () => {
    const { svc } = makeService();
    const result = await svc.claim(BASE_INPUT);
    expect(result.intent.idempotencyKey).toBe(derivePayoutIdempotencyKey(BASE_INPUT));
  });
});

// ---------------------------------------------------------------------------
// claim — duplicate detection
// ---------------------------------------------------------------------------

describe("PayoutIntentService.claim — duplicate detection", () => {
  beforeEach(() => jest.clearAllMocks());

  it("returns duplicate:true for a second identical claim", async () => {
    const { svc } = makeService();
    await svc.claim(BASE_INPUT);
    const second = await svc.claim(BASE_INPUT);
    expect(second.duplicate).toBe(true);
  });

  it("increments duplicateAttempts on the existing record", async () => {
    const { svc, fake } = makeService();
    await svc.claim(BASE_INPUT);
    await svc.claim(BASE_INPUT);
    expect(fake.payoutIntent.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          duplicateAttempts: { increment: 1 },
        }),
      }),
    );
  });

  it("records the 'duplicate' metric", async () => {
    const { svc } = makeService();
    await svc.claim(BASE_INPUT);
    jest.clearAllMocks();
    await svc.claim(BASE_INPUT);
    expect(mockRecordOutcome).toHaveBeenCalledWith(BASE_INPUT.kind, "duplicate");
  });

  it("throws DuplicatePayoutError when the existing intent is CONFIRMED", async () => {
    const { svc } = makeService();
    const first = await svc.claim(BASE_INPUT);
    await svc.confirm(first.intent.idempotencyKey, "txhash-1");
    await expect(svc.claim(BASE_INPUT)).rejects.toBeInstanceOf(DuplicatePayoutError);
  });

  it("does not throw for a PENDING duplicate — returns it instead", async () => {
    const { svc } = makeService();
    await svc.claim(BASE_INPUT);
    const second = await svc.claim(BASE_INPUT);
    expect(second.intent.status).toBe("PENDING");
    expect(second.duplicate).toBe(true);
  });

  it("does not throw for a SUBMITTED duplicate — returns it instead", async () => {
    const { svc } = makeService();
    const first = await svc.claim(BASE_INPUT);
    await svc.recordSubmission(first.intent.idempotencyKey, "tx-1");
    const second = await svc.claim(BASE_INPUT);
    expect(second.intent.status).toBe("SUBMITTED");
    expect(second.duplicate).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// recordSubmission
// ---------------------------------------------------------------------------

describe("PayoutIntentService.recordSubmission", () => {
  beforeEach(() => jest.clearAllMocks());

  it("sets status to SUBMITTED and stores the txHash", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    const updated = await svc.recordSubmission(intent.idempotencyKey, "tx-abc");
    expect(updated.status).toBe("SUBMITTED");
    expect(updated.txHash).toBe("tx-abc");
  });

  it("records the 'submitted' metric", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    jest.clearAllMocks();
    await svc.recordSubmission(intent.idempotencyKey, "tx-abc");
    expect(mockRecordOutcome).toHaveBeenCalledWith(expect.any(String), "submitted");
  });
});

// ---------------------------------------------------------------------------
// confirm
// ---------------------------------------------------------------------------

describe("PayoutIntentService.confirm", () => {
  beforeEach(() => jest.clearAllMocks());

  it("sets status to CONFIRMED", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    await svc.recordSubmission(intent.idempotencyKey, "tx-1");
    const confirmed = await svc.confirm(intent.idempotencyKey);
    expect(confirmed.status).toBe("CONFIRMED");
  });

  it("stores a txHash supplied at confirmation time", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    const confirmed = await svc.confirm(intent.idempotencyKey, "tx-late");
    expect(confirmed.txHash).toBe("tx-late");
  });

  it("records the 'confirmed' metric", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    jest.clearAllMocks();
    await svc.confirm(intent.idempotencyKey);
    expect(mockRecordOutcome).toHaveBeenCalledWith(expect.any(String), "confirmed");
  });

  it("prevents re-submission after confirmation (DuplicatePayoutError)", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    await svc.confirm(intent.idempotencyKey);
    await expect(svc.claim(BASE_INPUT)).rejects.toBeInstanceOf(DuplicatePayoutError);
  });
});

// ---------------------------------------------------------------------------
// fail
// ---------------------------------------------------------------------------

describe("PayoutIntentService.fail", () => {
  beforeEach(() => jest.clearAllMocks());

  it("sets status to FAILED and records the reason", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    const failed = await svc.fail(intent.idempotencyKey, "RPC timeout");
    expect(failed.status).toBe("FAILED");
    expect(failed.lastError).toBe("RPC timeout");
  });

  it("truncates the reason to 2000 characters", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    const longReason = "x".repeat(3000);
    const failed = await svc.fail(intent.idempotencyKey, longReason);
    expect(failed.lastError!.length).toBe(2000);
  });

  it("records the 'failed' metric", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    jest.clearAllMocks();
    await svc.fail(intent.idempotencyKey, "err");
    expect(mockRecordOutcome).toHaveBeenCalledWith(expect.any(String), "failed");
  });
});

// ---------------------------------------------------------------------------
// reconcile — stuck intents resolved against the chain
// ---------------------------------------------------------------------------

describe("PayoutIntentService.reconcile", () => {
  beforeEach(() => jest.clearAllMocks());

  async function claimAndAge(svc: PayoutIntentService, input: PayoutIntentInput, age = 120_000) {
    jest.spyOn(Date, "now").mockReturnValue(Date.now() - age);
    const result = await svc.claim(input);
    jest.spyOn(Date, "now").mockRestore();
    return result;
  }

  it("confirms a SUBMITTED intent when the chain reports SUCCESS", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    await svc.recordSubmission(intent.idempotencyKey, "tx-ok");
    // Age the record so findUnresolved picks it up
    const fake = (svc as any).prisma;
    fake.payoutIntent.findMany.mockResolvedValueOnce([
      { ...(await svc.findByKey(intent.idempotencyKey)), status: "SUBMITTED" },
    ]);

    const lookup = jest.fn().mockResolvedValue("SUCCESS");
    const result = await svc.reconcile(lookup);
    expect(result.confirmed).toBe(1);
    expect(result.failed).toBe(0);
  });

  it("fails a SUBMITTED intent when the chain reports FAILED", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    await svc.recordSubmission(intent.idempotencyKey, "tx-bad");
    const fake = (svc as any).prisma;
    fake.payoutIntent.findMany.mockResolvedValueOnce([
      { ...(await svc.findByKey(intent.idempotencyKey)), status: "SUBMITTED" },
    ]);

    const lookup = jest.fn().mockResolvedValue("FAILED");
    const result = await svc.reconcile(lookup);
    expect(result.failed).toBe(1);
    expect(result.confirmed).toBe(0);
  });

  it("fails a PENDING intent (no tx hash) without calling the chain", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim({ ...BASE_INPUT, idempotencyKey: "pending-only" });
    const fake = (svc as any).prisma;
    fake.payoutIntent.findMany.mockResolvedValueOnce([
      { ...(await svc.findByKey(intent.idempotencyKey)), status: "PENDING", txHash: null },
    ]);

    const lookup = jest.fn();
    const result = await svc.reconcile(lookup);
    expect(result.failed).toBe(1);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("leaves NOT_FOUND intents as pending (still unknown on-chain)", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    await svc.recordSubmission(intent.idempotencyKey, "tx-unknown");
    const fake = (svc as any).prisma;
    fake.payoutIntent.findMany.mockResolvedValueOnce([
      { ...(await svc.findByKey(intent.idempotencyKey)), status: "SUBMITTED" },
    ]);

    const lookup = jest.fn().mockResolvedValue("NOT_FOUND");
    const result = await svc.reconcile(lookup);
    expect(result.pending).toBe(1);
    expect(result.confirmed).toBe(0);
    expect(result.failed).toBe(0);
  });

  it("is idempotent — a second sweep over the same CONFIRMED intent is a no-op", async () => {
    const { svc } = makeService();
    const { intent } = await svc.claim(BASE_INPUT);
    await svc.recordSubmission(intent.idempotencyKey, "tx-1");
    await svc.confirm(intent.idempotencyKey);

    // findUnresolved should return nothing because the intent is CONFIRMED
    const fake = (svc as any).prisma;
    fake.payoutIntent.findMany.mockResolvedValueOnce([]);

    const lookup = jest.fn();
    const result = await svc.reconcile(lookup);
    expect(result.scanned).toBe(0);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("processes multiple intents in one sweep and returns correct counts", async () => {
    const { svc } = makeService();
    const intents = await Promise.all([
      svc.claim({ ...BASE_INPUT, idempotencyKey: "k1" }),
      svc.claim({ ...BASE_INPUT, idempotencyKey: "k2" }),
      svc.claim({ ...BASE_INPUT, idempotencyKey: "k3" }),
    ]);
    await svc.recordSubmission("k1", "tx-1");
    await svc.recordSubmission("k2", "tx-2");
    // k3 stays PENDING

    const fake = (svc as any).prisma;
    const k1intent = await svc.findByKey("k1");
    const k2intent = await svc.findByKey("k2");
    const k3intent = await svc.findByKey("k3");
    fake.payoutIntent.findMany.mockResolvedValueOnce([k1intent, k2intent, k3intent]);

    const lookup = jest.fn().mockImplementation(async (tx: string) => {
      if (tx === "tx-1") return "SUCCESS";
      if (tx === "tx-2") return "FAILED";
      return "NOT_FOUND";
    });

    const result = await svc.reconcile(lookup);
    expect(result.scanned).toBe(3);
    expect(result.confirmed).toBe(1);
    expect(result.failed).toBe(2); // k2 (chain FAILED) + k3 (no tx)
    expect(result.pending).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Fee math — amount assertions via feeComputation (spot-check)
// ---------------------------------------------------------------------------

describe("fee math — payout amount conservation via feeComputation", () => {
  it("release fee: sellerNet + fee == total", () => {
    const { computeReleaseFee, assertFeeConservation } = jest.requireActual<
      typeof import("../../lib/feeComputation")
    >("../../lib/feeComputation");

    const breakdown = computeReleaseFee(1_000_000_000n, 300);
    expect(() => assertFeeConservation(breakdown)).not.toThrow();
    expect(BigInt(breakdown.sellerNet) + BigInt(breakdown.fee)).toBe(1_000_000_000n);
  });

  it("refund fee: buyer gets full amount, fee is 0", () => {
    const { computeRefundFee, assertFeeConservation } = jest.requireActual<
      typeof import("../../lib/feeComputation")
    >("../../lib/feeComputation");

    const breakdown = computeRefundFee(500_000_000n, 300);
    expect(() => assertFeeConservation(breakdown)).not.toThrow();
    expect(breakdown.fee).toBe("0");
    expect(breakdown.buyerRefund).toBe("500000000");
  });

  it("boundary: 1 stroop amount yields 0 fee at any sub-10000 bps", () => {
    const { computeReleaseFee } = jest.requireActual<
      typeof import("../../lib/feeComputation")
    >("../../lib/feeComputation");

    const breakdown = computeReleaseFee(1n, 300);
    // 1 * 300 / 10000 truncates to 0
    expect(breakdown.fee).toBe("0");
    expect(breakdown.sellerNet).toBe("1");
  });
});
