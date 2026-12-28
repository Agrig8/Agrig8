"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { api } from "@/lib/api";
import { isForbiddenError } from "@/lib/errorHandler";
import { trackAdminEvent } from "@/lib/analytics";
import { generateBreadcrumbs } from "@/lib/breadcrumbs";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { ForbiddenState } from "@/components/ui/ForbiddenState";
import { Button } from "@/components/ui/Button";
import { AuditTimeline } from "@/components/admin/AuditTimeline";
import type { AdminAuditCursorResponse } from "@/lib/api";

const TIMELINE_MAX_HEIGHT = 700;

export interface AdminAuditFilters {
  actor: string;
  action: string;
  date: string;
}

export function parseAuditFilters(searchParams: URLSearchParams | null | undefined): AdminAuditFilters {
  return {
    actor: searchParams?.get("actor")?.trim() ?? "",
    action: searchParams?.get("action")?.trim() ?? "",
    date: searchParams?.get("date")?.trim() ?? "",
  };
}

export function serializeAuditFilters(
  currentParams: URLSearchParams | null | undefined,
  filters: AdminAuditFilters,
): URLSearchParams {
  const params = new URLSearchParams(currentParams?.toString() ?? "");

  const nextFilters: Record<string, string> = {
    actor: filters.actor.trim(),
    action: filters.action.trim(),
    date: filters.date.trim(),
  };

  for (const key of Object.keys(nextFilters)) {
    const value = nextFilters[key as keyof AdminAuditFilters];
    if (value) {
      params.set(key, value);
    } else {
      params.delete(key);
    }
  }

  return params;
}

export default function AdminAuditHistoryPage() {
  const { token, isAuthenticated } = useAuth();
  const isAdmin = useIsAdmin();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const breadcrumbs = generateBreadcrumbs(pathname ?? "/admin/audit");

  const filters = parseAuditFilters(searchParams);
  const [forbidden, setForbidden] = useState(false);

  const hasActiveFilters = Boolean(filters.actor || filters.action || filters.date);

  const updateFilters = useCallback(
    (nextFilters: AdminAuditFilters) => {
      const params = serializeAuditFilters(searchParams, nextFilters);
      const nextUrl = params.toString() ? `${pathname}?${params.toString()}` : pathname ?? "/admin/audit";
      router.replace(nextUrl, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  /**
   * fetchPage is the cursor-pagination driver consumed by AuditTimeline.
   * It is stable across re-renders (useCallback with stable deps) so the
   * timeline does not unnecessarily reset when the parent re-renders.
   */
  const fetchPage = useCallback(
    async (cursor: string | null, limit: number): Promise<AdminAuditCursorResponse> => {
      if (!isAuthenticated || !token) {
        return { items: [], pageInfo: { nextCursor: null, hasNextPage: false, limit } };
      }

      try {
        const result = await api.adminAudit.listCursor(token, { cursor, limit });
        if (cursor === null) {
          trackAdminEvent("admin_audit_page_view", "success", { cursor: "initial" });
        }
        return result;
      } catch (err) {
        const { ApiError } = await import("@/lib/api");
        if (err instanceof ApiError && isForbiddenError(err)) {
          setForbidden(true);
          trackAdminEvent("admin_audit_page_view", "failed", { reason: "forbidden" });
        } else {
          trackAdminEvent("admin_audit_page_view", "failed", { reason: "error" });
        }
        throw err;
      }
    },
    [token, isAuthenticated],
  );

  if (!isAdmin || forbidden) {
    return (
      <div className="px-6 py-8 max-w-6xl mx-auto" data-testid="admin-audit-page">
        <ForbiddenState />
      </div>
    );
  }

  return (
    <div className="px-6 py-8 max-w-6xl mx-auto" data-testid="admin-audit-page">
      <Breadcrumbs items={breadcrumbs} className="mb-3" />
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-3xl font-bold text-text-primary">Admin Action History</h1>
      </div>

      {/* Filter bar */}
      <div className="mb-6 grid gap-3 rounded-lg border border-border-default bg-bg-elevated p-4 md:grid-cols-[1.5fr_1.2fr_1fr_auto]">
        <label className="flex flex-col gap-1 text-sm text-text-secondary">
          <span>Actor</span>
          <input
            aria-label="Filter by actor"
            type="text"
            value={filters.actor}
            onChange={(event) => updateFilters({ ...filters, actor: event.target.value })}
            placeholder="Search actor"
            className="rounded-md border border-border-default bg-bg-base px-3 py-2 text-sm text-text-primary outline-none focus:border-border-hover"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm text-text-secondary">
          <span>Action type</span>
          <input
            aria-label="Filter by action type"
            type="text"
            value={filters.action}
            onChange={(event) => updateFilters({ ...filters, action: event.target.value })}
            placeholder="e.g. TREASURY_WITHDRAW"
            className="rounded-md border border-border-default bg-bg-base px-3 py-2 text-sm text-text-primary outline-none focus:border-border-hover"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm text-text-secondary">
          <span>Date</span>
          <input
            aria-label="Filter by date"
            type="date"
            value={filters.date}
            onChange={(event) => updateFilters({ ...filters, date: event.target.value })}
            className="rounded-md border border-border-default bg-bg-base px-3 py-2 text-sm text-text-primary outline-none focus:border-border-hover"
          />
        </label>

        <div className="flex items-end">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => updateFilters({ actor: "", action: "", date: "" })}
            className="w-full md:w-auto"
            disabled={!hasActiveFilters}
          >
            Clear filters
          </Button>
        </div>
      </div>

      {/* Timeline — cursor-paginated, virtualized */}
      <AuditTimeline
        fetchPage={fetchPage}
        maxHeight={TIMELINE_MAX_HEIGHT}
      />
    </div>
  );
}