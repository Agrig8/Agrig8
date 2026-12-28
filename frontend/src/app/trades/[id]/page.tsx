"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { signTransaction } from "@stellar/freighter-api";
import { t } from "@/lib/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useTradeDetail } from "@/hooks/useTradeDetail";
import { useWallet } from "@/hooks/useWallet";
import { useLocale } from "@/hooks/useLocale";
import { api, ApiError } from "@/lib/api";
import { apiConfig } from "@/lib/api";
import { t } from "@/lib/i18n";
import { TxSummaryModal, type TxSummaryItem } from "@/components/ui/TxSummaryModal";
import { ConfirmActionModal } from "@/components/ui/ConfirmActionModal";

function formatDate(dateString: string) {
  return new Date(dateString).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatAddress(address: string) {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function InfoCard({
  title,
  value,
  helper,
}: {
  title: string;
  value: string;
  helper: string;
}) {
  return (
    <div className="rounded-lg border border-border-default bg-bg-card p-4">
      <p className="text-xs uppercase tracking-wide text-text-muted">{title}</p>
      <p className="mt-3 text-lg font-semibold text-text-primary font-mono">{value}</p>
      <p className="mt-2 text-xs text-text-secondary">{helper}</p>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    FUNDED: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    PENDING: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    SETTLED: "bg-blue-500/15 text-blue-400 border-blue-500/30",
    DISPUTED: "bg-red-500/15 text-red-400 border-red-500/30",
    CANCELLED: "bg-zinc-500/15 text-zinc-400 border-zinc-500/30",
  };
  const cls = colors[status.toUpperCase()] ?? "bg-zinc-500/15 text-zinc-400 border-zinc-500/30";
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${cls}`}>
      {status}
    </span>
  );
}

type UserRole = "buyer" | "seller" | "mediator" | "observer";

function deriveRole(
  walletAddress: string | null,
  buyerAddress: string,
  sellerAddress: string,
): UserRole {
  if (!walletAddress) return "observer";
  const addr = walletAddress.toLowerCase();
  if (addr === buyerAddress.toLowerCase()) return "buyer";
  if (addr === sellerAddress.toLowerCase()) return "seller";
  return "observer";
}

function buildSummaryItems(
  actionLabel: string,
  trade: {
    tradeId: string;
    amountCngn: string;
    buyerAddress: string;
    sellerAddress: string;
    status: string;
  },
  role: UserRole,
): TxSummaryItem[] {
  const items: TxSummaryItem[] = [
    { label: t("trade.labelActions"), value: actionLabel },
    { label: t("trade.labelTradeId"), value: trade.tradeId },
    { label: t("trade.labelAmount"),  value: `${trade.amountCngn} cNGN` },
  ];

  if (role === "buyer") {
    items.push({ label: t("trade.labelSeller"), value: trade.sellerAddress });
  } else if (role === "seller") {
    items.push({ label: t("trade.labelBuyer"), value: trade.buyerAddress });
  }

  items.push({ label: t("trade.colStatus"), value: trade.status });

  return items;
}

interface PendingAction {
  label: string;
  unsignedXdr: string;
  summaryItems: TxSummaryItem[];
}

export default function TradeDetailPage() {
  const params = useParams<{ id: string }>();
  const tradeId = params?.id ?? "UNKNOWN";

  const { token, address, isAuthenticated } = useAuth();
  const { trade, loading, error, refetch } = useTradeDetail(tradeId);
  const { balance, asset } = useWallet();
  const { locale } = useLocale();

  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  type DestructiveIntent = "confirm-delivery" | "release-funds" | "initiate-dispute";
  const [destructiveIntent, setDestructiveIntent] = useState<DestructiveIntent | null>(null);
  const [disputeReason, setDisputeReason] = useState("");

  const role: UserRole = trade
    ? deriveRole(address, trade.buyerAddress, trade.sellerAddress)
    : "observer";

  const status = (trade?.status ?? "").toUpperCase();

  async function runAction(
    label: string,
    apiCall: () => Promise<{ unsignedXdr: string }>,
  ) {
    if (!token || !trade) return;

    setActionLoading(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const { unsignedXdr } = await apiCall();
      const summaryItems = buildSummaryItems(label, trade, role);
      setPendingAction({ label, unsignedXdr, summaryItems });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : `${label} failed`;
      setActionError(message);
    } finally {
      setActionLoading(false);
    }
  }

  async function onConfirmSign() {
    if (!pendingAction) return;

    const { label, unsignedXdr } = pendingAction;
    setActionLoading(true);
    setActionError(null);

    try {
      const networkPassphrase = apiConfig.getStellarNetworkPassphrase();

      const result = await signTransaction(unsignedXdr, {
        networkPassphrase,
        address: address ?? undefined,
      });

      if ("error" in result && result.error) {
        throw new Error((result.error as { message?: string }).message ?? "Signing failed");
      }

      setActionSuccess(t("trade.signedSuccess", { label }));
      void refetch();
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : `${label} failed`;
      setActionError(message);
    } finally {
      setActionLoading(false);
      setPendingAction(null);
    }
  }

  function handleDeposit() {
    void runAction(
      t("trade.action.depositFunds", { locale }),
      () => api.trades.deposit(token!, tradeId),
    );
  }

  function handleConfirmDelivery() {
    setDestructiveIntent("confirm-delivery");
  }

  function handleReleaseFunds() {
    setDestructiveIntent("release-funds");
  }

  function handleInitiateDispute() {
    setDisputeReason("");
    setDestructiveIntent("initiate-dispute");
  }

  function executeDestructiveAction() {
    setDestructiveIntent(null);
    if (destructiveIntent === "confirm-delivery") {
      void runAction(
        t("trade.action.confirmDelivery", { locale }),
        () => api.trades.confirmDelivery(token!, tradeId),
      );
    } else if (destructiveIntent === "release-funds") {
      void runAction(
        t("trade.action.releaseFunds", { locale }),
        () => api.trades.releaseFunds(token!, tradeId),
      );
    } else if (destructiveIntent === "initiate-dispute") {
      if (!disputeReason || disputeReason.length < 10) {
        setActionError(t("trade.confirmModal.disputeReasonMinError", { locale }));
        return;
      }
      void runAction(
        t("trade.action.initiateDispute", { locale }),
        () => api.trades.initiateDispute(token!, tradeId, disputeReason, "other"),
      );
    }
  }

  return (
    <div className="px-6 py-8 max-w-6xl mx-auto">
      {/* Confirm Delivery confirmation modal */}
      <ConfirmActionModal
        open={destructiveIntent === "confirm-delivery"}
        onOpenChange={(open) => { if (!open) setDestructiveIntent(null); }}
        title={t("trade.confirmModal.confirmDeliveryTitle", { locale })}
        message={t("trade.confirmModal.confirmDeliveryMessage", { locale })}
        confirmLabel={t("trade.confirmModal.confirmDeliveryLabel", { locale })}
        variant="warning"
        onConfirm={executeDestructiveAction}
        loading={actionLoading}
      />

      {/* Release Funds confirmation modal */}
      <ConfirmActionModal
        open={destructiveIntent === "release-funds"}
        onOpenChange={(open) => { if (!open) setDestructiveIntent(null); }}
        title={t("trade.confirmModal.releaseFundsTitle", { locale })}
        message={t("trade.confirmModal.releaseFundsMessage", { locale })}
        confirmLabel={t("trade.confirmModal.releaseFundsLabel", { locale })}
        variant="danger"
        onConfirm={executeDestructiveAction}
        loading={actionLoading}
      />

      {/* Initiate Dispute confirmation modal */}
      <ConfirmActionModal
        open={destructiveIntent === "initiate-dispute"}
        onOpenChange={(open) => { if (!open) setDestructiveIntent(null); }}
        title={t("trade.confirmModal.initiateDisputeTitle", { locale })}
        message={
          <div className="flex flex-col gap-3">
            <p>{t("trade.confirmModal.initiateDisputeMessage", { locale })}</p>
            <textarea
              className="w-full rounded-md border border-border-default bg-bg-card px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-gold"
              rows={3}
              placeholder={t("trade.confirmModal.initiateDisputePlaceholder", { locale })}
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
              aria-label={t("trade.confirmModal.disputeReasonAriaLabel", { locale })}
            />
          </div>
        }
        confirmLabel={t("trade.confirmModal.initiateDisputeLabel", { locale })}
        variant="danger"
        onConfirm={executeDestructiveAction}
        loading={actionLoading}
      />

      {/* Transaction summary modal shown before Freighter signing */}
      <TxSummaryModal
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
        actionLabel={pendingAction?.label ?? ""}
        items={pendingAction?.summaryItems ?? []}
        onConfirm={() => void onConfirmSign()}
        loading={actionLoading}
      />

      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-semibold text-text-primary">
          {t("trade.label.tradeDetails", { locale })}
        </h1>
        <Link
          href="/trades"
          className="px-3 py-1.5 rounded-md border border-border-default hover:border-border-hover text-text-secondary hover:text-text-primary transition-colors"
        >
          {t("trade.label.backToTrades", { locale })}
        </Link>
      </div>

      {/* Loading state */}
      {loading && (
        <div className="flex items-center justify-center py-12">
          <svg className="animate-spin w-8 h-8 text-gold" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
            <path d="M12 2a10 10 0 0 1 10 10" />
          </svg>
        </div>
      )}

      {error && !loading && (
        <div className="rounded-lg border border-status-danger/20 bg-red-500/10 px-4 py-3 text-center">
          <p className="text-status-danger text-sm">{error}</p>
          <button
            onClick={() => void refetch()}
            className="mt-2 text-xs underline text-text-secondary hover:text-text-primary"
          >
            {t("common.retry", { locale })}
          </button>
        </div>
      )}

      {/* Trade data */}
      {!loading && !error && trade && (
        <div className="space-y-6">
          {/* Identity row */}
          <div className="rounded-lg border border-border-default bg-bg-card p-5">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-text-muted">
                  {t("trade.label.tradeId", { locale })}
                </p>
                <p className="mt-2 text-xl font-semibold text-text-primary font-mono">{trade.tradeId}</p>
                <p className="mt-2 text-xs text-text-muted">
                  {t("trade.label.created", { locale, params: { date: formatDate(trade.createdAt) } })}
                </p>
                <p className="mt-1 text-xs text-text-muted">
                  {t("trade.label.updated", { locale, params: { date: formatDate(trade.updatedAt) } })}
                </p>
              </div>
              <div className="flex flex-col items-start sm:items-end gap-2">
                <StatusBadge status={trade.status} />
                {role !== "observer" && (
                  <span className="text-xs text-text-muted capitalize">
                    {t("trade.label.yourRole", { locale, params: { role } })}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Wallet balance */}
          {isAuthenticated && balance !== null && (
            <div className="rounded-lg border border-border-default bg-bg-card p-4 flex items-center justify-between">
              <p className="text-xs uppercase tracking-wide text-text-muted">
                {t("trade.label.walletBalance", { locale })}
              </p>
              <p className="text-sm font-semibold text-text-primary">
                {balance} {asset}
              </p>
            </div>
          )}

          {/* On-chain + off-chain status panel */}
          <div className="rounded-lg border border-border-default bg-bg-card p-5 space-y-3">
            <p className="text-xs uppercase tracking-wide text-text-muted mb-3">
              {t("trade.label.contractState", { locale })}
            </p>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <span className="text-text-muted">{t("trade.label.offChain", { locale })}</span>{" "}
                <span className="font-medium text-text-primary capitalize">{trade.status.toLowerCase()}</span>
              </div>
              <div>
                <span className="text-text-muted">{t("trade.label.onChain", { locale })}</span>{" "}
                <span className="font-medium text-text-primary capitalize">{trade.status.toLowerCase()}</span>
              </div>
            </div>
          </div>

          {/* Financial summary */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <InfoCard
              title={t("trade.label.amount", { locale })}
              value={`${trade.amountCngn} cNGN`}
              helper={t("trade.label.amountHelper", { locale })}
            />
            <InfoCard
              title={t("trade.label.buyer", { locale })}
              value={formatAddress(trade.buyerAddress)}
              helper={t("trade.label.buyerHelper", { locale })}
            />
            <InfoCard
              title={t("trade.label.seller", { locale })}
              value={formatAddress(trade.sellerAddress)}
              helper={t("trade.label.sellerHelper", { locale })}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <InfoCard
              title={t("trade.label.buyerLossRatio", { locale })}
              value={`${(trade.buyerLossBps / 100).toFixed(2)}%`}
              helper={t("trade.label.buyerLossHelper", { locale })}
            />
            <InfoCard
              title={t("trade.label.sellerLossRatio", { locale })}
              value={`${(trade.sellerLossBps / 100).toFixed(2)}%`}
              helper={t("trade.label.sellerLossHelper", { locale })}
            />
          </div>

          {/* Action feedback */}
          {actionError && (
            <div className="rounded-lg border border-status-danger/20 bg-red-500/10 px-4 py-3 text-sm text-status-danger">
              {actionError}
            </div>
          )}
          {actionSuccess && (
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400">
              {actionSuccess}
            </div>
          )}

          {/* Role-based action buttons */}
          {isAuthenticated && (
            <div className="rounded-lg border border-border-default bg-bg-card p-5">
              <p className="text-xs uppercase tracking-wide text-text-muted mb-4">
                {t("trade.label.actions", { locale })}
              </p>
              <div className="flex flex-wrap gap-3">
                {role === "buyer" && status === "PENDING" && (
                  <button
                    onClick={handleDeposit}
                    disabled={actionLoading}
                    data-testid="action-deposit"
                    className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-text-inverse transition-colors hover:bg-gold-hover disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {actionLoading
                      ? t("trade.action.processing", { locale })
                      : t("trade.action.depositFunds", { locale })}
                  </button>
                )}

                {role === "buyer" && status === "FUNDED" && (
                  <button
                    onClick={handleConfirmDelivery}
                    disabled={actionLoading}
                    data-testid="action-confirm-delivery"
                    className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-text-inverse transition-colors hover:bg-gold-hover disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {actionLoading
                      ? t("trade.action.processing", { locale })
                      : t("trade.action.confirmDelivery", { locale })}
                  </button>
                )}

                {role === "seller" && (status === "FUNDED" || status === "CONFIRMED") && (
                  <button
                    onClick={handleReleaseFunds}
                    disabled={actionLoading}
                    data-testid="action-release-funds"
                    className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-text-inverse transition-colors hover:bg-gold-hover disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {actionLoading
                      ? t("trade.action.processing", { locale })
                      : t("trade.action.releaseFunds", { locale })}
                  </button>
                )}

                {(role === "buyer" || role === "seller") && status === "FUNDED" && (
                  <button
                    onClick={handleInitiateDispute}
                    disabled={actionLoading}
                    data-testid="action-dispute"
                    className="rounded-lg border border-red-500/50 px-4 py-2 text-sm font-semibold text-red-400 transition-colors hover:bg-red-500/10 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {t("trade.action.initiateDispute", { locale })}
                  </button>
                )}

                {role === "mediator" && status === "DISPUTED" && (
                  <p className="text-sm text-text-secondary">
                    {t("trade.label.mediatorNote", {
                      locale,
                      params: { link: t("trade.label.mediatorPanelLink", { locale }) },
                    })}{" "}
                    <Link href="/mediator/disputes" className="underline text-gold hover:text-gold-hover">
                      {t("trade.label.mediatorPanelLink", { locale })}
                    </Link>
                  </p>
                )}

                {role === "observer" && (
                  <p className="text-sm text-text-muted">
                    {t("trade.label.noActionsObserver", { locale })}
                  </p>
                )}

                {(status === "SETTLED" || status === "CANCELLED") && (
                  <p className="text-sm text-text-muted">
                    {t("trade.label.tradeClosed", {
                      locale,
                      params: { status: status.toLowerCase() },
                    })}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Not found */}
      {!loading && !error && !trade && (
        <div className="rounded-lg border border-border-default bg-bg-card dark:bg-surface-1 p-8 text-center">
          <p className="text-text-muted">{t("trade.label.tradeNotFound", { locale })}</p>
        </div>
      )}
    </div>
  );
}
