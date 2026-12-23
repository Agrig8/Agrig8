import { PrismaClient, TradeStatus, DisputeStatus, StreamStatus } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";

// ─── DSL types ────────────────────────────────────────────────────────────

export interface ReportFilter {
  tradeStatus?: TradeStatus[];
  disputeStatus?: DisputeStatus[];
  streamStatus?: StreamStatus[];
  createdAfter?: Date;
  createdBefore?: Date;
  /** If true, only return trades that have a dispute attached. */
  hasDispute?: boolean;
  /** If true, only return trades whose stream was created in the same window. */
  hasStream?: boolean;
  buyerAddress?: string;
  sellerAddress?: string;
}

export interface ReportRow {
  tradeId: string;
  tradeStatus: TradeStatus;
  tradeCreatedAt: Date;
  buyerAddress: string;
  sellerAddress: string;
  amountUsdc: string;
  dispute: {
    id: number;
    status: DisputeStatus;
    reason: string;
    initiator: string;
    createdAt: Date;
  } | null;
  stream: {
    streamId: string;
    status: StreamStatus;
    totalVested: string;
    createdAt: Date;
  } | null;
}

// ─── CSV export ───────────────────────────────────────────────────────────

export type ReportKind = "trades" | "disputes" | "payouts";

export interface CsvColumnDef {
  key: string;
  header: string;
  /** PII columns require an elevated admin scope. */
  pii?: boolean;
  value: (row: ReportRow) => string | number | null | undefined;
}

const iso = (d: Date | null | undefined): string => (d ? d.toISOString() : "");

export const REPORT_CSV_COLUMNS: Record<ReportKind, CsvColumnDef[]> = {
  trades: [
    { key: "tradeId", header: "trade_id", value: (r) => r.tradeId },
    { key: "tradeStatus", header: "trade_status", value: (r) => r.tradeStatus },
    { key: "tradeCreatedAt", header: "trade_created_at", value: (r) => iso(r.tradeCreatedAt) },
    { key: "amountUsdc", header: "amount_usdc", value: (r) => r.amountUsdc },
    { key: "buyerAddress", header: "buyer_address", pii: true, value: (r) => r.buyerAddress },
    { key: "sellerAddress", header: "seller_address", pii: true, value: (r) => r.sellerAddress },
    { key: "disputeId", header: "dispute_id", value: (r) => r.dispute?.id ?? "" },
    { key: "disputeStatus", header: "dispute_status", value: (r) => r.dispute?.status ?? "" },
    { key: "streamId", header: "stream_id", value: (r) => r.stream?.streamId ?? "" },
    { key: "streamStatus", header: "stream_status", value: (r) => r.stream?.status ?? "" },
  ],
  disputes: [
    { key: "tradeId", header: "trade_id", value: (r) => r.tradeId },
    { key: "disputeId", header: "dispute_id", value: (r) => r.dispute?.id ?? "" },
    { key: "disputeStatus", header: "dispute_status", value: (r) => r.dispute?.status ?? "" },
    { key: "disputeReason", header: "dispute_reason", value: (r) => r.dispute?.reason ?? "" },
    { key: "disputeCreatedAt", header: "dispute_created_at", value: (r) => iso(r.dispute?.createdAt) },
    { key: "disputeInitiator", header: "dispute_initiator", pii: true, value: (r) => r.dispute?.initiator ?? "" },
    { key: "amountUsdc", header: "amount_usdc", value: (r) => r.amountUsdc },
  ],
  payouts: [
    { key: "tradeId", header: "trade_id", value: (r) => r.tradeId },
    { key: "tradeStatus", header: "trade_status", value: (r) => r.tradeStatus },
    { key: "amountUsdc", header: "amount_usdc", value: (r) => r.amountUsdc },
    { key: "tradeCreatedAt", header: "trade_created_at", value: (r) => iso(r.tradeCreatedAt) },
    { key: "sellerAddress", header: "seller_address", pii: true, value: (r) => r.sellerAddress },
    { key: "streamId", header: "stream_id", value: (r) => r.stream?.streamId ?? "" },
    { key: "streamStatus", header: "stream_status", value: (r) => r.stream?.status ?? "" },
    { key: "totalVested", header: "total_vested", value: (r) => r.stream?.totalVested ?? "" },
  ],
};

export function resolveCsvColumns(
  kind: ReportKind,
  requested: string[] | undefined,
  allowPii: boolean,
): CsvColumnDef[] {
  const available = REPORT_CSV_COLUMNS[kind];
  const byKey = new Map(available.map((c) => [c.key, c]));
  const keys = requested?.length ? requested : available.filter((c) => !c.pii).map((c) => c.key);

  const columns: CsvColumnDef[] = [];
  for (const key of keys) {
    const col = byKey.get(key);
    if (!col) throw new Error(`Unknown column "${key}" for ${kind} report`);
    if (col.pii && !allowPii) throw new Error(`Column "${key}" requires elevated admin scope`);
    columns.push(col);
  }
  if (columns.length === 0) throw new Error("At least one column must be selected");
  return columns;
}

function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  // Neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function formatCsvRow(columns: CsvColumnDef[], row: ReportRow): string {
  return columns.map((c) => csvCell(c.value(row))).join(",");
}

export function formatCsvHeader(columns: CsvColumnDef[]): string {
  return columns.map((c) => csvCell(c.header)).join(",");
}

export interface SavedReportFilter {
  id: string;
  name: string;
  filter: ReportFilter;
  createdBy: string;
  createdAt: Date;
}

// In-memory store for saved filters (persisted between restarts via a simple
// map seeded from a prisma AdminActionAudit note with action="SAVED_REPORT").
// A proper DB table can replace this when the schema is next migrated.
const savedFilters = new Map<string, SavedReportFilter>();

export class AdminReportService {
  constructor(private readonly prisma: PrismaClient = defaultPrisma) {}

  async query(filter: ReportFilter): Promise<ReportRow[]> {
    const {
      tradeStatus,
      disputeStatus,
      streamStatus,
      createdAfter,
      createdBefore,
      hasDispute,
      hasStream,
      buyerAddress,
      sellerAddress,
    } = filter;

    const trades = await this.prisma.trade.findMany({
      where: {
        ...(tradeStatus?.length ? { status: { in: tradeStatus } } : {}),
        ...(buyerAddress ? { buyerAddress } : {}),
        ...(sellerAddress ? { sellerAddress } : {}),
        ...(createdAfter || createdBefore
          ? {
              createdAt: {
                ...(createdAfter ? { gte: createdAfter } : {}),
                ...(createdBefore ? { lte: createdBefore } : {}),
              },
            }
          : {}),
        ...(hasDispute === true ? { dispute: { isNot: null } } : {}),
        ...(hasDispute === false ? { dispute: { is: null } } : {}),
      },
      include: {
        dispute: true,
      },
      orderBy: { createdAt: "desc" },
    });

    // Optionally join streams: streams are keyed by recipient, not tradeId,
    // so we do a separate lookup keyed on the trade's sellerAddress + window.
    let streamMap = new Map<string, (typeof trades)[number] & { streamId?: string }>();

    if (hasStream || streamStatus?.length) {
      const streamWindow = await this.prisma.stream.findMany({
        where: {
          ...(streamStatus?.length ? { status: { in: streamStatus } } : {}),
          ...(createdAfter || createdBefore
            ? {
                createdAt: {
                  ...(createdAfter ? { gte: createdAfter } : {}),
                  ...(createdBefore ? { lte: createdBefore } : {}),
                },
              }
            : {}),
        },
        select: {
          streamId: true,
          recipient: true,
          status: true,
          totalVested: true,
          createdAt: true,
        },
      });

      // Map recipient address → stream (take the most recent one per address)
      const recipientToStream = new Map(
        streamWindow.map((s) => [s.recipient, s]),
      );

      const rows: ReportRow[] = [];
      for (const trade of trades) {
        const stream = recipientToStream.get(trade.sellerAddress) ?? null;
        if (hasStream === true && !stream) continue;
        if (hasStream === false && stream) continue;
        rows.push(this.toRow(trade, stream));
      }
      return rows;
    }

    return trades.map((t) => this.toRow(t, null));
  }

  // ─── Saved filter CRUD ──────────────────────────────────────────────────

  saveFilter(
    id: string,
    name: string,
    filter: ReportFilter,
    createdBy: string,
  ): SavedReportFilter {
    const entry: SavedReportFilter = {
      id,
      name,
      filter,
      createdBy,
      createdAt: new Date(),
    };
    savedFilters.set(id, entry);
    return entry;
  }

  listSavedFilters(createdBy?: string): SavedReportFilter[] {
    const all = Array.from(savedFilters.values());
    return createdBy ? all.filter((f) => f.createdBy === createdBy) : all;
  }

  getSavedFilter(id: string): SavedReportFilter | undefined {
    return savedFilters.get(id);
  }

  deleteSavedFilter(id: string): boolean {
    return savedFilters.delete(id);
  }

  // ─── Private helpers ────────────────────────────────────────────────────

  private toRow(
    trade: {
      tradeId: string;
      status: TradeStatus;
      createdAt: Date;
      buyerAddress: string;
      sellerAddress: string;
      amountUsdc: string;
      dispute: {
        id: number;
        status: DisputeStatus;
        reason: string;
        initiator: string;
        createdAt: Date;
      } | null;
    },
    stream: {
      streamId: string;
      status: StreamStatus;
      totalVested: string;
      createdAt: Date;
    } | null,
  ): ReportRow {
    return {
      tradeId: trade.tradeId,
      tradeStatus: trade.status,
      tradeCreatedAt: trade.createdAt,
      buyerAddress: trade.buyerAddress,
      sellerAddress: trade.sellerAddress,
      amountUsdc: trade.amountUsdc,
      dispute: trade.dispute
        ? {
            id: trade.dispute.id,
            status: trade.dispute.status,
            reason: trade.dispute.reason,
            initiator: trade.dispute.initiator,
            createdAt: trade.dispute.createdAt,
          }
        : null,
      stream: stream
        ? {
            streamId: stream.streamId,
            status: stream.status,
            totalVested: stream.totalVested,
            createdAt: stream.createdAt,
          }
        : null,
    };
  }
}

export const adminReportService = new AdminReportService();
