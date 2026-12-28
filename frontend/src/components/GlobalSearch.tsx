"use client";

import { useEffect, useId, useMemo, useRef, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { api, type SearchResultItem } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";

export interface GroupedResults {
  trades: SearchResultItem[];
  users: SearchResultItem[];
  contracts: SearchResultItem[];
}

export interface FlattenedSearchResult extends SearchResultItem {
  category: keyof GroupedResults;
  categoryLabel: string;
  href: string;
}

export const EMPTY_RESULTS: GroupedResults = {
  trades: [],
  users: [],
  contracts: [],
};

export const CATEGORY_LABELS: Record<keyof GroupedResults, string> = {
  trades: "Trades",
  users: "Users",
  contracts: "Contracts",
};

export const CATEGORY_PATHS: Record<keyof GroupedResults, string> = {
  trades: "/trades",
  users: "/users",
  contracts: "/contracts",
};

export function flattenSearchResults(
  results: GroupedResults,
): FlattenedSearchResult[] {
  return (Object.keys(CATEGORY_LABELS) as Array<keyof GroupedResults>).flatMap(
    (category) =>
      results[category].map((item) => ({
        ...item,
        category,
        categoryLabel: CATEGORY_LABELS[category],
        href: `${CATEGORY_PATHS[category]}/${item.id}`,
      })),
  );
}

export interface UseGlobalSearchQueryOptions {
  /** Whether to report an error when unauthenticated. Defaults to true. */
  requireAuthError?: boolean;
  /** Debounce interval in milliseconds. Defaults to 300. */
  debounceMs?: number;
  /** Optional callback invoked when fresh results arrive. */
  onResultsLoaded?: (results: GroupedResults) => void;
}

export interface UseGlobalSearchQueryState {
  results: GroupedResults;
  flatResults: FlattenedSearchResult[];
  hasResults: boolean;
  loading: boolean;
  error: string | null;
  reset: () => void;
}

export function useGlobalSearchQuery(
  query: string,
  isOpen: boolean,
  token: string | null,
  options: UseGlobalSearchQueryOptions = {},
): UseGlobalSearchQueryState {
  const { requireAuthError = true, debounceMs = 300, onResultsLoaded } = options;

  const [fetched, setFetched] = useState<{
    query: string;
    results: GroupedResults;
    error: string | null;
  }>({
    query: "",
    results: EMPTY_RESULTS,
    error: null,
  });
  const [loading, setLoading] = useState(false);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onResultsLoadedRef = useRef(onResultsLoaded);

  useEffect(() => {
    onResultsLoadedRef.current = onResultsLoaded;
  }, [onResultsLoaded]);

  const trimmedQuery = query.trim();

  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }

    if (!isOpen || !trimmedQuery) {
      return;
    }

    let cancelled = false;

    debounceRef.current = setTimeout(async () => {
      if (cancelled) return;

      if (!token) {
        if (requireAuthError) {
          setFetched({
            query: trimmedQuery,
            results: EMPTY_RESULTS,
            error: "Please sign in to search",
          });
        }
        return;
      }

      setLoading(true);

      try {
        const data = await api.search.query(token, trimmedQuery);
        if (cancelled) return;
        setFetched({
          query: trimmedQuery,
          results: data,
          error: null,
        });
        onResultsLoadedRef.current?.(data);
      } catch {
        if (cancelled) return;
        setFetched({
          query: trimmedQuery,
          results: EMPTY_RESULTS,
          error: "Search failed. Please try again.",
        });
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, debounceMs);

    return () => {
      cancelled = true;
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [trimmedQuery, isOpen, token, requireAuthError, debounceMs]);

  const reset = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    setFetched({ query: "", results: EMPTY_RESULTS, error: null });
    setLoading(false);
  }, []);

  const isActiveQuery = isOpen && trimmedQuery.length > 0 && fetched.query === trimmedQuery;
  const results = isActiveQuery ? fetched.results : EMPTY_RESULTS;
  const error = isActiveQuery ? fetched.error : null;
  const effectiveLoading = isOpen && trimmedQuery.length > 0 ? loading : false;

  const flatResults = useMemo(() => flattenSearchResults(results), [results]);
  const hasResults = flatResults.length > 0;

  return {
    results,
    flatResults,
    hasResults,
    loading: effectiveLoading,
    error,
    reset,
  };
}

interface GlobalSearchProps {
  /** Called when the overlay is dismissed without a selection */
  onClose?: () => void;
}

export function GlobalSearch({ onClose }: GlobalSearchProps) {
  const router = useRouter();
  const { token } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);

  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const shouldRestoreFocusRef = useRef(true);
  const listboxId = useId();

  const { results, flatResults, hasResults, loading, error, reset } =
    useGlobalSearchQuery(query, isOpen, token, {
      onResultsLoaded: () => setActiveIndex(-1),
    });

  const open = useCallback(() => {
    setIsOpen(true);
    setQuery("");
    reset();
    setActiveIndex(-1);
  }, [reset]);

  const close = useCallback(() => {
    setIsOpen(false);
    setQuery("");
    reset();
    setActiveIndex(-1);
    onClose?.();
  }, [onClose, reset]);

  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
    } else if (wasOpenRef.current && shouldRestoreFocusRef.current) {
      triggerRef.current?.focus();
    }

    wasOpenRef.current = isOpen;
    shouldRestoreFocusRef.current = true;
  }, [isOpen]);

  // Cmd+K / Ctrl+K global shortcut
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        if (isOpen) {
          close();
        } else {
          open();
        }
      }
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        const target = e.target;
        const isTextEntry =
          target instanceof HTMLElement &&
          (target.isContentEditable ||
            target.closest(
              "input, textarea, select, [contenteditable='true'], [role='textbox'], [role='combobox']",
            ) !== null);

        if (!isTextEntry) {
          e.preventDefault();
          if (!isOpen) open();
        }
      }
      if (e.key === "Escape" && isOpen) {
        e.preventDefault();
        close();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, open, close]);

  function handleSelect(item: FlattenedSearchResult) {
    router.push(item.href);
    shouldRestoreFocusRef.current = false;
    close();
  }

  function handleKeyNavigation(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, flatResults.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, -1));
    } else if (e.key === "Enter" && activeIndex >= 0 && flatResults[activeIndex]) {
      e.preventDefault();
      handleSelect(flatResults[activeIndex]);
    }
  }

  if (!isOpen) {
    return (
      <button
        ref={triggerRef}
        onClick={open}
        aria-label="Open global search"
        className="flex items-center gap-2 rounded-lg border border-border-default bg-bg-elevated px-3 py-1.5 text-sm text-text-muted hover:border-border-hover hover:text-text-secondary transition-colors"
      >
        <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="6.5" cy="6.5" r="4.5" />
          <path d="M10 10l3 3" strokeLinecap="round" />
        </svg>
        <span>Search</span>
        <kbd className="ml-1 hidden sm:inline-flex items-center gap-0.5 rounded border border-border-default px-1.5 py-0.5 text-[10px] font-medium text-text-muted">
          <span>⌘</span>K
        </kbd>
      </button>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Global search"
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] bg-overlay backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="w-full max-w-xl rounded-2xl border border-border-default bg-bg-card shadow-modal overflow-hidden">
        {/* Search input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border-default">
          <svg className="w-4 h-4 flex-shrink-0 text-text-muted" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="6.5" cy="6.5" r="4.5" />
            <path d="M10 10l3 3" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search trades, users, and contracts"
            aria-autocomplete="list"
            aria-expanded={hasResults}
            aria-controls={listboxId}
            aria-activedescendant={
              activeIndex >= 0 && flatResults[activeIndex]
                ? `${listboxId}-option-${activeIndex}`
                : undefined
            }
            placeholder="Search trades, users, contracts…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(-1);
            }}
            onKeyDown={handleKeyNavigation}
            className="flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none"
          />
          {loading && (
            <svg className="w-4 h-4 animate-spin text-text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
              <path d="M12 2a10 10 0 0 1 10 10" />
            </svg>
          )}
          <button
            onClick={close}
            aria-label="Close search"
            className="rounded px-1.5 py-0.5 text-xs text-text-muted border border-border-default hover:border-border-hover transition-colors"
          >
            Esc
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[60vh] overflow-y-auto p-2">
          {error && (
            <p className="px-3 py-4 text-center text-sm text-status-danger">{error}</p>
          )}

          {!error && query && !loading && !hasResults && (
            <p className="px-3 py-4 text-center text-sm text-text-muted">No results for &ldquo;{query}&rdquo;</p>
          )}

          {!error && !query && (
            <p className="px-3 py-4 text-center text-sm text-text-muted">Type to search trades, users, and contracts</p>
          )}

          <div id={listboxId} role="listbox" aria-label="Search results">
            {hasResults &&
              (Object.keys(CATEGORY_LABELS) as Array<keyof GroupedResults>).map((category) => {
                const items = results[category];
                if (items.length === 0) return null;

                const baseOffset =
                  category === "trades"
                    ? 0
                    : category === "users"
                      ? results.trades.length
                      : results.trades.length + results.users.length;

                return (
                  <div key={category} role="group" aria-label={CATEGORY_LABELS[category]} className="mb-1">
                    <p aria-hidden="true" className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-widest text-text-muted">
                      {CATEGORY_LABELS[category]}
                    </p>
                    {items.map((item, idx) => {
                      const globalIdx = baseOffset + idx;
                      const isActive = activeIndex === globalIdx;
                      return (
                        <button
                          key={item.id}
                          id={`${listboxId}-option-${globalIdx}`}
                          role="option"
                          aria-selected={isActive}
                          onClick={() =>
                            handleSelect({
                              ...item,
                              category,
                              categoryLabel: CATEGORY_LABELS[category],
                              href: `${CATEGORY_PATHS[category]}/${item.id}`,
                            })
                          }
                          className={`w-full flex items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                            isActive
                              ? "bg-bg-elevated text-text-primary"
                              : "text-text-secondary hover:bg-bg-elevated hover:text-text-primary"
                          }`}
                        >
                          <span className="flex-1 text-sm font-medium truncate">{item.title}</span>
                          {item.subtitle && (
                            <span className="text-xs text-text-muted truncate max-w-[40%]">{item.subtitle}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
          </div>
        </div>
      </div>
    </div>
  );
}
