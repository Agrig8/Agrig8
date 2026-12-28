import { prisma } from "../lib/db";
import { appLogger } from "../middleware/logger";

/**
 * Daily notification digest builder.
 *
 * Aggregates the prior day's in-app notifications for a single opted-in user
 * and renders a PII-redacted plain-text digest body.
 */

export interface DigestNotificationRow {
  id: string;
  title: string;
  message: string;
  type: string;
  createdAt: Date;
}

export interface DigestEntry {
  id: string;
  type: string;
  title: string;
  message: string;
  createdAt: string;
}

export interface DailyDigest {
  userAddress: string;
  windowStart: Date;
  windowEnd: Date;
  count: number;
  entries: DigestEntry[];
  text: string;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;
const WALLET_RE = /\bG[A-Z2-7]{55}\b/g;

/** Redact emails, phone numbers and Stellar wallet addresses from free text. */
export function redactPii(value: string): string {
  return value
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(WALLET_RE, "[REDACTED_WALLET]")
    .replace(PHONE_RE, "[REDACTED_PHONE]");
}

/** Returns the [start, end) UTC window covering the prior calendar day. */
export function priorDayWindow(now: Date = new Date()): { start: Date; end: Date } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  return { start, end };
}

export function renderDigestText(entries: DigestEntry[]): string {
  if (entries.length === 0) return "";
  const lines = entries.map(
    (e) => `- [${e.type}] ${redactPii(e.title)}: ${redactPii(e.message)}`,
  );
  return `Your daily Agrig8 notification digest (${entries.length} update${entries.length === 1 ? "" : "s"}):\n\n${lines.join("\n")}`;
}

/**
 * Builds the digest for one user. Content is drawn exclusively from that
 * user's own notifications within the window.
 */
export async function buildDailyDigest(
  userAddress: string,
  window: { start: Date; end: Date },
): Promise<DailyDigest> {
  const rows = (await prisma.inAppNotification.findMany({
    where: {
      userAddress,
      createdAt: { gte: window.start, lt: window.end },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, title: true, message: true, type: true, createdAt: true },
  })) as DigestNotificationRow[];

  const entries: DigestEntry[] = rows.map((r) => ({
    id: r.id,
    type: r.type,
    title: redactPii(r.title),
    message: redactPii(r.message),
    createdAt: r.createdAt.toISOString(),
  }));

  return {
    userAddress,
    windowStart: window.start,
    windowEnd: window.end,
    count: entries.length,
    entries,
    text: renderDigestText(entries),
  };
}

/**
 * Sends the digest through the existing email path. The current email
 * transport is the notification queue's email branch; failures are logged
 * and reported as `false` so one user cannot abort the batch.
 */
export async function sendDigestEmail(
  digest: DailyDigest,
  send: (payload: { to: string; subject: string; text: string }) => Promise<void>,
): Promise<boolean> {
  if (digest.count === 0) return false;
  try {
    await send({
      to: digest.userAddress,
      subject: "Your daily Agrig8 notification digest",
      text: digest.text,
    });
    return true;
  } catch (err) {
    appLogger.warn({ err, userAddress: digest.userAddress }, "Digest email send failed");
    return false;
  }
}
