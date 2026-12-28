"use client";
import { useMemo, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { formatNaira, formatNumber } from "@/lib/i18n";
import { evaluateCurrencyInput, useCurrencyInput } from "@/hooks/useCurrencyInput";
import { CurrencyInput } from "@/components/ui";
import { STELLAR_ASSETS, type AssetInfo } from "@/lib/stellar/assets";
import type { InputCurrencyCode } from "@/lib/currencies";
import { useTrade, type TradeData } from "../TradeContext";
import { validateStep1 } from "../validation";
import { loadTemplates, type TradeTemplate } from "@/lib/tradeTemplates";

const COMMODITIES = ["Maize", "Rice", "Sorghum", "Millet", "Cassava", "Yam", "Groundnut", "Soybean"];
const UNITS = ["kg", "tonnes", "bags (50kg)", "bags (100kg)"];

const PRICE_ASSETS: Record<InputCurrencyCode, AssetInfo> = {
  NGN: { ...STELLAR_ASSETS.NGN, decimals: 0 },
  cNGN: {
    code: "cNGN",
    symbol: "cNGN",
    name: "cNGN (Naira stablecoin)",
    decimals: 2,
    type: "credit_alphanum4",
  },
};

function evaluatePrice(value: string, currency: InputCurrencyCode) {
  return evaluateCurrencyInput(value, {
    asset: PRICE_ASSETS[currency],
    currency,
  });
}

function TemplatePicker({
  onTemplateApplied,
}: {
  onTemplateApplied: (templateData: Partial<TradeData>) => void;
}) {
  const { loadTemplate } = useTrade();
  const [templates] = useState<TradeTemplate[]>(() => loadTemplates());
  const [selected, setSelected] = useState("");

  if (templates.length === 0) return null;

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const id = e.target.value;
    if (!id) return;
    const template = templates.find((tmpl) => tmpl.id === id);
    if (template) {
      loadTemplate(template.data);
      onTemplateApplied(template.data);
    }
    setSelected("");
  };

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="template-picker" className="text-sm text-text-secondary">
        {t("trade.startFromTemplate")}
      </label>
      <select
        id="template-picker"
        data-testid="template-picker"
        value={selected}
        onChange={handleChange}
        className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
      >
        <option value="">{t("trade.useTemplate")}</option>
        {templates.map((tmpl) => (
          <option key={tmpl.id} value={tmpl.id}>
            {tmpl.name}
          </option>
        ))}
      </select>
      <p className="text-xs text-text-muted mt-0.5">
        {t("trade.templateHint")}
      </p>
    </div>
  );
}

export default function Step1Details() {
  const { data, update, setStep } = useTrade();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  const priceCurrency: InputCurrencyCode = data.currency === "cNGN" ? "cNGN" : "NGN";
  const priceAsset = useMemo(() => PRICE_ASSETS[priceCurrency], [priceCurrency]);

  const [priceText, setPriceText] = useState(data.pricePerUnit);

  const handlePriceChange = (next: string) => {
    setPriceText(next);
    const evaluated = evaluatePrice(next, priceCurrency);
    if (evaluated.isValid || evaluated.rawValue === "") {
      update({
        pricePerUnit: evaluated.rawValue,
        pricePerUnitMinorUnits: evaluated.stroops ?? undefined,
      });
    }
  };

  const priceInput = useCurrencyInput({
    asset: priceAsset,
    currency: priceCurrency,
    value: priceText,
    onValueChange: handlePriceChange,
  });

  const handleTemplateApplied = (templateData: Partial<TradeData>) => {
    const nextPrice = templateData.pricePerUnit;
    if (nextPrice === undefined) return;
    const nextCurrency: InputCurrencyCode =
      templateData.currency === "cNGN" || templateData.currency === "NGN"
        ? templateData.currency
        : priceCurrency;
    setPriceText(nextPrice);
    const evaluated = evaluatePrice(nextPrice, nextCurrency);
    if (evaluated.isValid || evaluated.rawValue === "") {
      update({
        pricePerUnit: evaluated.rawValue,
        pricePerUnitMinorUnits: evaluated.stroops ?? undefined,
      });
    }
  };

  const qty = parseFloat(data.quantity);
  const price = priceInput.isValid ? parseFloat(priceInput.rawValue) : NaN;
  const totalValue = !isNaN(qty) && !isNaN(price) ? qty * price : NaN;

  const totalDisplay = isNaN(totalValue)
    ? "—"
    : data.currency === "NGN"
      ? formatNaira(totalValue)
      : `${formatNumber(totalValue, { maximumFractionDigits: 2 })} USDC`;

  const isQtyValid = data.quantity !== "" && !isNaN(qty) && qty > 0;
  const isPriceValid =
    priceInput.isValid && priceInput.rawValue !== "" && !isNaN(price) && price > 0;
  const isAddressValid =
    data.sellerAddress !== "" &&
    StrKey.isValidEd25519PublicKey(data.sellerAddress.trim());

  const valid =
    data.commodity !== "" && isQtyValid && isPriceValid && isAddressValid;

  const handleBlur = (field: string) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const errs = validateStep1(data as unknown as Record<string, unknown>);
    setErrors((prev) => ({
      ...prev,
      [field]: errs[field] || "",
    }));
  };

  const handleContinue = () => {
    const allTouched: Record<string, boolean> = {};
    for (const key of ["commodity", "quantity", "unit", "pricePerUnit", "currency", "sellerAddress"]) {
      allTouched[key] = true;
    }
    setTouched(allTouched);
    const errs = validateStep1(data as unknown as Record<string, unknown>);
    setErrors(errs);
    if (Object.keys(errs).length === 0) {
      setStep(2);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <TemplatePicker onTemplateApplied={handleTemplateApplied} />

      <div className="flex flex-col gap-1">
        <label htmlFor="commodity" className="text-sm text-text-secondary">{t("trade.commodity")}</label>
        <select
          id="commodity"
          value={data.commodity}
          aria-invalid={Boolean(errors.commodity && touched.commodity)}
          aria-describedby={errors.commodity && touched.commodity ? "commodity-error" : undefined}
          onChange={(e) => { update({ commodity: e.target.value }); setErrors((prev) => ({ ...prev, commodity: "" })); }}
          onBlur={() => handleBlur("commodity")}
          className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
        >
          <option value="">{t("trade.selectCommodity")}</option>
          {COMMODITIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        {errors.commodity && touched.commodity && (
          <p id="commodity-error" role="alert" aria-live="polite" className="text-status-danger text-xs mt-1">
            <span className="mr-1" aria-hidden="true">⚠</span>{errors.commodity}
          </p>
        )}
      </div>

      <div className="flex gap-4">
        <div className="flex flex-col gap-1 flex-1">
          <label htmlFor="quantity" className="text-sm text-text-secondary">{t("trade.quantity")}</label>
          <input
            id="quantity"
            type="number"
            min="0"
            placeholder="e.g. 500"
            value={data.quantity}
            aria-invalid={Boolean(errors.quantity && touched.quantity)}
            aria-describedby={errors.quantity && touched.quantity ? "quantity-error" : undefined}
            onChange={(e) => { update({ quantity: e.target.value }); setErrors((prev) => ({ ...prev, quantity: "" })); }}
            onBlur={() => handleBlur("quantity")}
            className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
          />
          {errors.quantity && touched.quantity && (
            <p id="quantity-error" role="alert" aria-live="polite" className="text-status-danger text-xs mt-1">
              <span className="mr-1" aria-hidden="true">⚠</span>{errors.quantity}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1 w-36">
          <label htmlFor="unit" className="text-sm text-text-secondary">{t("trade.unit")}</label>
          <select
            id="unit"
            value={data.unit}
            onChange={(e) => update({ unit: e.target.value })}
            className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
          >
            {UNITS.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex gap-4">
        <div className="flex flex-col gap-1 flex-1">
          <CurrencyInput
            id="price-per-unit"
            label={`Price per unit (${data.currency || "NGN"})`}
            value={priceInput.value}
            onChange={(value) => {
              priceInput.setValue(value);
              setErrors((prev) => ({ ...prev, pricePerUnit: "" }));
            }}
            asset={priceAsset}
            error={
              priceInput.error ??
              (errors.pricePerUnit && touched.pricePerUnit
                ? errors.pricePerUnit
                : null)
            }
            placeholder="e.g. 450"
            onBlur={() => handleBlur("pricePerUnit")}
          />
        </div>
        <div className="flex flex-col gap-1 w-28">
          <label htmlFor="currency" className="text-sm text-text-secondary">{t("trade.currency")}</label>
          <select
            id="currency"
            value={data.currency}
            onChange={(e) => {
              const nextCurrency: InputCurrencyCode =
                e.target.value === "cNGN" ? "cNGN" : "NGN";
              if (priceText.trim() === "") {
                update({ currency: nextCurrency });
                return;
              }
              const evaluated = evaluatePrice(priceText, nextCurrency);
              update({
                currency: nextCurrency,
                ...(evaluated.isValid || evaluated.rawValue === ""
                  ? {
                      pricePerUnit: evaluated.rawValue,
                      pricePerUnitMinorUnits: evaluated.stroops ?? undefined,
                    }
                  : { pricePerUnitMinorUnits: undefined }),
              });
            }}
            className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
          >
            <option value="NGN">NGN</option>
            <option value="cNGN">USDC</option>
          </select>
        </div>
      </div>

      {/* Total preview */}
      <div
        className="flex items-center justify-between rounded-lg bg-bg-elevated px-4 py-3 border border-border-default"
        role="status"
        aria-live="polite"
        aria-label={t("trade.estimatedTotal")}
      >
        <span className="text-sm text-text-secondary">{t("trade.estimatedTotal")}</span>
        <span className="text-gold font-semibold">{totalDisplay}</span>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="seller-address" className="text-sm text-text-secondary">{t("trade.sellerAddress")}</label>
        <input
          id="seller-address"
          type="text"
          placeholder="G..."
          value={data.sellerAddress}
          aria-invalid={Boolean(errors.sellerAddress && touched.sellerAddress)}
          aria-describedby={errors.sellerAddress && touched.sellerAddress ? "seller-address-error" : undefined}
          onChange={(e) => { update({ sellerAddress: e.target.value.trim() }); setErrors((prev) => ({ ...prev, sellerAddress: "" })); }}
          onBlur={() => handleBlur("sellerAddress")}
          className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary font-mono text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
        />
        {errors.sellerAddress && touched.sellerAddress && (
          <p id="seller-address-error" role="alert" aria-live="polite" className="text-status-danger text-xs mt-1">
            <span className="mr-1" aria-hidden="true">⚠</span>{errors.sellerAddress}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="buyer-address" className="text-sm text-text-secondary">{t("trade.buyerAddress")}</label>
        <input
          id="buyer-address"
          type="text"
          placeholder="G..."
          value={data.buyerAddress}
          aria-invalid={Boolean(errors.buyerAddress && touched.buyerAddress)}
          aria-describedby={errors.buyerAddress && touched.buyerAddress ? "buyer-address-error" : undefined}
          onChange={(e) => { update({ buyerAddress: e.target.value.trim() }); setErrors((prev) => ({ ...prev, buyerAddress: "" })); }}
          onBlur={() => handleBlur("buyerAddress")}
          className="bg-bg-input border border-border-default rounded-md px-4 py-3 text-text-primary font-mono text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
        />
        {errors.buyerAddress && touched.buyerAddress && (
          <p id="buyer-address-error" role="alert" aria-live="polite" className="text-status-danger text-xs mt-1">
            <span className="mr-1" aria-hidden="true">⚠</span>{errors.buyerAddress}
          </p>
        )}
      </div>

      <button
        disabled={!valid}
        onClick={handleContinue}
        className="mt-2 h-12 rounded-full bg-gradient-gold-cta text-text-inverse font-semibold transition-opacity disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
      >
        {t("trade.continueToNegotiation")}
      </button>
    </div>
  );
}
