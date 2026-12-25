"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { StrKey } from "@stellar/stellar-sdk";
import { signTransaction } from "@stellar/freighter-api";
import { t } from "@/lib/i18n";
import { useTrade } from "../TradeContext";
import { useAuth } from "@/hooks/useAuth";
import { api, apiConfig, ApiError } from "@/lib/api";
import { createTradeInputSchema, fieldErrors } from "@/lib/domain-schemas/trade";
import Link from "next/link";
import { LegalDisclaimerModal } from "@/components/ui/LegalDisclaimerModal";
import { useOffline } from "@/hooks/useOffline";
import { useOfflineQueueStore } from "@/stores/offlineQueueStore";
import { useToast, TOAST_CONTRACT } from "@/hooks/useToast";
import { shouldDedup, registerAction } from "@/lib/actionDedup";
import { generateIdempotencyKey } from "@/lib/idempotency";
import { saveTemplate } from "@/lib/tradeTemplates";

type Row = { label: string; value: string };

function ReviewRow({ label, value }: Row) {
  return (
    <div className="flex items-center justify-between py-3 border-b border-border-default last:border-0">
      <span className="text-sm text-text-secondary">{label}</span>
      <span className="text-sm text-text-primary font-medium text-right max-w-[60%] break-all">{value}</span>
    </div>
  );
}

function SaveAsTemplate() {
  const { data } = useTrade();
  const [expanded, setExpanded] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const handleSave = () => {
    if (!templateName.trim()) return;
    setSaving(true);
    saveTemplate(templateName.trim(), {
      commodity: data.commodity,
      quantity: data.quantity,
      unit: data.unit,
      pricePerUnit: data.pricePerUnit,
      currency: data.currency,
      sellerAddress: data.sellerAddress,
      buyerRatio: data.buyerRatio,
      sellerRatio: data.sellerRatio,
      deliveryDays: data.deliveryDays,
      notes: data.notes,
    });
    setSaving(false);
    setSaved(true);
    setTemplateName("");
    setTimeout(() => {
      setSaved(false);
      setExpanded(false);
    }, 2000);
  };

  const handleCancel = () => {
    setExpanded(false);
    setTemplateName("");
    setSaved(false);
  };

  if (!expanded) {
    return (
      <div className="flex justify-start">
        <button
          type="button"
          data-testid="save-template-btn"
          onClick={() => setExpanded(true)}
          className="text-sm text-text-secondary hover:text-text-primary flex items-center gap-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
            <polyline points="17 21 17 13 7 13 7 21" />
            <polyline points="7 3 7 8 15 8" />
          </svg>
          {t("trade.saveAsTemplate")}
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-lg bg-bg-elevated border border-border-default px-4 py-3 flex flex-col gap-3">
      <p className="text-sm text-text-secondary font-medium">{t("trade.saveAsTemplateTitle")}</p>
      {saved ? (
        <p className="text-sm text-emerald font-medium">{t("trade.templateSaved")}</p>
      ) : (
        <>
          <input
            type="text"
            data-testid="template-name-input"
            placeholder={t("trade.templateNamePlaceholder")}
            value={templateName}
            onChange={(e) => setTemplateName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSave()}
            className="bg-bg-input border border-border-default rounded-md px-4 py-2.5 text-text-primary text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || !templateName.trim()}
              className="flex-1 h-9 rounded-full bg-gradient-gold-cta text-text-inverse text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
            >
              {saving ? t("trade.saving") : t("common.save")}
            </button>
            <button
              type="button"
              onClick={handleCancel}
              className="flex-1 h-9 rounded-full border border-border-default text-text-secondary text-sm hover:border-border-hover transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
            >
              {t("common.cancel")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default function Step3Review() {
  const router = useRouter();
  const { data, setStep } = useTrade();
  const { token, isAuthenticated, connectWallet, authenticate, isWalletConnected } = useAuth();
  const { isOffline } = useOffline();
  const enqueue = useOfflineQueueStore((s) => s.enqueue);
  const pendingCount = useOfflineQueueStore((s) => s.queue.length);
  const { addToast, addToastWithCorrelation, updateToast } = useToast();
  const [loading, setLoading] = useState(false);
  const submittingRef = useRef(false);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [tradeId, setTradeId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDisclaimer, setShowDisclaimer] = useState(false);

  const qty = parseFloat(data.quantity);
  const price = parseFloat(data.pricePerUnit);
  const rawAmount = !isNaN(qty) && !isNaN(price) ? qty * price : NaN;

  const total = !isNaN(rawAmount) && rawAmount > 0 ? rawAmount.toLocaleString("en-NG") : "—";

  const amountUsdc = !isNaN(rawAmount) && rawAmount > 0 ? rawAmount.toFixed(7) : "0";

  const isAddressValid =
    data.sellerAddress !== "" &&
    StrKey.isValidEd25519PublicKey(data.sellerAddress.trim());
  const isFormValid =
    data.commodity !== "" &&
    !isNaN(qty) && qty > 0 &&
    !isNaN(price) && price > 0 &&
    !isNaN(rawAmount) && rawAmount > 0 &&
    isAddressValid &&
    data.buyerRatio + data.sellerRatio === 100;

  const buyerLossBps = Math.round(data.buyerRatio * 100);
  const sellerLossBps = Math.round(data.sellerRatio * 100);

  const handleDisclaimerAccept = () => {
    setShowDisclaimer(false);
    void handleSubmit();
  };

  const handleSubmit = async () => {
    const dedupKey = `create-trade:${data.sellerAddress}:${amountUsdc}:${buyerLossBps}`;
    const dedup = shouldDedup(dedupKey);
    if (dedup.dedup || submittingRef.current) return;
    if (!isAuthenticated || !token) {
      setError("Please connect and authenticate your wallet first.");
      return;
    }

    if (!isFormValid) {
      setError("Please complete all required fields with valid values before submitting.");
      return;
    }

    const payload = {
      sellerAddress: data.sellerAddress.trim(),
      amountUsdc,
      buyerLossBps,
      sellerLossBps,
    };
    const parsed = createTradeInputSchema.safeParse(payload);
    if (!parsed.success) {
      const errs = fieldErrors(parsed.error);
      setError(errs._form ?? Object.values(errs)[0] ?? "Trade details are invalid.");
      return;
    }

    const correlationId = `corr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const idempotencyKey = generateIdempotencyKey();
    registerAction(dedupKey, correlationId, idempotencyKey);

    if (isOffline) {
      enqueue({
        type: "create-trade",
        endpoint: "/trades",
        method: "POST",
        body: payload,
        idempotencyKey,
        correlationId,
      });
      addToastWithCorrelation({
        type: "info",
        title: t("trade.offlineQueuedTitle"),
        message: t("trade.offlineQueuedMessage", { commodity: data.commodity, amount: amountUsdc }),
        correlationId,
        duration: 6000,
      });
      setError(null);
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    setError(null);
    addToastWithCorrelation({
      type: "info",
      title: t("trade.submitting"),
      message: t("trade.submittingMessage"),
      correlationId,
      duration: 0,
    });

    try {
      const createResponse = await api.trades.create(token, payload, { idempotencyKey, correlationId });

      setTradeId(createResponse.tradeId);

      const signResult = await signTransaction(createResponse.unsignedXdr, {
        networkPassphrase: apiConfig.getStellarNetworkPassphrase(),
      });

      if (signResult.error !== undefined) {
        throw new Error(signResult.error.message || "Failed to sign transaction");
      }

      const signedXdr = signResult.signedTxXdr;

      const rpcUrl = apiConfig.getStellarRpcUrl();
      const submitResponse = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "sendTransaction",
          params: { transaction: signedXdr },
        }),
      });

      const submitResult = await submitResponse.json();

      if (submitResult.error) {
        throw new Error(submitResult.error.message || "Transaction submission failed");
      }

      setTxHash(submitResult.result?.hash || createResponse.tradeId);
      updateToast(correlationId, {
        type: "success",
        title: "Success",
        message: t("trade.submitSuccess"),
        duration: 5000,
      });
      try { localStorage.removeItem("amana:draft-trade"); } catch {}
    } catch (err) {
      let errorMessage = t("trade.submitError");
      if (err instanceof ApiError) {
        errorMessage = err.message;
      } else if (err instanceof Error) {
        errorMessage = err.message;
      }
      setError(errorMessage);
      updateToast(correlationId, { type: "error", title: "Error", message: errorMessage, duration: 6000 });
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  if (txHash) {
    return (
      <div className="flex flex-col items-center gap-6 py-6 text-center">
        <div className="w-16 h-16 rounded-full bg-emerald-muted flex items-center justify-center">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#34D399" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>
        <div>
          <p className="text-text-primary font-semibold text-lg">{t("trade.successTitle")}</p>
          <p className="text-text-secondary text-sm mt-1">{t("trade.successSubtitle")}</p>
        </div>
        <div className="w-full rounded-lg bg-bg-elevated border border-border-default px-4 py-3 text-left">
          <p className="text-xs text-text-muted mb-1">{t("trade.labelTradeId")}</p>
          <p className="text-emerald font-mono text-sm break-all">{tradeId}</p>
        </div>
        <div className="w-full rounded-lg bg-bg-elevated border border-border-default px-4 py-3 text-left">
          <p className="text-xs text-text-muted mb-1">{t("trade.labelTxHash")}</p>
          <p className="text-emerald font-mono text-sm break-all">{txHash}</p>
        </div>
        <button
          onClick={() => router.push(`/trades/${tradeId}`)}
          className="h-12 w-full flex items-center justify-center rounded-full bg-gradient-gold-cta text-text-inverse font-semibold"
        >
          {t("trade.viewTradeDetails")}
        </button>
        <Link
          href="/trades"
          className="text-sm text-text-secondary hover:text-text-primary"
        >
          {t("trade.viewAllTrades")}
        </Link>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="flex flex-col items-center gap-6 py-6 text-center">
        <div className="w-16 h-16 rounded-full bg-gold/10 flex items-center justify-center">
          <svg className="w-8 h-8 text-gold" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>
        <div>
          <p className="text-text-primary font-semibold text-lg">{t("trade.authRequiredTitle")}</p>
          <p className="text-text-secondary text-sm mt-1">
            {isWalletConnected
              ? t("trade.authRequiredSignIn")
              : t("trade.authRequiredWallet")}
          </p>
        </div>
        <button
          onClick={() => isWalletConnected ? authenticate() : connectWallet()}
          disabled={loading}
          className="h-12 w-full flex items-center justify-center rounded-full bg-gradient-gold-cta text-text-inverse font-semibold disabled:opacity-50"
        >
          {isWalletConnected ? t("trade.signIn") : t("trade.connectWallet")}
        </button>
        <button
          onClick={() => setStep(2)}
          className="text-sm text-text-secondary hover:text-text-primary"
        >
          {t("common.back")}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-lg bg-bg-elevated border border-border-default px-4 divide-y divide-border-default">
        <ReviewRow label={t("trade.labelCommodity")} value={data.commodity} />
        <ReviewRow label={t("trade.labelQuantity")} value={`${data.quantity} ${data.unit}`} />
        <ReviewRow label={t("trade.labelPricePerUnit")} value={`${data.currency} ${data.pricePerUnit}`} />
        <ReviewRow label={t("trade.labelTotalValue")} value={`${data.currency} ${total}`} />
        <ReviewRow label="USDC Amount" value={`${amountUsdc} cNGN`} />
        <ReviewRow label={t("trade.sellerAddress")} value={data.sellerAddress} />
        <ReviewRow
          label={t("trade.lossRatioLegend")}
          value={`${t("trade.labelBuyerLossRatio")} ${data.buyerRatio}% / ${t("trade.labelSellerLossRatio")} ${data.sellerRatio}%`}
        />
        <ReviewRow label={t("trade.labelDeliveryWindow")} value={`${data.deliveryDays} days`} />
        {data.notes && <ReviewRow label={t("trade.labelNotes")} value={data.notes} />}
      </div>

      <SaveAsTemplate />

      <div className="rounded-lg bg-gold-muted border border-gold/20 px-4 py-3 text-sm text-gold">
        By submitting, you authorize a Stellar transaction to create an escrow trade,
        locking {amountUsdc} cNGN in the innov8 escrow contract.
      </div>

      {error && (
        <p role="alert" aria-live="assertive" className="text-status-danger text-sm text-center bg-status-danger/10 border border-status-danger/30 rounded-lg px-4 py-3">
          <span className="mr-2">⚠</span>{error}
        </p>
      )}
      {pendingCount > 0 && (
        <div className="rounded-lg bg-status-warning/10 border border-status-warning/30 px-4 py-3 flex items-center justify-between">
          <span className="text-sm text-status-warning">{pendingCount} queued action(s) will send when online</span>
          <span className="text-xs text-text-muted">Idempotency keys preserved — no duplicates</span>
        </div>
      )}

      <LegalDisclaimerModal
        isOpen={showDisclaimer}
        onAccept={handleDisclaimerAccept}
        onDecline={() => setShowDisclaimer(false)}
        lossRatio={{ buyer: data.buyerRatio * 100, seller: data.sellerRatio * 100 }}
        tradeValueCngn={amountUsdc}
      />

      <div className="flex gap-3">
        <button
          disabled={loading}
          onClick={() => setStep(2)}
          className="flex-1 h-12 rounded-full border border-border-default text-text-secondary hover:border-border-hover transition-colors disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
          aria-label={t("common.back")}
        >
          {t("common.back")}
        </button>
        <button
          disabled={loading || !isFormValid}
          onClick={() => setShowDisclaimer(true)}
          className="flex-1 h-12 rounded-full bg-gradient-gold-cta text-text-inverse font-semibold disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
          aria-label={loading ? "Creating trade, please wait" : "Lock funds and create trade"}
        >
          {loading ? (
            <>
              <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
                <path d="M12 2a10 10 0 0 1 10 10" />
              </svg>
              {t("common.loading")}
            </>
          ) : (
            "Lock Funds & Create Trade"
          )}
        </button>
      </div>
    </div>
  );
}
