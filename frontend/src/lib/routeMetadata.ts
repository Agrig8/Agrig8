/**
 * Centralized page metadata for all app routes.
 *
 * Import `routeMeta` and spread the relevant entry into each route's
 * `export const metadata: Metadata = { ...routeMeta.trades }`.
 * This keeps titles and descriptions consistent and in one place.
 */

const APP_NAME = "innov8";
const APP_TAGLINE = "Secure Agricultural Escrow";

function title(page: string): string {
  return `${page} — ${APP_NAME}`;
}

export const routeMeta = {
  dashboard: {
    title: title("Dashboard"),
    description: "Overview of your active trades, balances, and recent activity.",
  },
  trades: {
    title: title("Trades"),
    description: "Browse, create, and manage your agricultural escrow trades.",
  },
  tradesCreate: {
    title: title("New Trade"),
    description: "Open a new escrow trade with a buyer or seller.",
  },
  tradesDetail: {
    title: title("Trade Details"),
    description: "View the status, timeline, and actions for a single escrow trade.",
  },
  mediator: {
    title: title("Mediator Portal"),
    description: "Review and resolve disputes assigned to you as a mediator.",
  },
  mediatorDisputes: {
    title: title("Disputes"),
    description: "Active and historical dispute cases requiring mediator review.",
  },
  profile: {
    title: title("Profile"),
    description: "View your wallet identity and account information.",
  },
  reputation: {
    title: title("Reputation"),
    description: "Your trust score, completed trades, and dispute history.",
  },
  settings: {
    title: title("Settings"),
    description: `Configure your ${APP_NAME} account preferences, notifications, and security.`,
  },
  vault: {
    title: title("Vault"),
    description: "Manage your Stellar asset balances and escrow funds.",
  },
  vaultManage: {
    title: title("Manage Vault"),
    description: "Deposit, withdraw, and configure your escrow vault assets.",
    breadcrumbLabel: "Manage",
  },
  streams: {
    title: title("Payment Streams"),
    description: "Monitor active payment streams linked to your escrow trades.",
  },
  streamsDetail: {
    title: title("Stream Details"),
    description: "View the status and timeline of a single payment stream.",
    breadcrumbLabel: "Stream",
  },
  help: {
    title: title("Help"),
    description: `Documentation and support resources for ${APP_NAME} users.`,
  },
  accessDenied: {
    title: title("Access Denied"),
    description: "You do not have permission to view this page.",
  },
  adminDashboard: {
    title: title("Admin Dashboard"),
    description: "Platform-wide metrics, health, and administrative controls.",
    breadcrumbLabel: "Dashboard",
  },
  adminAudit: {
    title: title("Audit History"),
    description: "Full audit trail of platform events and admin actions.",
    breadcrumbLabel: "Audit",
  },
  adminStreams: {
    title: title("Stream Management"),
    description: "Monitor and manage all active payment streams across the platform.",
    breadcrumbLabel: "Streams",
  },
  adminStreamsDetail: {
    title: title("Stream Details"),
    description: "Inspect and manage a single platform payment stream.",
    breadcrumbLabel: "Stream",
  },
  mediatorDisputesDetail: {
    title: title("Dispute Case"),
    description: "Review evidence and issue a ruling on a dispute case.",
    breadcrumbLabel: "Dispute",
  },
  assets: {
    title: title("Assets"),
    description: "Browse supported Stellar assets and their current rates.",
  },
  assetsDetail: {
    title: title("Asset Details"),
    description: "Detailed information and history for a Stellar asset.",
    breadcrumbLabel: "Asset",
  },
  devTest: {
    title: title("Dev Test"),
    description: "Internal component and integration test sandbox.",
    breadcrumbLabel: "Dev Test",
  },
  devTestModal: {
    title: title("Modal Test"),
    description: "Modal component test harness.",
    breadcrumbLabel: "Modal",
  },
  devTestStatusBadge: {
    title: title("Status Badge Test"),
    description: "Status badge component test harness.",
    breadcrumbLabel: "Status Badge",
  },
} as const satisfies Record<string, { title: string; description: string; breadcrumbLabel?: string }>;

export type RouteKey = keyof typeof routeMeta;

/**
 * Convenience helper: returns the routeMeta entry for a given key, falling back
 * to siteMetadata defaults so callers never get undefined.
 */
export function getRouteMeta(key: RouteKey): { title: string; description: string } {
  return routeMeta[key];
}

/** Site-level defaults — used by root layout when no page-level metadata applies. */
export const siteMetadata = {
  title: {
    default: `${APP_NAME} — ${APP_TAGLINE}`,
    template: `%s — ${APP_NAME}`,
  },
  description: `Blockchain-powered agricultural trade settlement on Stellar.`,
};
