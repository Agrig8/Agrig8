import { PrismaClient, TradeStatus } from '@prisma/client';
import { prisma as defaultPrisma } from '../lib/db';
import { appLogger } from '../middleware/logger';
import { alertService } from './alert.service';
import { adminAuditService } from './adminAudit.service';

export interface RefundSweepResult {
  scanned: number;
  refunded: number;
  skipped: number;
  failed: number;
}

export interface AgedFundedTrade {
  id: string;
  tradeId: string;
  buyerAddress: string;
  sellerAddress: string;
  amountUsdc: number;
  version: number;
}

/**
 * Automatic refund workflow for FUNDED trades whose escrow deadline has passed.
 *
 * Idempotency: each trade is claimed with a conditional `updateMany` on
 * (id, version, status=FUNDED) before any on-chain call is attempted, so two
 * concurrent workers can never refund the same trade twice. A trade that has
 * already moved out of FUNDED (EXPIRED/CANCELLED/COMPLETED) is skipped.
 */
export class TradeRefundService {
  constructor(private readonly db: PrismaClient = defaultPrisma) {}

  /** Selects FUNDED trades past their escrow deadline. */
  async findAgedFundedTrades(batchSize = 50, now: Date = new Date()): Promise<AgedFundedTrade[]> {
    return this.db.trade.findMany({
      where: {
        status: TradeStatus.FUNDED,
        expiresAt: { lte: now },
        expiredAt: null,
      },
      take: batchSize,
      orderBy: { expiresAt: 'asc' },
      select: {
        id: true,
        tradeId: true,
        buyerAddress: true,
        sellerAddress: true,
        amountUsdc: true,
        version: true,
      },
    });
  }

  /**
   * Claims a single trade for refund. Returns true only for the caller that
   * won the claim; every other caller gets false and must not submit a refund.
   */
  async claimForRefund(trade: AgedFundedTrade, now: Date = new Date()): Promise<boolean> {
    const claimed = await this.db.trade.updateMany({
      where: {
        id: trade.id,
        version: trade.version,
        status: TradeStatus.FUNDED,
        expiredAt: null,
      },
      data: {
        status: TradeStatus.EXPIRED,
        expiredAt: now,
        version: { increment: 1 },
      },
    });
    return claimed.count === 1;
  }

  /**
   * Submits the Soroban expiry-refund call for a claimed trade and records the
   * outcome. The on-chain submission is delegated to the injected submitter so
   * the workflow stays testable and idempotent.
   */
  async refundTrade(
    trade: AgedFundedTrade,
    submitRefund: (trade: AgedFundedTrade) => Promise<{ txHash: string }>,
  ): Promise<{ refunded: boolean; txHash?: string }> {
    try {
      const { txHash } = await submitRefund(trade);
      await adminAuditService.record({
        action: 'trade:auto_refund',
        actorAddress: 'system:auto-refund',
        targetReference: trade.tradeId,
        note: `Auto-refund submitted for aged FUNDED trade (tx ${txHash})`,
      });
      appLogger.info({ tradeId: trade.tradeId, txHash }, 'Aged FUNDED trade refunded');
      return { refunded: true, txHash };
    } catch (err) {
      appLogger.error({ tradeId: trade.tradeId, err }, 'Auto-refund failed for aged FUNDED trade');
      await alertService.dispatch(
        'admin_soroban_tx_failure',
        `Auto-refund failed for trade ${trade.tradeId}`,
        { tradeId: trade.tradeId, amountUsdc: trade.amountUsdc },
      );
      return { refunded: false };
    }
  }

  /** Sweeps aged FUNDED trades, claiming and refunding each idempotently. */
  async sweepAgedFundedTrades(
    submitRefund: (trade: AgedFundedTrade) => Promise<{ txHash: string }>,
    batchSize = 50,
  ): Promise<RefundSweepResult> {
    const now = new Date();
    const result: RefundSweepResult = { scanned: 0, refunded: 0, skipped: 0, failed: 0 };
    const aged = await this.findAgedFundedTrades(batchSize, now);
    result.scanned = aged.length;

    for (const trade of aged) {
      const claimed = await this.claimForRefund(trade, now);
      if (!claimed) {
        result.skipped++;
        continue;
      }
      const outcome = await this.refundTrade(trade, submitRefund);
      if (outcome.refunded) {
        result.refunded++;
      } else {
        result.failed++;
      }
    }

    return result;
  }
}

export const tradeRefundService = new TradeRefundService();
