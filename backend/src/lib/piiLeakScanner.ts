/**
 * Runtime PII-leak scanner (#233).
 *
 * Sweeps a sample of already-*redacted* log lines (see logSampleBuffer.ts)
 * and flags anything that still looks like PII. This exists because
 * `redactPii` (middleware/logger.ts's `hooks.logMethod`) is the enforcement
 * point, but enforcement points can regress — a new field name that isn't on
 * the denylist, a payload shape the pattern pass doesn't cover, a caller
 * that stringifies before logging. The scanner is the safety net that turns
 * "we assume redaction still works" into a recurring, alertable check.
 *
 * Findings never include the leaked value itself — only its location and
 * pattern — so investigating a scanner alert doesn't itself become a PII
 * exposure.
 */

const SCAN_EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const SCAN_PHONE_PATTERN =
  /(?:\+\d{6,15})|(?:\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b)|(?:\b\(\d{2,4}\)[-.\s]?\d{3,4}[-.\s]?\d{3,4}\b)/;
/** Device identifiers: iOS IDFA/IDFV, Android advertising IDs, and generic device/installation ids. */
const SCAN_DEVICE_ID_PATTERN =
  /(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|(?:\b(?:idfa|idfv|gpsadid|oaid|androidid|deviceid|installationid)[:=]\s*[a-z0-9-]{8,}\b)/i;
/** Authorization / cookie / signature style header values that must never be logged verbatim. */
const SCAN_AUTH_HEADER_PATTERN =
  /(?:\b(?:bearer|basic)\s+[a-z0-9._~+/=-]{8,}\b)|(?:\b(?:stripe|webhook)[-_]?signature\s*[:=]\s*[a-z0-9_=,]{8,}\b)/i;

export type PiiLeakKind =
  | "email"
  | "phone"
  | "device_id"
  | "webhook_payload"
  | "webhook_header"
  | "dispute_note"
  | "unredacted_denylisted_field";

export interface PiiLeakFinding {
  lineIndex: number;
  kind: PiiLeakKind;
  /** Dot-path to the offending field within the parsed log record, e.g. "trade.buyerContact.email". */
  path: string;
}

/** Same denylist semantics as logRedaction.ts, duplicated intentionally: this checks the *outcome*, not the same code path, so a bug in one doesn't hide a bug in the other. */
const DENYLISTED_FIELD_NAMES = new Set([
  "email",
  "emailaddress",
  "phone",
  "phonenumber",
  "mobile",
  "mobilenumber",
  "ssn",
  "password",
  "pin",
  "otp",
  "cvv",
  "cardnumber",
  "secretkey",
  "privatekey",
  "walletsecret",
  "seedphrase",
  "mnemonic",
  // Device identifiers (deviceContext.ts)
  "deviceid",
  "deviceidentifier",
  "idfa",
  "idfv",
  "advertisingid",
  "adid",
  "gpsadid",
  "oaid",
  "androidid",
  "installationid",
  "pushToken",
  "pushtoken",
  "devicetoken",
  "fingerprint",
  "devicefingerprint",
  // Webhook payload bodies and headers
  "webhookpayload",
  "webhookbody",
  "webhookheaders",
  "rawbody",
  "rawpayload",
  "payloadbody",
  "requestbody",
  "requestheaders",
  "headers",
  "signature",
  "webhooksignature",
  "stripesignature",
  // Dispute note free text
  "disputenote",
  "disputenotes",
  "disputemessage",
  "disputefreetext",
  "notefreetext",
  "freetext",
]);

function normalizeFieldName(key: string): string {
  return key.toLowerCase().replace(/[^a-z]/g, "");
}

function walk(value: unknown, path: string, findings: PiiLeakFinding[], lineIndex: number, depth: number): void {
  if (depth > 10 || value === null || value === undefined) {
    return;
  }

  if (typeof value === "string") {
    if (value === "[REDACTED]" || value.startsWith("[REDACTED_")) {
      return;
    }
    if (SCAN_EMAIL_PATTERN.test(value)) {
      findings.push({ lineIndex, kind: "email", path });
    } else if (SCAN_PHONE_PATTERN.test(value)) {
      findings.push({ lineIndex, kind: "phone", path });
    } else if (SCAN_DEVICE_ID_PATTERN.test(value)) {
      findings.push({ lineIndex, kind: "device_id", path });
    } else if (SCAN_AUTH_HEADER_PATTERN.test(value)) {
      findings.push({ lineIndex, kind: "webhook_header", path });
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item, i) => walk(item, `${path}[${i}]`, findings, lineIndex, depth + 1));
    return;
  }

  if (typeof value === "object") {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      const childPath = path ? `${path}.${key}` : key;
      const normalizedKey = normalizeFieldName(key);
      if (DENYLISTED_FIELD_NAMES.has(normalizedKey) && !isRedactedValue(val)) {
        findings.push({
          lineIndex,
          kind: classifyDenylistedField(normalizedKey),
          path: childPath,
        });
        continue;
      }
      walk(val, childPath, findings, lineIndex, depth + 1);
    }
  }
}

/** A value counts as redacted when it is the placeholder, a redaction marker, or an empty/absent container. */
function isRedactedValue(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === "string") {
    return value === "" || value === "[REDACTED]" || value.startsWith("[REDACTED_");
  }
  if (Array.isArray(value)) {
    return value.length === 0;
  }
  if (typeof value === "object") {
    return Object.keys(value as Record<string, unknown>).length === 0;
  }
  return false;
}

/** Maps a denylisted field name to the most actionable finding kind for the scanner report. */
function classifyDenylistedField(normalizedKey: string): PiiLeakKind {
  if (
    normalizedKey.includes("webhook") ||
    normalizedKey === "rawbody" ||
    normalizedKey === "rawpayload" ||
    normalizedKey === "payloadbody" ||
    normalizedKey === "requestbody"
  ) {
    return "webhook_payload";
  }
  if (
    normalizedKey === "headers" ||
    normalizedKey === "requestheaders" ||
    normalizedKey === "signature" ||
    normalizedKey === "webhooksignature" ||
    normalizedKey === "stripesignature"
  ) {
    return "webhook_header";
  }
  if (normalizedKey.includes("dispute") || normalizedKey.includes("freetext") || normalizedKey === "notefreetext") {
    return "dispute_note";
  }
  if (
    normalizedKey.includes("device") ||
    normalizedKey.includes("idfa") ||
    normalizedKey.includes("idfv") ||
    normalizedKey.includes("adid") ||
    normalizedKey.includes("oaid") ||
    normalizedKey.includes("androidid") ||
    normalizedKey.includes("installation") ||
    normalizedKey.includes("pushtoken") ||
    normalizedKey.includes("fingerprint")
  ) {
    return "device_id";
  }
  return "unredacted_denylisted_field";
}

/**
 * Scans a batch of log lines (each expected to be a JSON object, one per
 * line — pino's default format) for suspected PII that survived redaction.
 * Lines that aren't valid JSON are skipped (nothing structured to check).
 */
export function scanForPiiLeaks(lines: string[]): PiiLeakFinding[] {
  const findings: PiiLeakFinding[] = [];

  lines.forEach((line, lineIndex) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    walk(parsed, "", findings, lineIndex, 0);
  });

  return findings;
}
