/**
 * catalog-parity.test.ts
 *
 * Enforces two contracts for issue #316:
 *
 * 1. KEY-SET PARITY — en.ts and pcm.ts must expose exactly the same set of
 *    dot-path keys. A missing or extra key in either catalog fails the build.
 *
 * 2. NO RAW LITERALS — no file under frontend/src/components/trade/ or
 *    frontend/src/app/trades/ may contain the hardcoded user-visible English
 *    strings that were previously embedded there. The scanner checks for the
 *    exact phrases that were present before the localization work and fails if
 *    any survive. An allowlist covers legitimate non-literal occurrences (e.g.
 *    snapshot fixture data, test helpers, catalog key names themselves).
 */

import * as fs from "fs";
import * as path from "path";

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Recursively collect every dot-path leaf key from a nested object. */
function collectKeys(obj: unknown, prefix = ""): string[] {
  if (typeof obj !== "object" || obj === null) return [prefix];
  return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
    collectKeys(v, prefix ? `${prefix}.${k}` : k),
  );
}

/** Collect all .ts / .tsx source files under a directory, recursively. */
function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Skip __tests__ directories so test fixtures don't trigger the scan
      if (entry.name === "__tests__") continue;
      results.push(...collectSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

// ─── Catalog imports ──────────────────────────────────────────────────────────

// Use require so we can import the raw TS values without the type layer.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const en = (require("../messages/en") as { default: unknown }).default;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pcm = (require("../messages/pcm") as { default: unknown }).default;

// ─── 1. KEY-SET PARITY ────────────────────────────────────────────────────────

describe("catalog key-set parity (en ↔ pcm)", () => {
  const enKeys = new Set(collectKeys(en));
  const pcmKeys = new Set(collectKeys(pcm));

  it("pcm has no keys that are missing from en", () => {
    const extra = [...pcmKeys].filter((k) => !enKeys.has(k));
    expect(extra).toEqual([]);
  });

  it("en has no keys that are missing from pcm", () => {
    const missing = [...enKeys].filter((k) => !pcmKeys.has(k));
    expect(missing).toEqual([]);
  });

  it("both catalogs expose at least the required trade lifecycle namespaces", () => {
    const required = [
      "trade.status.pending",
      "trade.status.inTransit",
      "trade.status.settled",
      "trade.status.disputed",
      "trade.action.confirmDelivery",
      "trade.action.releaseFunds",
      "trade.action.raiseDispute",
      "trade.timeline.stage.tradeCreatedTitle",
      "trade.timeline.stage.escrowFundedTitle",
      "trade.timeline.stage.inTransitTitle",
      "trade.timeline.stage.settledTitle",
      "trade.vault.vaultAmountLocked",
      "trade.empty.noTradesTitle",
      "trade.notes.heading",
      "trade.dispute.modalTitle",
      "trade.confirmModal.confirmDeliveryTitle",
    ];

    for (const key of required) {
      expect(enKeys.has(key)).toBe(true);
      expect(pcmKeys.has(key)).toBe(true);
    }
  });
});

// ─── 2. NO RAW LITERALS (lint-style scan) ─────────────────────────────────────

/**
 * Phrases that must NOT appear as raw string literals in trade components or
 * trade pages after the localization work. Each entry is a substring that was
 * present before — the scan is intentionally conservative (substring, not
 * regex) so it catches copy-paste regressions even with minor punctuation
 * differences.
 *
 * The allowlist below excludes lines that contain the phrase only as a catalog
 * key name, a comment, or inside the catalog files themselves.
 */
const FORBIDDEN_LITERALS: string[] = [
  // Action button labels
  "Raise Dispute",
  "PoD Verification",
  "Confirm Delivery",
  "Release Funds",
  "Deposit Funds",
  "Initiate Dispute",
  "View Contract",
  "Accept Goods",
  // Status text
  "Vault Amount Locked",
  "Smart Contract Secured",
  "SMART CONTRACT SECURED",
  "Need Help?",
  "Dispute Resolution",
  "Open Ticket",
  "Asset Value",
  "Network Gas Est",
  "Financial Summary",
  "All amounts in cNGN",
  "Stellar Path Payment",
  "Contract Details",
  "Trade Parties",
  "Trust Score",
  "Who does what in this trade",
  "Trade Notes",
  "No notes yet",
  // Trade lifecycle timeline
  "Trade Created",
  "Escrow Funded",
  "In Transit",
  "Trade Lifecycle",
  "Transaction Timeline",
  // Page labels
  "Trade Details",
  "Back to Trades",
  "No trades yet",
  "Create Your First Trade",
  "No actions available",
  "not a party to this trade",
  // Modal copy
  "Confirm Goods Acceptance",
  "Waiting for Freighter wallet signature",
  "Funds Released",
  "Dispute Submitted",
  // Detail page labels
  "Buyer wallet address",
  "Seller wallet address",
  "Total trade value",
  "Buyer's share of loss",
  "Seller's share of loss",
  "Mediation controls are available",
];

/**
 * Lines that may legitimately contain a forbidden phrase and should be skipped.
 * These are:
 *   - Lines that only contain a catalog key reference (the string is the key value, not raw copy)
 *   - Import lines
 *   - Lines inside catalog/message files
 *   - Comment lines
 */
function isAllowedLine(line: string, filePath: string): boolean {
  const trimmed = line.trim();

  // The catalog files themselves define the strings — always allowed
  if (filePath.includes(path.join("i18n", "messages"))) return true;

  // Pure comment lines
  if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return true;

  // Import / require statements
  if (trimmed.startsWith("import ") || trimmed.startsWith("require(")) return true;

  // Lines that call t() — the string is a key argument, not rendered text
  if (trimmed.includes('t("trade.') || trimmed.includes("t('trade.")) return true;

  // aria-label or data-testid with the phrase (non-visible in catalog; acceptable)
  if (trimmed.includes("aria-label=") && trimmed.includes('"')) return true;

  return false;
}

describe("no hardcoded trade lifecycle strings in components or pages", () => {
  const workspaceRoot = path.resolve(__dirname, "../../../../../");
  const scanDirs = [
    path.join(workspaceRoot, "frontend", "src", "components", "trade"),
    path.join(workspaceRoot, "frontend", "src", "app", "trades"),
  ];

  const sourceFiles = scanDirs
    .filter((d) => fs.existsSync(d))
    .flatMap(collectSourceFiles);

  it("scans at least the expected source files", () => {
    // Sanity-check: the directories exist and we found files to scan
    expect(sourceFiles.length).toBeGreaterThan(0);
  });

  for (const forbidden of FORBIDDEN_LITERALS) {
    it(`"${forbidden}" does not appear as a raw literal`, () => {
      const violations: string[] = [];

      for (const file of sourceFiles) {
        const lines = fs.readFileSync(file, "utf-8").split("\n");
        lines.forEach((line, idx) => {
          if (line.includes(forbidden) && !isAllowedLine(line, file)) {
            violations.push(`${path.relative(workspaceRoot, file)}:${idx + 1} → ${line.trim()}`);
          }
        });
      }

      if (violations.length > 0) {
        throw new Error(
          `Raw literal "${forbidden}" found in ${violations.length} location(s):\n` +
            violations.map((v) => `  ${v}`).join("\n"),
        );
      }
    });
  }
});
