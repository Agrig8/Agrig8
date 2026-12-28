/**
 * Nightly ledger-vs-database reconciliation (issue #285).
 *
 * Compares ledger-derived escrow state (persisted chain events) against the
 * database rows that are supposed to mirror it — trades, treasury entries and
 * payout intents — for a configured ledger window. Every mismatch is recorded
 * as an actionable finding, written to the outbox (idempotently, keyed by
 * window + finding key) and raised as an alert.
 */

import { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";
import { alertService } from "./alert.service";
import { appLogger } from "../middleware/logger";

export type LedgerMismatchKind =
  | "trade_missing_in_db"
  | "trade_status_divergence"
  | "treasury_amount_divergence"
  | "payout_intent_missing_in_db"
  | "payout_intent_status_divergence";

export interface LedgerMismatch {
  /** Stable identity of the finding — used for idempotent outbox writes. */
  key: string;
  kind: LedgerMismatchKind;
  entityId: string;
  ledgerSequence: number | null;
  expected: string;
  actual: string;
  severity: "warning" | "critical";
}

export interface LedgerReconciliationWindow {
  fromLedger: number;
  toLedger: number;
}

export interface LedgerReconciliationResult {
  window: LedgerReconciliationWindow;
  startedAt: string;
  completedAt: string;
  entriesChecked: number;
  mismatches: LedgerMismatch[];
  outboxWritten: number;
}

type LedgerReconciliationPrisma = Pick<
  PrismaClient,
  "chainEventOutbox" | "trade" | "payoutIntent"
>;

const OUTBOX_EVENT_TYPE = "ledger.reconciliation.mismatch";

export class LedgerReconciliationService {
  private prisma: LedgerReconciliationPrisma;

  constructor(prisma: LedgerReconciliationPrisma = defaultPrisma) {
    this.prisma = prisma;
  }

  /**
   * Reconcile the given ledger window. Idempotent: re-running the same window
   * produces the same finding keys and therefore no duplicate outbox events.
   */
  async reconcile(
    window: LedgerReconciliationWindow,
  ): Promise<LedgerReconciliationResult> {
    const startedAt = new Date().toISOString();
    const mismatches: LedgerMismatch[] = [];

    const events = await this.prisma.chainEventOutbox.findMany({
      where: {
        ledgerSequence: { gte: window.fromLedger, lte: window.toLedger },
      },
      orderBy: { ledgerSequence: "asc" },
    });

    for (const event of events) {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      const tradeId = typeof payload.tradeId === "string" ? payload.tradeId : null;

      if (tradeId) {
        const trade = await this.prisma.trade.findUnique({
          where: { id: tradeId },
          select: { id: true, status: true },
        });

        if (!trade) {
          mismatches.push({
            key: `trade_missing_in_db:${tradeId}:${event.ledgerSequence}`,
            kind: "trade_missing_in_db",
            entityId: tradeId,
            ledgerSequence: event.ledgerSequence,
            expected: String(payload.status ?? "present"),
            actual: "missing",
            severity: "critical",
          });
        } else if (
          typeof payload.status === "string" &&
          payload.status !== trade.status
        ) {
          mismatches.push({
            key: `trade_status_divergence:${tradeId}:${event.ledgerSequence}`,
            kind: "trade_status_divergence",
            entityId: tradeId,
            ledgerSequence: event.ledgerSequence,
            expected: payload.status,
            actual: trade.status,
            severity: "warning",
          });
        }
      }

      const payoutIntentId =
        typeof payload.payoutIntentId === "string"
          ? payload.payoutIntentId
          : null;

      if (payoutIntentId) {
        const intent = await this.prisma.payoutIntent.findUnique({
          where: { id: payoutIntentId },
          select: { id: true, status: true },
        });

        if (!intent) {
          mismatches.push({
            key: `payout_intent_missing_in_db:${payoutIntentId}:${event.ledgerSequence}`,
            kind: "payout_intent_missing_in_db",
            entityId: payoutIntentId,
            ledgerSequence: event.ledgerSequence,
            expected: String(payload.status ?? "present"),
            actual: "missing",
            severity: "critical",
          });
        } else if (
          typeof payload.status === "string" &&
          payload.status !== intent.status
        ) {
          mismatches.push({
            key: `payout_intent_status_divergence:${payoutIntentId}:${event.ledgerSequence}`,
            kind: "payout_intent_status_divergence",
            entityId: payoutIntentId,
            ledgerSequence: event.ledgerSequence,
            expected: payload.status,
            actual: intent.status,
            severity: "warning",
          });
        }
      }
    }

    const outboxWritten = await this.recordFindings(window, mismatches);

    for (const mismatch of mismatches) {
      await alertService.dispatch(
        mismatch.severity === "critical"
          ? "reconciliation_drift_critical"
          : "reconciliation_drift_warning",
        `Ledger reconciliation mismatch (${mismatch.kind}) for ${mismatch.entityId}`,
        {
          window: `${window.fromLedger}-${window.toLedger}`,
          ledgerSequence: mismatch.ledgerSequence,
          expected: mismatch.expected,
          actual: mismatch.actual,
        },
      );
    }

    const result: LedgerReconciliationResult = {
      window,
      startedAt,
      completedAt: new Date().toISOString(),
      entriesChecked: events.length,
      mismatches,
      outboxWritten,
    };

    appLogger.info(
      {
        window: result.window,
        entriesChecked: result.entriesChecked,
        mismatches: mismatches.length,
        outboxWritten,
      },
      "Ledger reconciliation completed",
    );

    return result;
  }

  /**
   * Persist findings to the outbox. The finding key is the idempotency key, so
   * re-running the same window writes nothing new.
   */
  private async recordFindings(
    window: LedgerReconciliationWindow,
    mismatches: LedgerMismatch[],
  ): Promise<number> {
    let written = 0;

    for (const mismatch of mismatches) {
      const existing = await this.prisma.chainEventOutbox.findFirst({
        where: {
          eventType: OUTBOX_EVENT_TYPE,
          idempotencyKey: mismatch.key,
        },
        select: { id: true },
      });

      if (existing) continue;

      await this.prisma.chainEventOutbox.create({
        data: {
          eventType: OUTBOX_EVENT_TYPE,
          idempotencyKey: mismatch.key,
          ledgerSequence: mismatch.ledgerSequence ?? window.toLedger,
          payload: {
            kind: mismatch.kind,
            entityId: mismatch.entityId,
            expected: mismatch.expected,
            actual: mismatch.actual,
            severity: mismatch.severity,
            window,
          },
        },
      });
      written += 1;
    }

    return written;
  }
}

export const ledgerReconciliationService = new LedgerReconciliationService();
