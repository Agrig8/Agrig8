import type { TradeRecord } from "../types/trade";

/**
 * In-memory repository for trade records.
 *
 * This module is the single read/write boundary for all trade data in the
 * backend. Every service that needs to query or persist a trade must go through
 * these methods — direct access to the underlying store bypasses access-control
 * scoping enforced at the call sites.
 *
 * **Tenant / user scoping**: callers are responsible for restricting results to
 * the authenticated user's own trades before passing IDs to these methods. The
 * repository itself is intentionally scope-agnostic so it can be reused by
 * admin, mediator, and user-facing call paths. For the allowlist of addresses
 * permitted to act as mediators or admins, see `src/lib/accessControl.ts`.
 *
 * See also: `docs/data-model-relationships.md` — the trade model section links
 * to this repository as the authoritative read/write boundary.
 */

const trades = new Map<string, TradeRecord>();

export const tradeRepository = {
  /**
   * Retrieve a trade by its internal string ID.
   *
   * Returns `null` when no matching record exists, so callers must handle the
   * not-found case explicitly rather than relying on a thrown exception.
   *
   * **Scoping note**: this method returns any trade regardless of buyer or
   * seller address. Callers on user-facing routes must verify that the returned
   * record belongs to the authenticated user before returning it.
   *
   * @param id - The trade's string identifier (coerced from `TradeRecord.id`).
   * @returns The matching `TradeRecord`, or `null` if not found.
   *
   * @example
   * ```ts
   * const trade = tradeRepository.getById(tradeId);
   * if (!trade) throw new AppError(ErrorCode.NOT_FOUND, "Trade not found", 404);
   * if (trade.buyerAddress !== ctx.user.walletAddress) throw new AppError(...);
   * ```
   */
  getById(id: string): TradeRecord | null {
    return trades.get(id) ?? null;
  },

  /**
   * Insert or update a trade record.
   *
   * The record is keyed by `String(record.id)`. If a record with the same ID
   * already exists it is completely replaced — there is no partial-update
   * merge. Callers that need optimistic concurrency must check the existing
   * record's `version` field before calling this method.
   *
   * **Scoping note**: this method has no access restrictions. Admin and
   * mediator paths may upsert any trade. User-facing paths must enforce that
   * the caller is the buyer or seller of the trade before invoking this method.
   * See `src/lib/accessControl.ts` for the mediator/admin allowlist.
   *
   * @param record - The complete `TradeRecord` to store. The `id` field
   *   determines the storage key.
   *
   * @example
   * ```ts
   * tradeRepository.upsert({ ...existing, status: "FUNDED", fundedAt: new Date() });
   * ```
   */
  upsert(record: TradeRecord): void {
    trades.set(String(record.id), record);
  },

  /**
   * Remove all trade records from the in-memory store.
   *
   * **Test helper only** — this method exists so unit tests can reset state
   * between cases. It must not be called in production code paths.
   *
   * @example
   * ```ts
   * afterEach(() => tradeRepository.clear());
   * ```
   */
  clear(): void {
    trades.clear();
  },
};
