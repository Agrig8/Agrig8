'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { notFound, useParams } from 'next/navigation';
import {
  buildTradeReceipt,
  canonicalJson,
  renderTradeReceiptText,
  receiptFilename,
  type TradeReceipt,
} from '@/lib/receipt/tradeReceipt';
import { formatCurrency } from '@/lib/currencies';
import type { Trade } from '@/lib/types/trade';

const TERMINAL_STATUSES = new Set(['completed', 'released', 'cancelled', 'refunded', 'disputed']);

function isTerminalTrade(trade: Trade | null | undefined): trade is Trade {
  if (!trade) return false;
  return TERMINAL_STATUSES.has(String(trade.status ?? '').toLowerCase());
}

function formatTimestamp(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toISOString();
}

function formatAmount(amount: number | string | null | undefined, currency: string | undefined): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const numeric = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(numeric)) return '—';
  return formatCurrency(numeric, currency ?? 'USD');
}

interface ReceiptTimelineEntry {
  label: string;
  timestamp: string;
  description?: string;
}

function buildTimelineEntries(receipt: TradeReceipt): ReceiptTimelineEntry[] {
  const entries: ReceiptTimelineEntry[] = [];
  const timeline = (receipt as unknown as { timeline?: Array<Record<string, unknown>> }).timeline;

  if (Array.isArray(timeline) && timeline.length > 0) {
    for (const item of timeline) {
      const label = String(item.label ?? item.event ?? item.status ?? item.type ?? 'Event');
      const timestamp = formatTimestamp(
        (item.timestamp ?? item.createdAt ?? item.occurredAt ?? item.date) as string | number | Date | null,
      );
      const description =
        item.description !== undefined && item.description !== null ? String(item.description) : undefined;
      entries.push({ label, timestamp, description });
    }
    return entries;
  }

  const record = receipt as unknown as Record<string, unknown>;
  const createdAt = record.createdAt ?? record.created_at;
  const releasedAt = record.releasedAt ?? record.released_at;
  const completedAt = record.completedAt ?? record.completed_at;

  if (createdAt) {
    entries.push({ label: 'Trade created', timestamp: formatTimestamp(createdAt as string | number | Date) });
  }
  if (completedAt) {
    entries.push({ label: 'Trade completed', timestamp: formatTimestamp(completedAt as string | number | Date) });
  }
  if (releasedAt) {
    entries.push({ label: 'Funds released', timestamp: formatTimestamp(releasedAt as string | number | Date) });
  }

  return entries;
}

export default function TradeReceiptPage() {
  const params = useParams<{ id: string }>();
  const tradeId = Array.isArray(params?.id) ? params.id[0] : params?.id;

  const [trade, setTrade] = useState<Trade | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadTrade() {
      if (!tradeId) {
        setLoading(false);
        return;
      }
      try {
        setLoading(true);
        const response = await fetch(`/api/trades/${encodeURIComponent(tradeId)}`, {
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) {
          if (response.status === 404) {
            setTrade(null);
            setError(null);
            return;
          }
          throw new Error(`Failed to load trade (${response.status})`);
        }
        const data = (await response.json()) as Trade;
        if (!cancelled) {
          setTrade(data);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load trade');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadTrade();
    return () => {
      cancelled = true;
    };
  }, [tradeId]);

  const receipt = useMemo(() => {
    if (!isTerminalTrade(trade)) return null;
    try {
      return buildTradeReceipt(trade);
    } catch {
      return null;
    }
  }, [trade]);

  const timelineEntries = useMemo(() => (receipt ? buildTimelineEntries(receipt) : []), [receipt]);

  if (loading) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10" aria-busy="true">
        <p role="status">Loading receipt…</p>
      </main>
    );
  }

  if (error) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="text-2xl font-semibold">Receipt unavailable</h1>
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
        <Link href={`/trades/${tradeId ?? ''}`} className="mt-4 inline-block underline">
          Back to trade
        </Link>
      </main>
    );
  }

  if (!isTerminalTrade(trade) || !receipt) {
    notFound();
  }

  const record = receipt as unknown as Record<string, unknown>;
  const currency = String(record.currency ?? (trade as unknown as Record<string, unknown>).currency ?? 'USD');
  const receiptId = String(record.receiptId ?? record.id ?? tradeId ?? '');
  const generatedAt = formatTimestamp(record.generatedAt ?? record.createdAt ?? new Date());

  const buyer = (record.buyer ?? {}) as Record<string, unknown>;
  const seller = (record.seller ?? {}) as Record<string, unknown>;
  const amounts = (record.amounts ?? {}) as Record<string, unknown>;
  const fees = (record.fees ?? {}) as Record<string, unknown>;

  const buyerLabel = String(buyer.name ?? buyer.address ?? buyer.id ?? '—');
  const sellerLabel = String(seller.name ?? seller.address ?? seller.id ?? '—');

  const subtotal = amounts.subtotal ?? amounts.amount ?? record.amount;
  const total = amounts.total ?? record.total ?? subtotal;
  const feeAmount = fees.total ?? fees.fee ?? record.fee ?? 0;

  const releasedAt = formatTimestamp(
    (record.releasedAt ?? record.released_at ?? record.completedAt ?? record.completed_at) as
      | string
      | number
      | Date
      | null,
  );

  function handleDownload() {
    if (!receipt) return;
    const text = renderTradeReceiptText(receipt);
    const json = canonicalJson(receipt);
    const payload = `${text}\n\n${json}\n`;
    const blob = new Blob([payload], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = receiptFilename(receipt);
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function handlePrint() {
    if (typeof window !== 'undefined') {
      window.print();
    }
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-10" data-receipt="true">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Trade receipt</h1>
          <p className="mt-1 text-sm text-gray-600">
            Receipt ID: <span className="font-mono">{receiptId}</span>
          </p>
          <p className="text-sm text-gray-600">
            Generated: <time dateTime={generatedAt}>{generatedAt}</time>
          </p>
        </div>
        <div className="flex gap-2 print:hidden">
          <button
            type="button"
            onClick={handleDownload}
            className="rounded border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50"
          >
            Download receipt
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="rounded border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-50"
          >
            Print
          </button>
        </div>
      </header>

      <section aria-labelledby="receipt-parties-heading" className="mb-8">
        <h2 id="receipt-parties-heading" className="mb-2 text-lg font-semibold">
          Parties
        </h2>
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Parties involved in this trade</caption>
          <thead>
            <tr>
              <th scope="col" className="border-b border-gray-300 px-2 py-1 text-left">
                Role
              </th>
              <th scope="col" className="border-b border-gray-300 px-2 py-1 text-left">
                Party
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="border-b border-gray-200 px-2 py-1 text-left font-medium">
                Buyer
              </th>
              <td className="border-b border-gray-200 px-2 py-1">{buyerLabel}</td>
            </tr>
            <tr>
              <th scope="row" className="border-b border-gray-200 px-2 py-1 text-left font-medium">
                Seller
              </th>
              <td className="border-b border-gray-200 px-2 py-1">{sellerLabel}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section aria-labelledby="receipt-amounts-heading" className="mb-8">
        <h2 id="receipt-amounts-heading" className="mb-2 text-lg font-semibold">
          Amounts and fees
        </h2>
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Amounts, fees and release timestamps for this trade</caption>
          <thead>
            <tr>
              <th scope="col" className="border-b border-gray-300 px-2 py-1 text-left">
                Item
              </th>
              <th scope="col" className="border-b border-gray-300 px-2 py-1 text-left">
                Value
              </th>
              <th scope="col" className="border-b border-gray-300 px-2 py-1 text-left">
                Timestamp
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="border-b border-gray-200 px-2 py-1 text-left font-medium">
                Subtotal
              </th>
              <td className="border-b border-gray-200 px-2 py-1">
                {formatAmount(subtotal as number | string | null | undefined, currency)}
              </td>
              <td className="border-b border-gray-200 px-2 py-1">—</td>
            </tr>
            <tr>
              <th scope="row" className="border-b border-gray-200 px-2 py-1 text-left font-medium">
                Fees
              </th>
              <td className="border-b border-gray-200 px-2 py-1">
                {formatAmount(feeAmount as number | string | null | undefined, currency)}
              </td>
              <td className="border-b border-gray-200 px-2 py-1">—</td>
            </tr>
            <tr>
              <th scope="row" className="border-b border-gray-200 px-2 py-1 text-left font-medium">
                Total
              </th>
              <td className="border-b border-gray-200 px-2 py-1 font-semibold">
                {formatAmount(total as number | string | null | undefined, currency)}
              </td>
              <td className="border-b border-gray-200 px-2 py-1">
                <time dateTime={releasedAt}>{releasedAt}</time>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section aria-labelledby="receipt-timeline-heading" className="mb-8">
        <h2 id="receipt-timeline-heading" className="mb-2 text-lg font-semibold">
          Timeline
        </h2>
        {timelineEntries.length === 0 ? (
          <p className="text-sm text-gray-600">No timeline events recorded.</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">Timeline of events for this trade</caption>
            <thead>
              <tr>
                <th scope="col" className="border-b border-gray-300 px-2 py-1 text-left">
                  Event
                </th>
                <th scope="col" className="border-b border-gray-300 px-2 py-1 text-left">
                  Timestamp
                </th>
                <th scope="col" className="border-b border-gray-300 px-2 py-1 text-left">
                  Details
                </th>
              </tr>
            </thead>
            <tbody>
              {timelineEntries.map((entry, index) => (
                <tr key={`${entry.label}-${entry.timestamp}-${index}`}>
                  <th scope="row" className="border-b border-gray-200 px-2 py-1 text-left font-medium">
                    {entry.label}
                  </th>
                  <td className="border-b border-gray-200 px-2 py-1">
                    <time dateTime={entry.timestamp}>{entry.timestamp}</time>
                  </td>
                  <td className="border-b border-gray-200 px-2 py-1">{entry.description ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <footer className="mt-8 text-xs text-gray-500">
        <p>
          This receipt was generated from the trade snapshot at <time dateTime={generatedAt}>{generatedAt}</time>.
        </p>
        <Link href={`/trades/${tradeId ?? ''}`} className="mt-2 inline-block underline print:hidden">
          Back to trade
        </Link>
      </footer>
    </main>
  );
}