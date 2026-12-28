/**
 * Enforces that every public method in trade.repository.ts carries a JSDoc
 * block with at minimum one @param tag (matching its declared parameters) and
 * a @returns tag.
 *
 * The test parses the source file as plain text, so it has no compile-time
 * dependency on the TypeScript compiler and runs in every Jest environment.
 */

import * as fs from "fs";
import * as path from "path";

const REPO_PATH = path.resolve(
  __dirname,
  "../../src/repositories/trade.repository.ts",
);

interface MethodAudit {
  name: string;
  hasJsDoc: boolean;
  hasReturns: boolean;
  paramNames: string[];
  documentedParams: string[];
  missingParams: string[];
}

function extractMethods(source: string): MethodAudit[] {
  /**
   * Match top-level method definitions inside the tradeRepository object
   * literal. We look for lines of the form:
   *   <name>(<params>): <returnType> {
   * and walk backwards to find the nearest JSDoc block.
   */
  const METHOD_RE = /^\s{2}(\w+)\(([^)]*)\)/gm;
  const results: MethodAudit[] = [];

  let match: RegExpExecArray | null;
  while ((match = METHOD_RE.exec(source)) !== null) {
    const name = match[1];
    if (name === "constructor") continue; // not a public API method

    const rawParams = match[2].trim();
    const paramNames = rawParams
      ? rawParams
          .split(",")
          .map((p) => p.trim().split(":")[0].trim().replace(/\?$/, ""))
          .filter(Boolean)
      : [];

    // Find the JSDoc block that immediately precedes this method definition.
    // Walk backwards from the match position.
    const preceding = source.slice(0, match.index);
    const jsDocMatch = preceding.match(/\/\*\*([\s\S]*?)\*\/\s*$/);

    const hasJsDoc = jsDocMatch !== null;
    const jsDocBody = jsDocMatch ? jsDocMatch[1] : "";
    const hasReturns = /@returns/.test(jsDocBody);

    const documentedParams = (jsDocBody.match(/@param\s+\{?[^}]*\}?\s*(\w+)/g) ?? []).map(
      (tag) => tag.replace(/@param\s+\{?[^}]*\}?\s*/, "").trim(),
    );

    const missingParams = paramNames.filter((p) => !documentedParams.includes(p));

    results.push({ name, hasJsDoc, hasReturns, paramNames, documentedParams, missingParams });
  }

  return results;
}

describe("trade.repository.ts JSDoc coverage", () => {
  let source: string;
  let methods: MethodAudit[];

  beforeAll(() => {
    source = fs.readFileSync(REPO_PATH, "utf8");
    methods = extractMethods(source);
  });

  it("finds at least one public method in the repository", () => {
    expect(methods.length).toBeGreaterThan(0);
  });

  it("every public method has a JSDoc block", () => {
    const undocumented = methods.filter((m) => !m.hasJsDoc).map((m) => m.name);
    expect(undocumented).toEqual([]);
  });

  it("every public method JSDoc has a @returns tag", () => {
    const missing = methods.filter((m) => !m.hasReturns).map((m) => m.name);
    expect(missing).toEqual([]);
  });

  it("every parameter of every public method is documented with @param", () => {
    const violations = methods
      .filter((m) => m.missingParams.length > 0)
      .map((m) => `${m.name}: missing @param for [${m.missingParams.join(", ")}]`);
    expect(violations).toEqual([]);
  });
});
