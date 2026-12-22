/**
 * Tests for scripts/check-npm-lockfiles.sh and its use in scripts/pr-preflight.sh.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let repo;

function add(path) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), "{}\n");
}

function run(script) {
  return spawnSync("bash", [`scripts/${script}`], { cwd: repo, encoding: "utf8" });
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "npm-lockfiles-"));
  spawnSync("git", ["init", "-q"], { cwd: repo });
  for (const script of ["check-npm-lockfiles.sh", "pr-preflight.sh"]) {
    cpSync(join(SCRIPTS, script), join(repo, "scripts", script));
  }
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("check-npm-lockfiles.sh", () => {
  it("passes when only pnpm lockfiles exist", () => {
    add("pnpm-lock.yaml");
    add("backend/pnpm-lock.yaml");
    expect(run("check-npm-lockfiles.sh").status).toBe(0);
  });

  it("ignores lockfiles inside node_modules", () => {
    add("node_modules/pkg/package-lock.json");
    add("backend/node_modules/pkg/package-lock.json");
    expect(run("check-npm-lockfiles.sh").status).toBe(0);
  });

  it.each(["package-lock.json", "routes-d/package-lock.json"])("fails on %s", (path) => {
    add(path);
    const result = run("check-npm-lockfiles.sh");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(path);
  });
});

describe("pr-preflight.sh", () => {
  it("fails when a root package-lock.json is reintroduced", () => {
    add("package-lock.json");
    const result = run("pr-preflight.sh");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("npm lockfiles are not allowed");
  });
});
