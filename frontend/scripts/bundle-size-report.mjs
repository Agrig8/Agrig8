/**
 * Bundle-size reporting and budget enforcement — Issue #330.
 *
 * Usage (compare two builds):
 *   node scripts/bundle-size-report.mjs <current-build> <base-build> <output.json> <current-sha> <base-sha>
 *
 * Usage (budget check only, no baseline needed):
 *   node scripts/bundle-size-report.mjs --budget-check <current-build>
 *
 * Budgets are declared in frontend/performance-budgets.json.
 * CI fails (non-zero exit) when:
 *   - The global gzip delta exceeds global.allowanceBytes, OR
 *   - Any route's gzip size exceeds its absoluteGzipLimitBytes.
 */

import { gzipSync } from "node:zlib";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

// ---------------------------------------------------------------------------
// File discovery
// ---------------------------------------------------------------------------

async function javascriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return javascriptFiles(entryPath);
      return entry.isFile() && entry.name.endsWith(".js") ? [entryPath] : [];
    })
  );
  return files.flat().sort();
}

// ---------------------------------------------------------------------------
// Bundle summarisation
// ---------------------------------------------------------------------------

export async function summarizeBundle(buildDirectory) {
  const chunksDirectory = path.join(buildDirectory, "static", "chunks");
  const files = await javascriptFiles(chunksDirectory);
  if (files.length === 0) {
    throw new Error(`No JavaScript chunks found in ${chunksDirectory}`);
  }

  let rawBytes = 0;
  let gzipBytes = 0;
  for (const file of files) {
    const contents = await readFile(file);
    rawBytes += contents.byteLength;
    gzipBytes += gzipSync(contents, { level: 9 }).byteLength;
  }

  return { chunks: files.length, rawBytes, gzipBytes };
}

// ---------------------------------------------------------------------------
// Per-route budget measurement
// ---------------------------------------------------------------------------

/**
 * Walk the chunks directory and compute gzip size for files whose path
 * contains the route pattern.
 */
async function measureRouteGzip(chunksDirectory, pathPattern) {
  const all = await javascriptFiles(chunksDirectory);
  const re = new RegExp(pathPattern.replace(/\//g, path.sep === "\\" ? "\\\\" : "/"));
  const matched = all.filter((f) => re.test(f));
  if (matched.length === 0) return null; // route not built (e.g. not in this Next.js app)

  let gzipBytes = 0;
  for (const file of matched) {
    const contents = await readFile(file);
    gzipBytes += gzipSync(contents, { level: 9 }).byteLength;
  }
  return { gzipBytes, fileCount: matched.length };
}

// ---------------------------------------------------------------------------
// Budget enforcement
// ---------------------------------------------------------------------------

/**
 * Load the declarative performance-budgets.json and check a build against it.
 * Returns { passed, violations } where violations is an array of human-readable
 * messages describing which limits were exceeded.
 *
 * @param {string} buildDirectory  Path to the Next.js .next directory.
 * @param {object|null} deltaReport  Optional { deltaGzipBytes } from writeBundleReport;
 *                                   used to check the global allowance.
 */
export async function checkBudgets(buildDirectory, deltaReport = null) {
  const budgetPath = new URL("../performance-budgets.json", import.meta.url);
  const budgets = JSON.parse(await readFile(budgetPath, "utf8"));

  const violations = [];
  const chunksDirectory = path.join(buildDirectory, "static", "chunks");

  // 1. Global delta check (requires a baseline comparison)
  if (
    deltaReport !== null &&
    typeof deltaReport.deltaGzipBytes === "number" &&
    budgets.global?.allowanceBytes !== undefined
  ) {
    if (deltaReport.deltaGzipBytes > budgets.global.allowanceBytes) {
      violations.push(
        `Global gzip delta +${(deltaReport.deltaGzipBytes / 1024).toFixed(1)} KiB ` +
          `exceeds allowance of ${(budgets.global.allowanceBytes / 1024).toFixed(1)} KiB`
      );
    }
  }

  // 2. Per-route absolute limits
  for (const route of budgets.routes ?? []) {
    const result = await measureRouteGzip(chunksDirectory, route.pathPattern);
    if (result === null) continue; // route not present in this build — skip

    if (
      route.absoluteGzipLimitBytes !== undefined &&
      result.gzipBytes > route.absoluteGzipLimitBytes
    ) {
      violations.push(
        `Route "${route.name}": gzip size ${(result.gzipBytes / 1024).toFixed(1)} KiB ` +
          `exceeds absolute limit of ${(route.absoluteGzipLimitBytes / 1024).toFixed(1)} KiB`
      );
    }
  }

  return { passed: violations.length === 0, violations };
}

// ---------------------------------------------------------------------------
// Combined report + budget write
// ---------------------------------------------------------------------------

export async function writeBundleReport(
  currentDirectory,
  baselineDirectory,
  outputPath,
  currentRevision = null,
  baselineRevision = null
) {
  const [current, baseline] = await Promise.all([
    summarizeBundle(currentDirectory),
    summarizeBundle(baselineDirectory),
  ]);
  const deltaGzipBytes = current.gzipBytes - baseline.gzipBytes;
  const report = {
    current,
    baseline,
    deltaGzipBytes,
    currentRevision,
    baselineRevision,
  };
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);

  // Run budget checks and append results to the report file
  const budgetResult = await checkBudgets(currentDirectory, { deltaGzipBytes });
  const fullReport = { ...report, budgetCheck: budgetResult };
  await writeFile(outputPath, `${JSON.stringify(fullReport, null, 2)}\n`);

  return fullReport;
}

// ---------------------------------------------------------------------------
// CLI entry-point
// ---------------------------------------------------------------------------

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);

  // Budget-check only mode: --budget-check <build-dir>
  if (args[0] === "--budget-check") {
    const buildDir = args[1];
    if (!buildDir) {
      console.error("Usage: node scripts/bundle-size-report.mjs --budget-check <build-dir>");
      process.exitCode = 1;
    } else {
      try {
        const result = await checkBudgets(buildDir);
        if (result.passed) {
          console.log("✓ All bundle budgets passed");
        } else {
          console.error("✗ Bundle budget violations:");
          for (const v of result.violations) {
            console.error(`  - ${v}`);
          }
          process.exitCode = 1;
        }
      } catch (error) {
        console.error("Failed to check bundle budgets:", error);
        process.exitCode = 1;
      }
    }
  } else {
    // Compare mode: <current> <base> <output> <current-sha> <base-sha>
    const [currentDirectory, baselineDirectory, outputPath, currentRevision, baselineRevision] =
      args;
    if (!currentDirectory || !baselineDirectory || !outputPath || !currentRevision || !baselineRevision) {
      console.error(
        "Usage: node scripts/bundle-size-report.mjs <current-build> <base-build> <output.json> <current-sha> <base-sha>"
      );
      process.exitCode = 1;
    } else {
      try {
        const report = await writeBundleReport(
          currentDirectory,
          baselineDirectory,
          outputPath,
          currentRevision,
          baselineRevision
        );
        const deltaLabel = report.deltaGzipBytes >= 0 ? "+" : "";
        console.log(
          `Gzipped JS chunks: ${(report.current.gzipBytes / 1024).toFixed(1)} KiB ` +
            `(${deltaLabel}${(report.deltaGzipBytes / 1024).toFixed(1)} KiB vs base)`
        );
        if (report.budgetCheck.passed) {
          console.log("✓ All bundle budgets passed");
        } else {
          console.error("✗ Bundle budget violations:");
          for (const v of report.budgetCheck.violations) {
            console.error(`  - ${v}`);
          }
          process.exitCode = 1;
        }
      } catch (error) {
        console.error("Failed to compare JavaScript bundle sizes:", error);
        process.exitCode = 1;
      }
    }
  }
}
