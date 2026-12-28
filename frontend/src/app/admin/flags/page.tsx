"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { useFlags } from "@/components/FeatureFlagsProvider";
import { Breadcrumb } from "@/components/ui/Breadcrumb";
import { Badge } from "@/components/ui/Badge";
import { generateBreadcrumbs } from "@/lib/breadcrumbs";
import {
  FLAG_NAMES,
  resolveFlagCatalog,
  type FeatureFlags,
  type FlagSource,
} from "@/lib/featureFlags";

const SOURCE_LABELS: Record<FlagSource, string> = {
  remote: "Remote",
  env: "Env override",
  default: "Catalog default",
};

/**
 * Admin Feature Flags catalog.
 *
 * Read-only table of every registered flag with its effective state,
 * description, audience, rollout percentage, and source (remote backend,
 * env override, or catalog default). Gated by the admin allowlist.
 */
export default function AdminFlagsPage() {
  const router = useRouter();
  const { isAuthenticated, isLoading } = useAuth();
  const isAdmin = useIsAdmin();
  const flagContext = useFlags();

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated || !isAdmin) {
      router.replace("/access-denied");
    }
  }, [isLoading, isAuthenticated, isAdmin, router]);

  if (isLoading || !isAuthenticated || !isAdmin) {
    return null;
  }

  const currentFlags = Object.fromEntries(
    FLAG_NAMES.map((name) => [name, flagContext[name]]),
  ) as FeatureFlags;

  const entries = resolveFlagCatalog(currentFlags, {
    sources: flagContext.sources,
  });

  return (
    <section
      className="mx-auto max-w-6xl px-6 py-8"
      data-testid="admin-flags-page"
    >
      <Breadcrumb items={generateBreadcrumbs("/admin/flags")} />

      <header className="mt-4 mb-6">
        <h1 className="text-3xl font-bold text-text-primary">Feature Flags</h1>
        <p className="mt-2 text-text-secondary">
          Read-only catalog of all registered flags, their effective state,
          audience, rollout context, and source.
        </p>
      </header>

      <div className="overflow-x-auto rounded-xl border border-border-default bg-card">
        <table
          className="w-full text-left text-sm"
          data-testid="flag-catalog-table"
        >
          <caption className="sr-only">
            Feature flag catalog with state, description, audience, rollout,
            and source
          </caption>
          <thead>
            <tr className="border-b border-border-default text-xs uppercase tracking-wide text-text-muted">
              <th scope="col" className="px-4 py-3 font-semibold">
                Flag
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                State
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                Description
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                Audience
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                Rollout
              </th>
              <th scope="col" className="px-4 py-3 font-semibold">
                Source
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {entries.map((entry) => (
              <tr key={entry.name} data-testid={`flag-row-${entry.name}`}>
                <th
                  scope="row"
                  className="px-4 py-3 font-mono text-xs font-semibold text-text-primary"
                >
                  {entry.name}
                </th>
                <td className="px-4 py-3">
                  <Badge
                    variant={entry.enabled ? "success" : "neutral"}
                    size="sm"
                  >
                    {entry.enabled ? "Enabled" : "Disabled"}
                  </Badge>
                </td>
                <td className="px-4 py-3 text-text-secondary">
                  {entry.description}
                </td>
                <td className="px-4 py-3 text-text-secondary">
                  {entry.audience}
                </td>
                <td className="px-4 py-3 text-text-secondary">
                  {entry.rolloutPercentage >= 100
                    ? "100% (all users)"
                    : `${entry.rolloutPercentage}% (sticky)`}
                </td>
                <td className="px-4 py-3 text-text-secondary">
                  {SOURCE_LABELS[entry.source]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
