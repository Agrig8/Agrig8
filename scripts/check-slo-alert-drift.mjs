#!/usr/bin/env node
/**
 * Fails when an SLO in docs/slo.md is not fully covered: a fast (page) and slow
 * (ticket) burn-rate alert, the recording rules behind them, a staged fault test
 * for each alert, and an entry in docs/slo-review-log.md.
 *
 * Usage: node scripts/check-slo-alert-drift.mjs
 * Exit codes: 0 = no drift, 1 = drift.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const SOURCES = {
  slo: "docs/slo.md",
  reviewLog: "docs/slo-review-log.md",
  recording: "infra/prometheus/slo-recording-rules.yml",
  alerting: "infra/prometheus/slo-alerting-rules.yml",
  faultTests: "infra/prometheus/tests/slo-burn-rate.test.yml",
};

/** Burn windows every SLO needs, keyed by alert severity. */
const BURNS = [
  { kind: "Fast", severity: "page", window: "1h" },
  { kind: "Slow", severity: "ticket", window: "6h" },
];

/** SLO ids from the objectives table, e.g. `| S1 | **API availability** | ...`. */
export function documentedSlos(markdown) {
  return [...markdown.matchAll(/^\|\s*(S\d+)\s*\|\s*\*\*/gm)].map((m) => m[1]);
}

export function alertInventory(alertingRules) {
  return alertingRules
    .split(/^\s*- alert:\s*/m)
    .slice(1)
    .map((block) => ({
      name: block.split(/\s/, 1)[0],
      slo: block.match(/\bslo:\s*(S\d+)/)?.[1],
      severity: block.match(/\bseverity:\s*(\w+)/)?.[1],
      expr: block.match(/^\s*expr:\s*(.+)$/m)?.[1] ?? "",
    }));
}

/** Returns a description of every gap; empty means no drift. */
export function findDrift({ slo, reviewLog, recording, alerting, faultTests }) {
  const problems = [];
  const slos = documentedSlos(slo);
  if (slos.length === 0) problems.push("no SLOs found in docs/slo.md");

  const alerts = alertInventory(alerting);
  const records = new Set(
    [...`${recording}\n${alerting}`.matchAll(/- record:\s*(\S+)/g)].map((m) => m[1]),
  );
  // The log's entry template lives in an HTML comment and is not an entry.
  const logEntries = reviewLog.replace(/<!--[\s\S]*?-->/g, "");

  for (const id of slos) {
    for (const { kind, severity, window } of BURNS) {
      const name = `SLOPE_BudgetBurn_${kind}_${id}`;
      const series = `slo:${id}:error_budget_consumed:ratio${window}`;
      const alert = alerts.find((a) => a.name === name);
      if (!alert) {
        problems.push(`${id}: alert ${name} is missing`);
        continue;
      }
      if (alert.slo !== id || alert.severity !== severity) {
        problems.push(`${id}: ${name} must be labelled slo=${id}, severity=${severity}`);
      }
      if (!alert.expr.includes(series)) problems.push(`${id}: ${name} does not use ${series}`);
      if (!records.has(series)) problems.push(`${id}: recording rule ${series} is missing`);
      // A fault test only counts if it expects the alert to fire.
      const fires = new RegExp(`alertname: ${name}\\s+exp_alerts:\\s+- exp_labels`);
      if (!fires.test(faultTests)) problems.push(`${id}: ${name} has no firing fault test`);
    }
    if (!records.has(`slo:${id}:error_budget_consumed:ratio28d`)) {
      problems.push(`${id}: 28d error-budget recording rule is missing`);
    }
    if (!new RegExp(`\\b${id}\\b`).test(logEntries)) {
      problems.push(`${id}: no entry in docs/slo-review-log.md`);
    }
  }

  for (const alert of alerts) {
    if (!slos.includes(alert.slo)) {
      problems.push(`${alert.name} is for ${alert.slo ?? "no SLO"}, which docs/slo.md does not define`);
    }
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sources = Object.fromEntries(
    Object.entries(SOURCES).map(([key, path]) => [key, readFileSync(resolve(ROOT, path), "utf8")]),
  );
  const problems = findDrift(sources);
  if (problems.length) {
    for (const problem of problems) console.error(`✗ ${problem}`);
    process.exit(1);
  }
  console.log(`✓ ${alertInventory(sources.alerting).length} burn-rate alerts match docs/slo.md`);
}
