import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * Per-route metadata for /admin/flags.
 * Overrides the admin section's default title template.
 */
export const metadata: Metadata = {
  title: "Feature Flags",
  description:
    "Read-only catalog of all registered feature flags and their rollout state.",
};

export default function AdminFlagsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <>{children}</>;
}
