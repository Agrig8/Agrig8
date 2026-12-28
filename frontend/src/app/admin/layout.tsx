"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";

const ADMIN_NAV_ITEMS = [
  { href: "/admin/dashboard", label: "Dashboard" },
  { href: "/admin/streams", label: "Streams" },
  { href: "/admin/audit", label: "Audit" },
  { href: "/admin/flags", label: "Feature Flags" },
];

/**
 * Layout for every page under `/admin`. Wraps the route guard (redirects
 * unauthenticated/non-admin callers away before admin content renders) and
 * the ErrorBoundary so an unexpected error on an admin page shows a
 * recoverable fallback instead of crashing the app shell.
 */
export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const { isAuthenticated, isLoading } = useAuth();
  const isAdmin = useIsAdmin();

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated || !isAdmin) {
      router.replace("/access-denied");
    }
  }, [isLoading, isAuthenticated, isAdmin, router]);

  if (isLoading || !isAuthenticated || !isAdmin) {
    return null;
  }

  return (
    <ErrorBoundary backLabel="Back to admin" backHref="/admin">
      <nav
        aria-label="Admin navigation"
        className="flex flex-wrap items-center gap-1 border-b border-border-default bg-card px-6 py-2 text-sm"
      >
        {ADMIN_NAV_ITEMS.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="rounded px-3 py-1.5 text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {children}
    </ErrorBoundary>
  );
}
