/**
 * Tests for scripts/check-slo-alert-drift.mjs, run against the real SLO files so
 * each case is one edit away from what is committed.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SOURCES, alertInventory, documentedSlos, findDrift } from "../check-slo-alert-drift.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sources = Object.fromEntries(
  Object.entries(SOURCES).map(([key, path]) => [key, readFileSync(resolve(ROOT, path), "utf8")]),
);

describe("check-slo-alert-drift", () => {
  it("passes for the committed files", () => {
    expect(findDrift(sources)).toEqual([]);
  });

  it("finds a fast and slow alert for every documented SLO", () => {
    const slos = documentedSlos(sources.slo);
    expect(slos).toEqual(["S1", "S2", "S3", "S4"]);
    expect(alertInventory(sources.alerting)).toHaveLength(slos.length * 2);
  });

  it("fails when an alert is deleted", () => {
    const alerting = sources.alerting.replace("- alert: SLOPE_BudgetBurn_Slow_S2", "- x:");
    expect(findDrift({ ...sources, alerting })).toContain(
      "S2: alert SLOPE_BudgetBurn_Slow_S2 is missing",
    );
  });

  it("fails when an SLO is documented without alerts", () => {
    const slo = `${sources.slo}\n| S9 | **New objective** | ratio | 99% |\n`;
    expect(findDrift({ ...sources, slo })).toEqual(
      expect.arrayContaining([
        "S9: alert SLOPE_BudgetBurn_Fast_S9 is missing",
        "S9: no entry in docs/slo-review-log.md",
      ]),
    );
  });

  it("fails when an alert outlives its SLO", () => {
    const slo = sources.slo.replace(/^\| S4 \| \*\*.*$/m, "");
    expect(findDrift({ ...sources, slo })).toContain(
      "SLOPE_BudgetBurn_Fast_S4 is for S4, which docs/slo.md does not define",
    );
  });

  it("fails when a fault test is removed", () => {
    const faultTests = sources.faultTests.replaceAll("SLOPE_BudgetBurn_Fast_S3", "Other");
    expect(findDrift({ ...sources, faultTests })).toEqual([
      "S3: SLOPE_BudgetBurn_Fast_S3 has no firing fault test",
    ]);
  });
});
