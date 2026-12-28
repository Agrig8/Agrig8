import { PrismaClient, TradeStatus } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";
import { ContractService } from "./contract.service";
import { createTradeInputSchema, fieldErrors } from "../schemas/domain/trade";

export class TradeTemplateNotFoundError extends Error {
  status = 404;
  constructor() {
    super("Trade template not found");
    this.name = "TradeTemplateNotFoundError";
  }
}

export class TradeTemplateValidationError extends Error {
  status = 400;
  constructor(public readonly fields: Record<string, string>) {
    super("Trade template no longer satisfies current trade policy");
    this.name = "TradeTemplateValidationError";
  }
}

export type TradeTemplateInput = {
  name: string;
  sellerAddress: string;
  amountUsdc: string;
  buyerLossBps: number;
  sellerLossBps: number;
};

export type BulkTemplateItemResult =
  | { index: number; status: "created"; id: number; name: string }
  | { index: number; status: "conflict"; name: string; errors: Record<string, string> }
  | { index: number; status: "invalid"; errors: Record<string, string> };

export type BulkCreateResult = {
  results: BulkTemplateItemResult[];
  createdCount: number;
  failedCount: number;
};

export const BULK_TEMPLATE_CHUNK_SIZE = 50;

type TemplateDatabase = Pick<PrismaClient, "tradeTemplate" | "trade">;

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

function toTemplateInput(raw: unknown): TradeTemplateInput | null {
  if (typeof raw !== "object" || raw === null) return null;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.name !== "string" ||
    typeof candidate.sellerAddress !== "string" ||
    typeof candidate.amountUsdc !== "string" ||
    typeof candidate.buyerLossBps !== "number" ||
    typeof candidate.sellerLossBps !== "number"
  ) {
    return null;
  }
  return {
    name: candidate.name,
    sellerAddress: candidate.sellerAddress,
    amountUsdc: candidate.amountUsdc,
    buyerLossBps: candidate.buyerLossBps,
    sellerLossBps: candidate.sellerLossBps,
  };
}

export class TradeTemplateService {
  constructor(
    private readonly prisma: TemplateDatabase = defaultPrisma,
    private readonly contractService = new ContractService(),
  ) {}

  async save(userAddress: string, input: TradeTemplateInput) {
    const normalizedUser = userAddress.toLowerCase();
    return this.prisma.tradeTemplate.upsert({
      where: { userAddress_name: { userAddress: normalizedUser, name: input.name } },
      create: {
        userAddress: normalizedUser,
        name: input.name,
        sellerAddress: input.sellerAddress.toLowerCase(),
        amountUsdc: input.amountUsdc,
        buyerLossBps: input.buyerLossBps,
        sellerLossBps: input.sellerLossBps,
      },
      update: {
        sellerAddress: input.sellerAddress.toLowerCase(),
        amountUsdc: input.amountUsdc,
        buyerLossBps: input.buyerLossBps,
        sellerLossBps: input.sellerLossBps,
      },
    });
  }

  async list(userAddress: string) {
    return this.prisma.tradeTemplate.findMany({
      where: { userAddress: userAddress.toLowerCase() },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    });
  }

  /**
   * Bulk-create trade templates for a user.
   *
   * Each item is validated independently against the shared trade input schema
   * (the same validator used when creating a trade from a template). Valid items
   * are inserted in transactional chunks; a duplicate name for the same user is
   * reported as a per-item conflict instead of aborting the batch.
   */
  async bulkCreate(
    userAddress: string,
    items: unknown[],
    options: { chunkSize?: number } = {},
  ): Promise<BulkCreateResult> {
    const normalizedUser = userAddress.toLowerCase();
    const chunkSize = Math.max(1, options.chunkSize ?? BULK_TEMPLATE_CHUNK_SIZE);
    const results: BulkTemplateItemResult[] = new Array(items.length);

    const pending: Array<{ index: number; input: TradeTemplateInput }> = [];
    const seenNames = new Set<string>();

    items.forEach((raw, index) => {
      const input = toTemplateInput(raw);
      if (!input) {
        results[index] = {
          index,
          status: "invalid",
          errors: { template: "Template payload is malformed" },
        };
        return;
      }

      const validation = createTradeInputSchema.safeParse({
        sellerAddress: input.sellerAddress.toUpperCase(),
        amountUsdc: input.amountUsdc,
        buyerLossBps: input.buyerLossBps,
        sellerLossBps: input.sellerLossBps,
      });
      if (!validation.success) {
        results[index] = {
          index,
          status: "invalid",
          errors: fieldErrors(validation.error),
        };
        return;
      }

      if (seenNames.has(input.name)) {
        results[index] = {
          index,
          status: "conflict",
          name: input.name,
          errors: { name: "Duplicate template name in batch" },
        };
        return;
      }
      seenNames.add(input.name);
      pending.push({ index, input });
    });

    for (let start = 0; start < pending.length; start += chunkSize) {
      const chunk = pending.slice(start, start + chunkSize);
      const names = chunk.map((entry) => entry.input.name);

      const existing = await this.prisma.tradeTemplate.findMany({
        where: { userAddress: normalizedUser, name: { in: names } },
        select: { name: true },
      });
      const existingNames = new Set(existing.map((row) => row.name));

      const toInsert = chunk.filter((entry) => {
        if (existingNames.has(entry.input.name)) {
          results[entry.index] = {
            index: entry.index,
            status: "conflict",
            name: entry.input.name,
            errors: { name: "Template name already exists" },
          };
          return false;
        }
        return true;
      });

      if (toInsert.length === 0) continue;

      try {
        const created = await this.prisma.$transaction(
          toInsert.map((entry) =>
            this.prisma.tradeTemplate.create({
              data: {
                userAddress: normalizedUser,
                name: entry.input.name,
                sellerAddress: entry.input.sellerAddress.toLowerCase(),
                amountUsdc: entry.input.amountUsdc,
                buyerLossBps: entry.input.buyerLossBps,
                sellerLossBps: entry.input.sellerLossBps,
              },
            }),
          ),
        );

        created.forEach((row, i) => {
          const entry = toInsert[i];
          results[entry.index] = {
            index: entry.index,
            status: "created",
            id: row.id,
            name: row.name,
          };
        });
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
        // A concurrent insert raced with this chunk: fall back to per-item
        // inserts so only the conflicting item is reported as a conflict.
        for (const entry of toInsert) {
          try {
            const row = await this.prisma.tradeTemplate.create({
              data: {
                userAddress: normalizedUser,
                name: entry.input.name,
                sellerAddress: entry.input.sellerAddress.toLowerCase(),
                amountUsdc: entry.input.amountUsdc,
                buyerLossBps: entry.input.buyerLossBps,
                sellerLossBps: entry.input.sellerLossBps,
              },
            });
            results[entry.index] = {
              index: entry.index,
              status: "created",
              id: row.id,
              name: row.name,
            };
          } catch (itemError) {
            if (!isUniqueConstraintError(itemError)) throw itemError;
            results[entry.index] = {
              index: entry.index,
              status: "conflict",
              name: entry.input.name,
              errors: { name: "Template name already exists" },
            };
          }
        }
      }
    }

    const createdCount = results.filter((r) => r.status === "created").length;
    return {
      results,
      createdCount,
      failedCount: results.length - createdCount,
    };
  }

  async createTradeFromTemplate(templateId: number, userAddress: string) {
    const buyerAddress = userAddress.toLowerCase();
    const template = await this.prisma.tradeTemplate.findFirst({
      where: { id: templateId, userAddress: buyerAddress },
    });
    if (!template) throw new TradeTemplateNotFoundError();

    // Templates may predate current policy: re-run trade creation validation.
    // The stored seller address is lowercased; the canonical schema expects uppercase keys.
    const validation = createTradeInputSchema.safeParse({
      sellerAddress: template.sellerAddress.toUpperCase(),
      amountUsdc: template.amountUsdc,
      buyerLossBps: template.buyerLossBps,
      sellerLossBps: template.sellerLossBps,
    });
    if (!validation.success) {
      throw new TradeTemplateValidationError(fieldErrors(validation.error));
    }

    const { tradeId, unsignedXdr } = await this.contractService.buildCreateTradeTx({
      buyerAddress,
      sellerAddress: template.sellerAddress,
      amountUsdc: template.amountUsdc,
      buyerLossBps: template.buyerLossBps,
      sellerLossBps: template.sellerLossBps,
    });
    await this.prisma.trade.create({
      data: {
        tradeId,
        buyerAddress,
        sellerAddress: template.sellerAddress,
        amountUsdc: template.amountUsdc,
        buyerLossBps: template.buyerLossBps,
        sellerLossBps: template.sellerLossBps,
        status: TradeStatus.PENDING_SIGNATURE,
      },
    });

    return { tradeId, unsignedXdr, templateId: template.id };
  }
}
