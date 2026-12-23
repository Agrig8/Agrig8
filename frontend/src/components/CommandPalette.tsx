"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CATEGORY_LABELS,
  useGlobalSearchQuery,
  type GroupedResults,
} from "@/components/GlobalSearch";
import { useAuth } from "@/hooks/useAuth";
import { useLocale } from "@/hooks/useLocale";
import { useTheme } from "@/hooks/useTheme";
import type { Locale } from "@/lib/i18n/config";
import { appUrlForPath, screenForPath } from "@/lib/links";
import { routeMeta } from "@/lib/routeMetadata";

export type CommandGroupId =
  | "navigation"
  | "actions"
  | keyof GroupedResults;

export interface CommandPaletteItem {
  id: string;
  label: string;
  description?: string;
  group: CommandGroupId;
  groupLabel: string;
  href?: string;
  deepLinkUrl?: string | null;
  keywords?: string[];
  shortcut?: string;
  onSelect: () => void | Promise<void>;
}

const LOCALE_LABELS: Record<Locale, string> = {
  "en-NG": "English (NG)",
  "en-US": "English (US)",
  pcm: "Pidgin",
  pseudo: "Pseudo",
};

function stripAppSuffix(title: string): string {
  return title.replace(/\s*—\s*innov8$/i, "");
}

interface RouteCommandSeed {
  id: string;
  href: string;
  label: string;
  description: string;
  keywords: string[];
}

export const COMMAND_NAVIGATION_TARGETS: readonly RouteCommandSeed[] = [
  {
    id: "nav-dashboard",
    href: "/dashboard",
    label: stripAppSuffix(routeMeta.dashboard.title),
    description: routeMeta.dashboard.description,
    keywords: ["home", "overview", "balances", "summary"],
  },
  {
    id: "nav-trades",
    href: "/trades",
    label: stripAppSuffix(routeMeta.trades.title),
    description: routeMeta.trades.description,
    keywords: ["escrow", "orders", "trade list"],
  },
  {
    id: "nav-trades-create",
    href: "/trades/create",
    label: stripAppSuffix(routeMeta.tradesCreate.title),
    description: routeMeta.tradesCreate.description,
    keywords: ["create trade", "open escrow", "new"],
  },
  {
    id: "nav-streams",
    href: "/streams",
    label: stripAppSuffix(routeMeta.streams.title),
    description: routeMeta.streams.description,
    keywords: ["streams", "payments", "payouts", "vesting"],
  },
  {
    id: "nav-vault",
    href: "/vault",
    label: stripAppSuffix(routeMeta.vault.title),
    description: routeMeta.vault.description,
    keywords: ["vault", "savings", "stellar", "funds", "balances"],
  },
  {
    id: "nav-admin-audit",
    href: "/admin/audit",
    label: "Admin Audit",
    description: "Inspect administrative actions and audit trail logs.",
    keywords: ["admin", "audit", "logs", "security", "compliance"],
  },
  {
    id: "nav-mediator",
    href: "/mediator",
    label: stripAppSuffix(routeMeta.mediator.title),
    description: routeMeta.mediator.description,
    keywords: ["disputes", "arbitration", "mediator"],
  },
  {
    id: "nav-reputation",
    href: "/reputation",
    label: stripAppSuffix(routeMeta.reputation.title),
    description: routeMeta.reputation.description,
    keywords: ["trust", "score", "history"],
  },
  {
    id: "nav-settings",
    href: "/settings",
    label: stripAppSuffix(routeMeta.settings.title),
    description: routeMeta.settings.description,
    keywords: ["preferences", "account", "notifications", "security"],
  },
  {
    id: "nav-help",
    href: "/help",
    label: stripAppSuffix(routeMeta.help.title),
    description: routeMeta.help.description,
    keywords: ["docs", "support", "guide", "faq"],
  },
];

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface CommandPaletteProps {
  /** Initial open state (primarily for tests or controlled entry points). */
  defaultOpen?: boolean;
  /** Called whenever open state changes. */
  onOpenChange?: (open: boolean) => void;
}

export function CommandPalette({
  defaultOpen = false,
  onOpenChange,
}: CommandPaletteProps) {
  const router = useRouter();
  const { token, isWalletConnected, shortAddress, connectWallet } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const { locale, setLocale, supportedLocales } = useLocale();

  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(defaultOpen);
  const shouldRestoreFocusRef = useRef(true);

  const titleId = useId();
  const listboxId = useId();

  const { flatResults, loading, error, reset } = useGlobalSearchQuery(
    query,
    isOpen,
    token,
    {
      requireAuthError: false,
      onResultsLoaded: () => setActiveIndex(0),
    },
  );

  const openPalette = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      invokerRef.current = document.activeElement;
    }
    shouldRestoreFocusRef.current = true;
    setIsOpen(true);
    setQuery("");
    setActiveIndex(0);
    reset();
    onOpenChange?.(true);
  }, [onOpenChange, reset]);

  const closePalette = useCallback(
    (restoreFocus = true) => {
      shouldRestoreFocusRef.current = restoreFocus;
      setIsOpen(false);
      setQuery("");
      setActiveIndex(0);
      reset();
      onOpenChange?.(false);
    },
    [onOpenChange, reset],
  );

  // Manage focus into the combobox on open and back to the invoking element on close.
  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
    } else if (wasOpenRef.current && shouldRestoreFocusRef.current) {
      invokerRef.current?.focus();
      invokerRef.current = null;
    }

    wasOpenRef.current = isOpen;
  }, [isOpen]);

  // Global Cmd/Ctrl+K shortcut and Escape to close.
  useEffect(() => {
    function handleDocumentKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (isOpen) {
          closePalette(true);
        } else {
          openPalette();
        }
        return;
      }

      if (e.key === "Escape" && isOpen) {
        e.preventDefault();
        closePalette(true);
      }
    }

    document.addEventListener("keydown", handleDocumentKeyDown);
    return () => document.removeEventListener("keydown", handleDocumentKeyDown);
  }, [isOpen, openPalette, closePalette]);

  const visibleLocales = useMemo(
    () => supportedLocales.filter((entry) => entry !== "pseudo"),
    [supportedLocales],
  );

  const nextLocale = useMemo<Locale>(() => {
    const idx = visibleLocales.indexOf(locale);
    if (idx < 0 || visibleLocales.length === 0) {
      return visibleLocales[0] ?? "en-NG";
    }
    return visibleLocales[(idx + 1) % visibleLocales.length];
  }, [locale, visibleLocales]);

  const nextTheme = resolvedTheme === "dark" ? "light" : "dark";

  const staticCommands = useMemo<CommandPaletteItem[]>(() => {
    const navItems: CommandPaletteItem[] = COMMAND_NAVIGATION_TARGETS.map(
      (target) => {
        const screen = screenForPath(target.href);
        const deepLinkUrl = appUrlForPath(target.href);
        return {
          id: target.id,
          label: target.label,
          description: target.description,
          group: "navigation",
          groupLabel: "Navigation",
          href: target.href,
          deepLinkUrl,
          keywords: screen
            ? [...target.keywords, target.href, screen]
            : [...target.keywords, target.href],
          onSelect: () => {
            router.push(target.href);
            closePalette(false);
          },
        };
      },
    );

    const actionItems: CommandPaletteItem[] = [
      {
        id: "action-toggle-theme",
        label: `Toggle Theme (${nextTheme === "light" ? "Light" : "Dark"})`,
        description: `Switch interface appearance from ${resolvedTheme} to ${nextTheme} mode.`,
        group: "actions",
        groupLabel: "Actions",
        keywords: ["theme", "dark", "light", "appearance", "color", "mode"],
        onSelect: () => {
          setTheme(nextTheme);
          closePalette(true);
        },
      },
      {
        id: "action-switch-locale",
        label: `Switch Locale (${LOCALE_LABELS[nextLocale] ?? nextLocale})`,
        description: `Change language from ${LOCALE_LABELS[locale] ?? locale} to ${LOCALE_LABELS[nextLocale] ?? nextLocale}.`,
        group: "actions",
        groupLabel: "Actions",
        keywords: ["locale", "language", "i18n", "english", "pidgin", "translate"],
        onSelect: () => {
          setLocale(nextLocale);
          closePalette(true);
        },
      },
      {
        id: "action-connect-wallet",
        label: isWalletConnected ? "Reconnect Wallet" : "Connect Wallet",
        description:
          isWalletConnected && shortAddress
            ? `Connected as ${shortAddress}. Re-authenticate Stellar wallet.`
            : "Connect your Freighter Stellar wallet.",
        group: "actions",
        groupLabel: "Actions",
        keywords: ["wallet", "freighter", "stellar", "connect", "sign in"],
        onSelect: async () => {
          closePalette(true);
          await connectWallet();
        },
      },
    ];

    return [...navItems, ...actionItems];
  }, [
    router,
    closePalette,
    nextTheme,
    resolvedTheme,
    setTheme,
    nextLocale,
    locale,
    setLocale,
    isWalletConnected,
    shortAddress,
    connectWallet,
  ]);

  const filteredStaticCommands = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return staticCommands;

    return staticCommands.filter((item) => {
      const haystack = [
        item.label,
        item.description ?? "",
        item.href ?? "",
        ...(item.keywords ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalized);
    });
  }, [query, staticCommands]);

  const searchCommands = useMemo<CommandPaletteItem[]>(() => {
    return flatResults.map((result) => ({
      id: `search-${result.category}-${result.id}`,
      label: result.title,
      description: result.subtitle,
      group: result.category,
      groupLabel: CATEGORY_LABELS[result.category],
      href: result.href,
      deepLinkUrl: appUrlForPath(result.href),
      onSelect: () => {
        router.push(result.href);
        closePalette(false);
      },
    }));
  }, [flatResults, router, closePalette]);

  const allItems = useMemo(
    () => [...filteredStaticCommands, ...searchCommands],
    [filteredStaticCommands, searchCommands],
  );

  const boundedActiveIndex =
    allItems.length === 0
      ? -1
      : Math.min(Math.max(activeIndex, 0), allItems.length - 1);

  const groupedSections = useMemo(() => {
    const sections: Array<{
      group: CommandGroupId;
      label: string;
      items: Array<{ item: CommandPaletteItem; index: number }>;
    }> = [];
    const byGroup = new Map<
      CommandGroupId,
      {
        group: CommandGroupId;
        label: string;
        items: Array<{ item: CommandPaletteItem; index: number }>;
      }
    >();

    allItems.forEach((item, index) => {
      let section = byGroup.get(item.group);
      if (!section) {
        section = {
          group: item.group,
          label: item.groupLabel,
          items: [],
        };
        byGroup.set(item.group, section);
        sections.push(section);
      }
      section.items.push({ item, index });
    });

    return sections;
  }, [allItems]);

  const activeOptionId =
    boundedActiveIndex >= 0 && allItems[boundedActiveIndex]
      ? `${listboxId}-option-${boundedActiveIndex}`
      : undefined;

  function handleDialogKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Tab") return;

    const dialogEl = dialogRef.current;
    if (!dialogEl) return;

    const focusables = Array.from(
      dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    );
    if (focusables.length === 0) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (e.shiftKey) {
      if (active === first || !dialogEl.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || !dialogEl.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }

  function handleComboboxKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (allItems.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % allItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (allItems.length === 0) return;
      setActiveIndex((prev) => (prev - 1 + allItems.length) % allItems.length);
    } else if (e.key === "Home") {
      if (allItems.length === 0) return;
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === "End") {
      if (allItems.length === 0) return;
      e.preventDefault();
      setActiveIndex(allItems.length - 1);
    } else if (
      e.key === "Enter" &&
      boundedActiveIndex >= 0 &&
      allItems[boundedActiveIndex]
    ) {
      e.preventDefault();
      void allItems[boundedActiveIndex].onSelect();
    }
  }

  if (!isOpen) {
    return null;
  }

  const statusAnnouncement = loading
    ? "Searching..."
    : allItems.length === 0
      ? `No commands or results found for ${query}`
      : `${allItems.length} command${allItems.length === 1 ? "" : "s"} available`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] bg-overlay backdrop-blur-sm px-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closePalette(true);
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={handleDialogKeyDown}
        className="w-full max-w-xl rounded-2xl border border-border-default bg-bg-card shadow-modal overflow-hidden"
      >
        <h2 id={titleId} className="sr-only">
          Command palette
        </h2>

        <div className="flex items-center gap-3 px-4 py-3 border-b border-border-default">
          <svg
            aria-hidden="true"
            className="w-4 h-4 flex-shrink-0 text-text-muted"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <circle cx="6.5" cy="6.5" r="4.5" />
            <path d="M10 10l3 3" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Type a command or search"
            aria-autocomplete="list"
            aria-expanded={allItems.length > 0}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            placeholder="Jump to a route, run an action, or search…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleComboboxKeyDown}
            className="flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none"
          />
          {loading && (
            <svg
              aria-hidden="true"
              className="w-4 h-4 animate-spin text-text-muted"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
              <path d="M12 2a10 10 0 0 1 10 10" />
            </svg>
          )}
          <button
            type="button"
            onClick={() => closePalette(true)}
            aria-label="Close command palette"
            className="rounded px-1.5 py-0.5 text-xs text-text-muted border border-border-default hover:border-border-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold transition-colors"
          >
            Esc
          </button>
        </div>

        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {statusAnnouncement}
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {error && (
            <p className="px-3 py-2 text-xs text-status-danger">{error}</p>
          )}

          {allItems.length === 0 && !loading && (
            <p className="px-3 py-6 text-center text-sm text-text-muted">
              No matching commands for &ldquo;{query}&rdquo;
            </p>
          )}

          <div
            id={listboxId}
            role="listbox"
            aria-label="Command palette options"
          >
            {groupedSections.map((section) => (
              <div
                key={section.group}
                role="group"
                aria-label={section.label}
                className="mb-1"
              >
                <div
                  aria-hidden="true"
                  className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-widest text-text-muted"
                >
                  {section.label}
                </div>
                {section.items.map(({ item, index }) => {
                  const isActive = boundedActiveIndex === index;
                  const optionId = `${listboxId}-option-${index}`;
                  const labelId = `${optionId}-label`;
                  const descId = `${optionId}-desc`;
                  return (
                    <div
                      key={item.id}
                      id={optionId}
                      role="option"
                      aria-selected={isActive}
                      aria-labelledby={labelId}
                      aria-describedby={item.description ? descId : undefined}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => {
                        void item.onSelect();
                      }}
                      className={`w-full flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-left cursor-pointer transition-colors ${
                        isActive
                          ? "bg-bg-elevated text-text-primary"
                          : "text-text-secondary hover:bg-bg-elevated hover:text-text-primary"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div id={labelId} className="text-sm font-medium truncate">
                          {item.label}
                        </div>
                        {item.description && (
                          <div id={descId} className="text-xs text-text-muted truncate">
                            {item.description}
                          </div>
                        )}
                      </div>
                      {item.href && (
                        <span
                          aria-hidden="true"
                          className="text-[11px] font-mono text-text-muted flex-shrink-0"
                        >
                          {item.href}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border-default px-4 py-2 text-[11px] text-text-muted">
          <span>Use ↑↓ to navigate, Enter to select, Esc to close</span>
          <kbd className="rounded border border-border-default px-1.5 py-0.5 text-[10px] font-medium">
            ⌘K
          </kbd>
        </div>
      </div>
    </div>
  );
}
