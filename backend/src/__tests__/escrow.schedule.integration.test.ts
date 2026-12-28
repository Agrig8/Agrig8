/**
 * Integration coverage for the escrow release-schedule and milestone-release
 * endpoints (#297).
 *
 * Both routers are mounted on a real express app and driven end to end through
 * `authMiddleware` + `validateRequest` + the route handlers, with a stateful
 * in-memory store standing in for the Postgres `escrowReleaseMilestone` table
 * and a fake payout-intent service standing in for Redis-backed idempotency.
 * The store is shared between the two routers, so a schedule created through
 * POST /trades/:id/schedule is the exact schedule the release endpoint reads
 * and mutates — the state transitions asserted below are real transitions, not
 * per-test mocks.
 *
 * Infrastructure note: to run this against ephemeral Postgres/Redis in CI,
 * swap `createStore()` for a PrismaClient pointed at the container's
 * DATABASE_URL and `payoutIntents` for the real PayoutIntentService.
 */

jest.mock("../../services/auth.service", () => ({
  AuthService: {
    validateToken: jest.fn(async (token: string) => {
      const jsonwebtoken = require("jsonwebtoken");
      return jsonwebtoken.decode(token);
    }),
    isTokenRevoked: jest.fn().mockResolvedValue(false),
  },
}));

import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { TradeStatus } from "@prisma/client";
import { createEscrowScheduleRouter } from "../routes/escrow.schedule.routes";
import { createEscrowReleaseRouter } from "../routes/escrow.release.routes";
import { errorHandler } from "../middleware/errorHandler";

jest.setTimeout(30000);

interface MilestoneRow {
  tradeId: string;
  milestoneIndex: number;
  amountUsdc: string;
  dueAt: Date;
  conditionHash: string | null;
  releasedAt: Date | null;
}

/**
 * Minimal stateful stand-in for the escrowReleaseMilestone table. It honours
 * the subset of the Prisma API the two routers use: deleteMany, create,
 * findMany (with orderBy milestoneIndex asc) and count.
 */
function createStore() {
  let rows: MilestoneRow[] = [];

  return {
    rows: () => rows,
    reset: () => {
      rows = [];
    },
    escrowReleaseMilestone: {
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = rows.length;
        rows = rows.filter((row) => row.tradeId !== where.tradeId);
        return { count: before - rows.length };
      }),
      create: jest.fn(async ({ data }: any) => {
        const row: MilestoneRow = {
          tradeId: data.tradeId,
          milestoneIndex: data.milestoneIndex,
          amountUsdc: data.amountUsdc,
          dueAt: data.dueAt,
          conditionHash: data.conditionHash ?? null,
          releasedAt: null,
        };
        rows.push(row);
        return { ...row };
      }),
      findMany: jest.fn(async ({ where }: any) => {
        return rows
          .filter((row) => row.tradeId === where.tradeId)
          .sort((a, b) => a.milestoneIndex - b.milestoneIndex)
          .map((row) => ({ ...row }));
      }),
      count: jest.fn(async ({ where }: any) => {
        return rows.filter((row) => row.tradeId === where.tradeId).length;
      }),
    },
  };
}

describe("Escrow schedule + release integration (#297)", () => {
  const buyerAddress = StellarSdk.Keypair.random().publicKey();
  const sellerAddress = StellarSdk.Keypair.random().publicKey();
  const outsiderAddress = StellarSdk.Keypair.random().publicKey();
  const tradeId = "4294967297";

  const store = createStore();

  const trade = {
    id: 4294967297,
    tradeId,
    buyerAddress,
    sellerAddress,
    status: TradeStatus.FUNDED as TradeStatus,
  };

  const prisma = {
    trade: { findFirst: jest.fn(async () => ({ ...trade })) },
    escrowReleaseMilestone: store.escrowReleaseMilestone,
  } as any;

  const contractService = {
    buildReleaseMilestoneTx: jest.fn(async () => ({ unsignedXdr: "unsigned-xdr-milestone" })),
  };

  // Fake payout-intent service: claims are keyed by trade + milestone so a
  // second release of the same milestone is reported as a duplicate, exactly
  // like the Redis-backed implementation.
  const claimed = new Map<string, { idempotencyKey: string; status: string; txHash: string | null }>();
  const payoutIntents = {
    claim: jest.fn(async (input: any) => {
      const key = `${input.tradeId}:${input.milestoneIndex}`;
      const existing = claimed.get(key);
      if (existing) {
        return { intent: existing, duplicate: true };
      }
      const intent = {
        idempotencyKey: input.idempotencyKey ?? `derived-${key}`,
        status: "PENDING",
        txHash: null,
      };
      claimed.set(key, intent);
      return { intent, duplicate: false };
    }),
  };

  const app = express();
  app.use(express.json());
  app.use("/trades", createEscrowScheduleRouter(prisma));
  app.use("/trades", createEscrowReleaseRouter(prisma, contractService as any, payoutIntents as any));
  app.use(errorHandler);

  function sign(walletAddress: string, jti: string): string {
    const now = Math.floor(Date.now() / 1000);
    return jwt.sign(
      {
        walletAddress,
        jti,
        iss: process.env.JWT_ISSUER,
        aud: process.env.JWT_AUDIENCE,
        nbf: now - 1,
      },
      process.env.JWT_SECRET!,
      { algorithm: "HS256" },
    );
  }

  let buyerToken: string;
  let sellerToken: string;
  let outsiderToken: string;

  beforeAll(() => {
    buyerToken = sign(buyerAddress, "escrow-schedule-buyer-jti");
    sellerToken = sign(sellerAddress, "escrow-schedule-seller-jti");
    outsiderToken = sign(outsiderAddress, "escrow-schedule-outsider-jti");
  });

  beforeEach(() => {
    store.reset();
    claimed.clear();
    jest.clearAllMocks();
    prisma.trade.findFirst.mockResolvedValue({ ...trade });
  });

  const past = new Date(Date.now() - 60_000).toISOString();
  const future = new Date(Date.now() + 86_400_000).toISOString();

  describe("POST /trades/:id/schedule", () => {
    it("creates a schedule and reports the next release date", async () => {
      const res = await request(app)
        .post(`/trades/${tradeId}/schedule`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({
          milestones: [
            { milestoneIndex: 0, amountUsdc: "100.0000000", dueAt: past },
            { milestoneIndex: 1, amountUsdc: "250.5", dueAt: future, conditionHash: "hash-1" },
          ],
        });

      expect(res.status).toBe(201);
      expect(res.body.milestoneCount).toBe(2);
      expect(res.body.nextReleaseDate).toBe(future);
      expect(res.body.milestones[0].released).toBe(false);
      expect(store.rows()).toHaveLength(2);
    });

    it("replaces an existing schedule rather than appending to it", async () => {
      await request(app)
        .post(`/trades/${tradeId}/schedule`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({ milestones: [{ milestoneIndex: 0, amountUsdc: "10", dueAt: future }] });

      const res = await request(app)
        .post(`/trades/${tradeId}/schedule`)
        .set("Authorization", `Bearer ${sellerToken}`)
        .send({
          milestones: [
            { milestoneIndex: 0, amountUsdc: "20", dueAt: future },
            { milestoneIndex: 1, amountUsdc: "30", dueAt: future },
          ],
        });

      expect(res.status).toBe(201);
      expect(store.rows()).toHaveLength(2);
      expect(store.rows().map((r) => r.amountUsdc)).toEqual(["20", "30"]);
    });

    it("rejects a caller who is neither buyer nor seller", async () => {
      const res = await request(app)
        .post(`/trades/${tradeId}/schedule`)
        .set("Authorization", `Bearer ${outsiderToken}`)
        .send({ milestones: [{ milestoneIndex: 0, amountUsdc: "10", dueAt: future }] });

      expect(res.status).toBe(403);
      expect(store.rows()).toHaveLength(0);
    });

    it("rejects a trade that is not CREATED or FUNDED", async () => {
      prisma.trade.findFirst.mockResolvedValue({ ...trade, status: TradeStatus.COMPLETED });

      const res = await request(app)
        .post(`/trades/${tradeId}/schedule`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({ milestones: [{ milestoneIndex: 0, amountUsdc: "10", dueAt: future }] });

      expect(res.status).toBe(400);
      expect(store.rows()).toHaveLength(0);
    });
  });

  describe("GET /trades/:id/schedule", () => {
    it("returns the persisted schedule with released flags", async () => {
      await request(app)
        .post(`/trades/${tradeId}/schedule`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({
          milestones: [
            { milestoneIndex: 0, amountUsdc: "100", dueAt: past },
            { milestoneIndex: 1, amountUsdc: "200", dueAt: future },
          ],
        });

      const res = await request(app)
        .get(`/trades/${tradeId}/schedule`)
        .set("Authorization", `Bearer ${sellerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.milestoneCount).toBe(2);
      expect(res.body.nextReleaseDate).toBe(future);
      expect(res.body.milestones.map((m: any) => m.released)).toEqual([false, false]);
    });
  });

  describe("POST /trades/:id/release/milestone", () => {
    async function seedSchedule() {
      await request(app)
        .post(`/trades/${tradeId}/schedule`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({
          milestones: [
            { milestoneIndex: 0, amountUsdc: "100", dueAt: past },
            { milestoneIndex: 1, amountUsdc: "200", dueAt: future },
          ],
        });
    }

    it("builds a release transaction for a due milestone and returns the idempotency key", async () => {
      await seedSchedule();

      const res = await request(app)
        .post(`/trades/${tradeId}/release/milestone`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .set("Idempotency-Key", "release-key-1")
        .send({ milestoneIndex: 0 });

      expect(res.status).toBe(200);
      expect(res.body.unsignedXdr).toBe("unsigned-xdr-milestone");
      expect(res.body.idempotencyKey).toBe("release-key-1");
      expect(contractService.buildReleaseMilestoneTx).toHaveBeenCalledWith({
        tradeId,
        sourceAddress: buyerAddress,
        milestoneIndex: 0,
      });
    });

    it("rejects a milestone that is not due yet", async () => {
      await seedSchedule();

      const res = await request(app)
        .post(`/trades/${tradeId}/release/milestone`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({ milestoneIndex: 1 });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Milestone is not due yet");
      expect(contractService.buildReleaseMilestoneTx).not.toHaveBeenCalled();
    });

    it("rejects a second release of the same milestone as already in progress", async () => {
      await seedSchedule();

      const first = await request(app)
        .post(`/trades/${tradeId}/release/milestone`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({ milestoneIndex: 0 });
      expect(first.status).toBe(200);

      const second = await request(app)
        .post(`/trades/${tradeId}/release/milestone`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({ milestoneIndex: 0 });

      expect(second.status).toBe(409);
      expect(second.body.error).toBe("A release for this milestone is already in progress");
    });

    it("rejects a caller who is not the buyer or an allowlisted mediator", async () => {
      await seedSchedule();

      const res = await request(app)
        .post(`/trades/${tradeId}/release/milestone`)
        .set("Authorization", `Bearer ${sellerToken}`)
        .send({ milestoneIndex: 0 });

      expect(res.status).toBe(403);
    });

    it("rejects a milestone index outside the schedule", async () => {
      await seedSchedule();

      const res = await request(app)
        .post(`/trades/${tradeId}/release/milestone`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({ milestoneIndex: 9 });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Milestone index is outside the release schedule");
    });

    it("rejects a trade that is not FUNDED or DELIVERED", async () => {
      await seedSchedule();
      prisma.trade.findFirst.mockResolvedValue({ ...trade, status: TradeStatus.CREATED });

      const res = await request(app)
        .post(`/trades/${tradeId}/release/milestone`)
        .set("Authorization", `Bearer ${buyerToken}`)
        .send({ milestoneIndex: 0 });

      expect(res.status).toBe(400);
    });
  });
});
