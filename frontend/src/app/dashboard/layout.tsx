import type { Metadata } from "next";
import { routeMeta } from "@/lib/routeMetadata";
import OfflineQueueBanner from "@/components/layout/OfflineQueueBanner";

export const metadata: Metadata = routeMeta.dashboard;

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <OfflineQueueBanner />
      {children}
    </>
  );
}