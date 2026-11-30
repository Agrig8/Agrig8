"use client";

import React, { useId, useState, useEffect, useCallback } from "react";
import { useAuth } from "@/hooks/useAuth";
import { ThemeToggle } from "@/components/ThemeToggle";
import { ConfirmActionModal } from "@/components/ui/ConfirmActionModal";
import { EmptyState } from "@/components/ui/EmptyState";
import { Spinner } from "@/components/ui/Spinner";
import { webhooksApi, AVAILABLE_EVENTS, Webhook } from "@/lib/api/webhooks";
import { request } from "@/lib/api/client";
import { useNetworkPreference, type StellarNetwork } from "@/hooks/useNetworkPreference";

// ─── Types ────────────────────────────────────────────────────────────────────

interface NotificationPrefs {
  tradeUpdates: boolean;
  disputeAlerts: boolean;
  vaultActivity: boolean;
  systemAnnouncements: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string; // "HH:MM" 24-h format
  quietHoursEnd: string;   // "HH:MM" 24-h format
}

interface AppPrefs {
  network: "mainnet" | "testnet";
  currency: "USD" | "EUR" | "GBP";
  autoSignOut: "15" | "30" | "60" | "never";
}

interface ValidationErrors {
  [key: string]: string;
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function SectionCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-border-default bg-card p-5 md:p-6 space-y-5">
      <div>
        <h2 className="text-base font-semibold text-text-primary">{title}</h2>
        {description && (
          <p className="mt-1 text-sm text-text-secondary">{description}</p>
        )}
      </div>
      {children}
    </div>
  );
}

function Divider() {
  return <hr className="border-border-default" />;
}

function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-text-primary">{label}</p>
        {description && (
          <p className="text-xs text-text-secondary mt-0.5">{description}</p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold ${
          checked ? "bg-gold" : "bg-bg-elevated"
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-text-primary shadow transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}

function SelectField({
  label,
  description,
  value,
  onChange,
  options,
  error,
}: {
  label: string;
  description?: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  error?: string;
}) {
  const inputId = useId();
  const descriptionId = description ? `${inputId}-description` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;

  return (
    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
      <div className="flex-1">
        <label htmlFor={inputId} className="text-sm font-medium text-text-primary">{label}</label>
        {description && (
          <p id={descriptionId} className="text-xs text-text-secondary mt-0.5">{description}</p>
        )}
        {error && (
          <p id={errorId} className="text-xs text-status-danger mt-1 flex items-center gap-1">
            <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 1a7 7 0 100 14A7 7 0 008 1zm0 10a1 1 0 110 2 1 1 0 010-2zm0-7a1 1 0 011 1v4a1 1 0 11-2 0V5a1 1 0 011-1z" />
            </svg>
            {error}
          </p>
        )}
      </div>
      <select
        id={inputId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        aria-describedby={[descriptionId, errorId].filter(Boolean).join(" ") || undefined}
        className={`rounded-lg border ${error ? "border-status-danger" : "border-border-default"} bg-bg-input text-text-primary text-sm px-3 py-2 focus:outline-none focus:border-border-focus transition-colors sm:w-44`}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// ─── Quiet Hours Control ──────────────────────────────────────────────────────

/**
 * Time-range picker for quiet hours. Displays the user's local IANA timezone
 * so there is no ambiguity about which clock the saved times refer to.
 *
 * The component is intentionally self-contained: it manages its own saving
 * state and calls the /notifications/preferences PUT endpoint directly via
 * the shared `request` helper so callers just pass the current values and an
 * onChange handler.
 */
function QuietHoursControl({
  enabled,
  start,
  end,
  token,
  onEnabledChange,
  onStartChange,
  onEndChange,
}: {
  enabled: boolean;
  start: string;
  end: string;
  token: string | null;
  onEnabledChange: (v: boolean) => void;
  onStartChange: (v: string) => void;
  onEndChange: (v: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Derive the IANA timezone label once on mount — it will be stable for the
  // lifetime of the component so no effect/dependency is needed.
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function handleSave() {
    if (!token) return;
    setSaving(true);
    setSaveError(null);
    try {
      await request("/notifications/preferences", {
        method: "PUT",
        token,
        body: JSON.stringify({
          "quiet-hours": {
            enabled,
            start,
            end,
            timezone,
          },
        }),
      });
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save quiet hours",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="quiet-hours-control">
      <Toggle
        label="Enable quiet hours"
        description="Pause non-critical notifications during a time window."
        checked={enabled}
        onChange={onEnabledChange}
      />

      {enabled && (
        <>
          <Divider />
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-text-primary">From</p>
                <p className="text-xs text-text-secondary mt-0.5">
                  Start of quiet period
                </p>
              </div>
              <input
                type="time"
                value={start}
                onChange={(e) => onStartChange(e.target.value)}
                aria-label="Quiet hours start time"
                className="rounded-lg border border-border-default bg-bg-input text-text-primary text-sm px-3 py-2 focus:outline-none focus:border-border-focus transition-colors sm:w-44"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-text-primary">To</p>
                <p className="text-xs text-text-secondary mt-0.5">
                  End of quiet period
                </p>
              </div>
              <input
                type="time"
                value={end}
                onChange={(e) => onEndChange(e.target.value)}
                aria-label="Quiet hours end time"
                className="rounded-lg border border-border-default bg-bg-input text-text-primary text-sm px-3 py-2 focus:outline-none focus:border-border-focus transition-colors sm:w-44"
              />
            </div>

            {/* Timezone indicator */}
            <div
              className="flex items-center gap-2 rounded-lg bg-bg-elevated border border-border-default px-3 py-2"
              data-testid="quiet-hours-timezone"
            >
              <svg
                className="w-4 h-4 shrink-0 text-text-muted"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              >
                <circle cx="8" cy="8" r="6" />
                <path d="M8 5v3l2 2" />
              </svg>
              <p className="text-xs text-text-secondary">
                Times are in your local timezone:{" "}
                <span
                  className="font-semibold text-text-primary"
                  data-testid="quiet-hours-timezone-label"
                >
                  {timezone}
                </span>
              </p>
            </div>

            {saveError && (
              <p className="text-xs text-status-danger flex items-center gap-1">
                <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M8 1a7 7 0 100 14A7 7 0 008 1zm0 10a1 1 0 110 2 1 1 0 010-2zm0-7a1 1 0 011 1v4a1 1 0 11-2 0V5a1 1 0 011-1z" />
                </svg>
                {saveError}
              </p>
            )}

            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                aria-label="Save quiet hours"
                className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-text-inverse hover:bg-gold-hover transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {saving ? "Saving…" : "Save quiet hours"}
              </button>
              {saveSuccess && (
                <span className="text-sm text-emerald flex items-center gap-1.5">
                  <svg
                    className="w-4 h-4"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <path d="M2 8l4 4 8-8" />
                  </svg>
                  Saved
                </span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Webhook Section ──────────────────────────────────────────────────────────

function WebhookSection({
  token,
  isAuthenticated,
}: {
  token: string | null;
  isAuthenticated: boolean;
}) {
  const [webhooks, setWebhooks] = useState<Webhook[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null);
  const [newUrl, setNewUrl] = useState("");
  const [newEvents, setNewEvents] = useState<string[]>([]);
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const fetchWebhooks = useCallback(async () => {
    if (!isAuthenticated || !token) return;
    setLoading(true);
    setError(null);
    try {
      const result = await webhooksApi.list(token);
      setWebhooks(result.webhooks);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load webhooks.",
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, token]);

  useEffect(() => {
    fetchWebhooks();
  }, [fetchWebhooks]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await webhooksApi.create(token, {
        url: newUrl,
        events: newEvents,
      });
      setCreatedSecret(created.secret);
      setCreating(false);
      setNewUrl("");
      setNewEvents([]);
      await fetchWebhooks();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to create webhook.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteConfirm() {
    if (!token || deleteTarget === null) return;
    setDeleting(true);
    setError(null);
    try {
      await webhooksApi.remove(token, deleteTarget);
      setDeleteTarget(null);
      await fetchWebhooks();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete webhook.",
      );
    } finally {
      setDeleting(false);
    }
  }

  function toggleEvent(event: string) {
    setNewEvents((prev) =>
      prev.includes(event) ? prev.filter((e) => e !== event) : [...prev, event],
    );
  }

  async function handleCopySecret() {
    if (!createdSecret) return;
    await navigator.clipboard.writeText(createdSecret);
    setSecretCopied(true);
    setTimeout(() => setSecretCopied(false), 2000);
  }

  if (loading) {
    return (
      <div className="flex justify-center py-6">
        <Spinner aria-label="Loading webhooks" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error && (
        <p className="text-sm text-status-danger flex items-center gap-1.5">
          <svg
            className="w-4 h-4 shrink-0"
            viewBox="0 0 16 16"
            fill="currentColor"
          >
            <path d="M8 1a7 7 0 100 14A7 7 0 008 1zm0 10a1 1 0 110 2 1 1 0 010-2zm0-7a1 1 0 011 1v4a1 1 0 11-2 0V5a1 1 0 011-1z" />
          </svg>
          {error}
        </p>
      )}

      {/* Created secret one-time reveal */}
      {createdSecret && (
        <div className="rounded-xl border border-gold/40 bg-gold-muted px-4 py-4 space-y-2">
          <p className="text-sm font-semibold text-gold">
            Save this secret — it won&apos;t be shown again.
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 text-xs font-mono text-text-primary break-all bg-bg-elevated rounded-md px-3 py-2">
              {createdSecret}
            </code>
            <button
              type="button"
              onClick={handleCopySecret}
              title="Copy secret"
              className="shrink-0 p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors"
            >
              {secretCopied ? (
                <svg
                  className="w-4 h-4 text-emerald"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <path d="M2 8l4 4 8-8" />
                </svg>
              ) : (
                <svg
                  className="w-4 h-4"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <rect x="5" y="5" width="9" height="9" rx="1" />
                  <path d="M11 5V3a1 1 0 00-1-1H3a1 1 0 00-1 1v7a1 1 0 001 1h2" />
                </svg>
              )}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setCreatedSecret(null)}
            className="text-xs text-text-muted hover:text-text-primary transition-colors"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Webhook list */}
      {webhooks.length === 0 && !creating ? (
        <EmptyState
          title="No webhooks"
          description="Register a URL to receive real-time trade events."
        />
      ) : (
        webhooks.length > 0 && (
          <ul className="space-y-3">
            {webhooks.map((wh) => (
              <li
                key={wh.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-border-default bg-bg-elevated px-4 py-3"
              >
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2">
                    <code className="text-sm text-text-primary font-mono truncate max-w-xs">
                      {wh.url}
                    </code>
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${
                        wh.isActive
                          ? "bg-emerald-muted text-emerald"
                          : "bg-bg-elevated text-text-muted border border-border-default"
                      }`}
                    >
                      {wh.isActive ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {wh.events.map((ev) => (
                      <span
                        key={ev}
                        className="text-xs px-2 py-0.5 rounded-full bg-bg-primary border border-border-default text-text-secondary font-mono"
                      >
                        {ev}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(wh.id)}
                  className="shrink-0 rounded-lg border border-status-danger/40 text-status-danger px-3 py-1.5 text-xs font-semibold hover:bg-status-danger/10 transition-colors"
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )
      )}

      {/* Add webhook button */}
      {!creating && (
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-text-inverse hover:bg-gold-hover transition-colors"
        >
          Add webhook
        </button>
      )}

      {/* Inline add form */}
      {creating && (
        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-border-default bg-bg-elevated px-4 py-4 space-y-4"
        >
          <div className="space-y-1">
            <label
              htmlFor="webhook-url"
              className="text-sm font-medium text-text-primary"
            >
              URL
            </label>
            <input
              id="webhook-url"
              type="url"
              required
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              placeholder="https://example.com/hook"
              className="w-full rounded-lg border border-border-default bg-bg-input text-text-primary text-sm px-3 py-2 focus:outline-none focus:border-border-focus transition-colors placeholder:text-text-muted"
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-text-primary">
              Events
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {AVAILABLE_EVENTS.map((ev) => (
                <label
                  key={ev}
                  className="flex items-center gap-2 cursor-pointer group"
                >
                  <input
                    type="checkbox"
                    checked={newEvents.includes(ev)}
                    onChange={() => toggleEvent(ev)}
                    className="h-4 w-4 rounded border-border-default text-gold focus:ring-gold"
                  />
                  <span className="text-sm font-mono text-text-secondary group-hover:text-text-primary transition-colors">
                    {ev}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={submitting || newEvents.length === 0}
              className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-text-inverse hover:bg-gold-hover transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {submitting ? "Saving…" : "Save webhook"}
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setNewUrl("");
                setNewEvents([]);
              }}
              disabled={submitting}
              className="rounded-lg border border-border-default text-text-secondary px-4 py-2 text-sm font-semibold hover:text-text-primary hover:border-border-focus transition-colors disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Delete confirmation modal */}
      <ConfirmActionModal
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Delete webhook"
        message="This webhook will stop receiving events immediately. This action cannot be undone."
        confirmLabel="Delete"
        variant="danger"
        onConfirm={handleDeleteConfirm}
        loading={deleting}
      />
    </div>
  );
}

// ─── Linked Wallets ───────────────────────────────────────────────────────────

interface LinkedWallet {
  address: string;
  isPrimary: boolean;
}

function truncateAddress(addr: string): string {
  if (addr.length <= 14) return addr;
  return `${addr.slice(0, 8)}...${addr.slice(-6)}`;
}

function LinkedWalletsSection({
  address,
  isAuthenticated,
}: {
  address: string | null;
  isAuthenticated: boolean;
}) {
  const [wallets, setWallets] = useState<LinkedWallet[]>(() =>
    address ? [{ address, isPrimary: true }] : [],
  );
  const [unlinkTarget, setUnlinkTarget] = useState<string | null>(null);
  const [unlinkLoading, setUnlinkLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleUnlinkClick(addr: string) {
    setUnlinkTarget(addr);
  }

  function handleUnlinkConfirm() {
    if (!unlinkTarget) return;
    setUnlinkLoading(true);
    // Simulate async unlink — no backend endpoint yet
    setTimeout(() => {
      setWallets((prev) => prev.filter((w) => w.address !== unlinkTarget));
      setUnlinkLoading(false);
      setUnlinkTarget(null);
    }, 600);
  }

  if (!address) {
    return (
      <EmptyState
        title="No wallets linked"
        description="Connect a Freighter wallet to get started."
      />
    );
  }

  return (
    <>
      {error && (
        <p className="text-sm text-status-danger flex items-center gap-1.5">
          <svg
            className="w-4 h-4 shrink-0"
            viewBox="0 0 16 16"
            fill="currentColor"
          >
            <path d="M8 1a7 7 0 100 14A7 7 0 008 1zm0 10a1 1 0 110 2 1 1 0 010-2zm0-7a1 1 0 011 1v4a1 1 0 11-2 0V5a1 1 0 011-1z" />
          </svg>
          {error}
        </p>
      )}

      <ul className="space-y-2" aria-label="Linked wallets">
        {wallets.map((wallet) => (
          <li
            key={wallet.address}
            className="flex items-center justify-between gap-3 rounded-xl border border-border-default bg-bg-elevated px-4 py-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <code className="text-sm font-mono text-text-primary truncate">
                {truncateAddress(wallet.address)}
              </code>
              {wallet.isPrimary && (
                <span className="shrink-0 text-xs font-semibold px-2 py-0.5 rounded-full bg-gold-muted text-gold border border-gold/30">
                  Primary
                </span>
              )}
            </div>

            <div
              className="shrink-0"
              title={
                wallet.isPrimary ? "Cannot unlink primary wallet" : undefined
              }
            >
              <button
                type="button"
                disabled={wallet.isPrimary}
                onClick={() =>
                  !wallet.isPrimary && handleUnlinkClick(wallet.address)
                }
                aria-label={`Unlink wallet ${truncateAddress(wallet.address)}`}
                className="rounded-lg border border-status-danger/40 text-status-danger px-3 py-1.5 text-xs font-semibold hover:bg-status-danger/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Unlink
              </button>
            </div>
          </li>
        ))}
      </ul>

      <ConfirmActionModal
        open={unlinkTarget !== null}
        onOpenChange={(open) => {
          if (!open) setUnlinkTarget(null);
        }}
        title="Unlink wallet"
        message={`Are you sure you want to unlink ${unlinkTarget ? truncateAddress(unlinkTarget) : "this wallet"}? You will no longer be able to use it on Amana.`}
        confirmLabel="Unlink"
        variant="danger"
        onConfirm={handleUnlinkConfirm}
        loading={unlinkLoading}
      />
    </>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function SettingsPage() {
  const displayCurrency = useUIStore((st) => st.currencyDisplay);
  const setDisplayCurrency = useUIStore((st) => st.setCurrency);
  const {
    address,
    token,
    isAuthenticated,
    isWalletConnected,
    isWalletDetected,
    isLoading,
    connectWallet,
    authenticate,
    logout,
  } = useAuth();

  const [notifications, setNotifications] = useState<NotificationPrefs>({
    tradeUpdates: true,
    disputeAlerts: true,
    vaultActivity: false,
    systemAnnouncements: true,
    quietHoursEnabled: false,
    quietHoursStart: "22:00",
    quietHoursEnd: "07:00",
  });

  const { network: savedNetwork, setNetwork: persistNetwork, isUnsupported: networkUnsupported } = useNetworkPreference();
  const [prefs, setPrefs] = useState<AppPrefs>({
    network: "testnet",
    currency: "USD",
    autoSignOut: "30",
  });

  // Sync network from persisted storage on mount (issue #36)
  useEffect(() => {
    setPrefs((prev) => ({ ...prev, network: savedNetwork }));
  }, [savedNetwork]);

  const [copied, setCopied] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [validationErrors, setValidationErrors] = useState<ValidationErrors>(
    {},
  );

  function setNotif<K extends keyof NotificationPrefs>(
    key: K,
    value: NotificationPrefs[K],
  ) {
    setNotifications((prev) => ({ ...prev, [key]: value }));
  }

  function setPref<K extends keyof AppPrefs>(key: K, value: AppPrefs[K]) {
    setPrefs((prev) => ({ ...prev, [key]: value }));
    setValidationErrors((prev) => ({ ...prev, [key]: "" }));
  }

  function validatePreferences(): boolean {
    const errors: ValidationErrors = {};

    if (!prefs.network) {
      errors.network = "Network selection is required";
    }

    if (!prefs.currency) {
      errors.currency = "Currency selection is required";
    }

    if (!prefs.autoSignOut) {
      errors.autoSignOut = "Auto sign-out preference is required";
    }

    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleCopyAddress() {
    if (!address) return;
    await navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function handleSavePreferences() {
    if (!validatePreferences()) {
      return;
    }

    // Persist network selection to localStorage (issue #36)
    persistNetwork(prefs.network as StellarNetwork);

    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2500);
  }

  const walletStatus = isLoading
    ? "Checking…"
    : isAuthenticated
      ? "Authenticated"
      : isWalletConnected
        ? "Wallet linked — sign in to authenticate"
        : isWalletDetected
          ? "Freighter detected — permission required"
          : "Freighter not detected";

  return (
    <section className="min-h-full bg-bg-primary px-6 py-8 lg:px-10">
      <div className="max-w-3xl mx-auto space-y-8">
        {/* Page header */}
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Settings</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Manage your wallet, notifications, and application preferences.
          </p>
        </div>

        {/* ── Wallet & Identity ── */}
        <SectionCard
          title="Wallet & Identity"
          description="Your Stellar wallet is your identity on innov8."
        >
          <div className="rounded-xl border border-border-default bg-bg-elevated px-4 py-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs uppercase tracking-widest text-text-muted">
                Wallet address
              </span>
              <span
                className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                  isAuthenticated
                    ? "bg-emerald-muted text-emerald"
                    : isWalletConnected
                      ? "bg-gold-muted text-gold"
                      : "bg-bg-elevated text-text-muted border border-border-default"
                }`}
              >
                {isAuthenticated
                  ? "Authenticated"
                  : isWalletConnected
                    ? "Connected"
                    : "Disconnected"}
              </span>
            </div>

            {address ? (
              <div className="flex items-center gap-2">
                <code className="flex-1 text-sm text-text-primary font-mono break-all">
                  {address}
                </code>
                <button
                  type="button"
                  onClick={handleCopyAddress}
                  title="Copy address"
                  className="shrink-0 p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-white/5 transition-colors"
                >
                  {copied ? (
                    <svg
                      className="w-4 h-4 text-emerald"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                    >
                      <path d="M2 8l4 4 8-8" />
                    </svg>
                  ) : (
                    <svg
                      className="w-4 h-4"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                    >
                      <rect x="5" y="5" width="9" height="9" rx="1" />
                      <path d="M11 5V3a1 1 0 00-1-1H3a1 1 0 00-1 1v7a1 1 0 001 1h2" />
                    </svg>
                  )}
                </button>
              </div>
            ) : (
              <p className="text-sm text-text-muted italic">{walletStatus}</p>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            {!isWalletConnected && (
              <button
                type="button"
                onClick={connectWallet}
                disabled={isLoading}
                className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-text-inverse hover:bg-gold-hover transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isLoading ? "Connecting…" : "Connect Freighter"}
              </button>
            )}
            {isWalletConnected && !isAuthenticated && (
              <button
                type="button"
                onClick={authenticate}
                disabled={isLoading}
                className="rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-text-inverse hover:bg-gold-hover transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isLoading ? "Signing…" : "Sign In"}
              </button>
            )}
            {isAuthenticated && (
              <button
                type="button"
                onClick={logout}
                className="rounded-lg border border-status-danger/40 text-status-danger px-4 py-2 text-sm font-semibold hover:bg-status-danger/10 transition-colors"
              >
                Sign Out
              </button>
            )}
          </div>
        </SectionCard>

        {/* ── Linked Wallets ── */}
        <SectionCard
          title="Linked Wallets"
          description="Manage wallet addresses associated with your account."
        >
          <LinkedWalletsSection address={address} isAuthenticated={isAuthenticated} />
        </SectionCard>

        {/* ── Appearance ── */}
        <SectionCard
          title="Appearance"
          description="Switch between light, dark, or system-preference theme."
        >
          <ThemeToggle />
          <p className="text-xs text-text-muted mt-2">
            Your preference is saved locally and persists across sessions.
            System mode follows your operating system setting.
          </p>
        </SectionCard>

        {/* ── Notifications ── */}
        <SectionCard
          title="Notifications"
          description="Choose which events trigger in-app alerts."
        >
          <div className="space-y-4">
            <Toggle
              label="Trade updates"
              description="Status changes on your active trades."
              checked={notifications.tradeUpdates}
              onChange={(v) => setNotif("tradeUpdates", v)}
            />
            <Divider />
            <Toggle
              label="Dispute alerts"
              description="New disputes or mediator decisions."
              checked={notifications.disputeAlerts}
              onChange={(v) => setNotif("disputeAlerts", v)}
            />
            <Divider />
            <Toggle
              label="Vault activity"
              description="Deposits, releases, and lock events."
              checked={notifications.vaultActivity}
              onChange={(v) => setNotif("vaultActivity", v)}
            />
            <Divider />
            <Toggle
              label="System announcements"
              description="Platform updates and maintenance notices."
              checked={notifications.systemAnnouncements}
              onChange={(v) => setNotif("systemAnnouncements", v)}
            />
            <Divider />
            <QuietHoursControl
              enabled={notifications.quietHoursEnabled}
              start={notifications.quietHoursStart}
              end={notifications.quietHoursEnd}
              token={token}
              onEnabledChange={(v) => setNotif("quietHoursEnabled", v)}
              onStartChange={(v) => setNotif("quietHoursStart", v)}
              onEndChange={(v) => setNotif("quietHoursEnd", v)}
            />
            <Divider />
            <EventChannelPreferences token={token} />
          </div>
        </SectionCard>

        {/* ── Application Preferences ── */}
        <SectionCard
          title="Application Preferences"
          description="Network, display currency, and session settings."
        >
          <div className="space-y-5">
            {networkUnsupported && (
              <div role="alert" className="rounded-lg border border-status-warning/30 bg-status-warning/10 px-4 py-3 text-sm text-status-warning">
                <strong>Unsupported network:</strong> This deployment is configured for Testnet. Switching to Mainnet may result in failed transactions. Contact your administrator to enable Mainnet support.
              </div>
            )}
            <SelectField
              label="Network"
              description="The Stellar network your wallet interacts with."
              value={prefs.network}
              onChange={(v) => setPref("network", v as AppPrefs["network"])}
              error={validationErrors.network}
              options={[
                { value: "mainnet", label: "Mainnet" },
                { value: "testnet", label: "Testnet" },
              ]}
            />
            <Divider />
            <SelectField
              label="Preferred currency"
              description="Fiat currency used for value estimates."
              value={prefs.currency}
              onChange={(v) => setPref("currency", v as AppPrefs["currency"])}
              options={[
                { value: "USD", label: "USD — US Dollar" },
                { value: "EUR", label: "EUR — Euro" },
                { value: "GBP", label: "GBP — British Pound" },
              ]}
            />
            <Divider />
            <SelectField
              label="Display currency"
              description="Currency used to show trade amounts. The on-chain cNGN value stays authoritative."
              value={displayCurrency}
              onChange={(v) => setDisplayCurrency(v as "USDC" | "NGN")}
              options={[
                { value: "USDC", label: "USDC — USD Coin" },
                { value: "NGN", label: "NGN — Nigerian Naira" },
              ]}
            />
            <Divider />
            <SelectField
              label="Auto sign-out"
              description="Automatically end your session after inactivity."
              value={prefs.autoSignOut}
              onChange={(v) =>
                setPref("autoSignOut", v as AppPrefs["autoSignOut"])
              }
              options={[
                { value: "15", label: "15 minutes" },
                { value: "30", label: "30 minutes" },
                { value: "60", label: "1 hour" },
                { value: "never", label: "Never" },
              ]}
            />
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={handleSavePreferences}
              className="rounded-lg bg-gold px-5 py-2 text-sm font-semibold text-text-inverse hover:bg-gold-hover transition-colors"
            >
              Save preferences
            </button>
            {saveSuccess && (
              <span className="text-sm text-emerald flex items-center gap-1.5">
                <svg
                  className="w-4 h-4"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <path d="M2 8l4 4 8-8" />
                </svg>
                Saved
              </span>
            )}
          </div>
        </SectionCard>

        {/* ── Security ── */}
        <SectionCard
          title="Security"
          description="Information about how your session and keys are protected."
        >
          <ul className="space-y-3">
            {[
              {
                icon: (
                  <svg
                    className="w-4 h-4"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <path d="M8 1l5 2.2V7c0 3.3-2.3 5.8-5 6.8C3.3 12.8 1 10.3 1 7V3.2L8 1z" />
                  </svg>
                ),
                label: "Non-custodial",
                detail:
                  "innov8 never holds your private keys. All signing happens in Freighter.",
              },
              {
                icon: (
                  <svg
                    className="w-4 h-4"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <rect x="3" y="7" width="10" height="7" rx="1" />
                    <path d="M5 7V5a3 3 0 016 0v2" />
                  </svg>
                ),
                label: "Session token",
                detail: isAuthenticated
                  ? "Active — stored in sessionStorage, cleared on tab close."
                  : "No active session.",
              },
              {
                icon: (
                  <svg
                    className="w-4 h-4"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <circle cx="8" cy="8" r="6" />
                    <path d="M8 5v3l2 2" />
                  </svg>
                ),
                label: "Challenge-response auth",
                detail:
                  "Sign-in uses a one-time challenge signed by your wallet — no passwords.",
              },
            ].map((item) => (
              <li
                key={item.label}
                className="flex items-start gap-3 rounded-xl border border-border-default bg-bg-elevated px-4 py-3"
              >
                <span className="mt-0.5 shrink-0 text-gold">{item.icon}</span>
                <div>
                  <p className="text-sm font-medium text-text-primary">
                    {item.label}
                  </p>
                  <p className="text-xs text-text-secondary mt-0.5">
                    {item.detail}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </SectionCard>

        {/* ── Webhooks ── */}
        <SectionCard
          title="Webhooks"
          description="Receive real-time HTTP callbacks when trade events occur."
        >
          <WebhookSection token={token} isAuthenticated={isAuthenticated} />
        </SectionCard>

        {/* ── About ── */}
        <SectionCard title="About">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            {[
              { label: "Platform", value: "innov8" },
              { label: "Version", value: "V4.8.2" },
              {
                label: "Network",
                value:
                  prefs.network === "mainnet"
                    ? "Stellar Mainnet"
                    : "Stellar Testnet",
              },
              { label: "Smart contracts", value: "Soroban" },
              { label: "Storage", value: "IPFS" },
              { label: "Wallet", value: "Freighter" },
            ].map((row) => (
              <div key={row.label}>
                <dt className="text-text-muted">{row.label}</dt>
                <dd className="text-text-primary font-medium mt-0.5">
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </SectionCard>
      </div>
    </section>
  );
}
