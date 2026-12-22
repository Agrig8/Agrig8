/**
 * Keeps the KYC-lite field list in docs/pilot-onboarding.md in step with the
 * User model: every field is either in the schema or listed as a follow-up.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const doc = readFileSync(resolve(ROOT, "docs/pilot-onboarding.md"), "utf8");
const schema = readFileSync(resolve(ROOT, "backend/prisma/schema.prisma"), "utf8");

function section(heading) {
  const start = doc.indexOf(`### ${heading}\n`);
  if (start === -1) throw new Error(`Missing section: ${heading}`);
  const body = doc.slice(start + heading.length + 5);
  const end = body.search(/^#{2,3} /m);
  return end === -1 ? body : body.slice(0, end);
}

const userModel = schema.match(/^model User \{([\s\S]*?)^\}/m)[1];
const userFields = new Set([...userModel.matchAll(/^ {2}(\w+)\s/gm)].map((m) => m[1]));

const collected = [
  ...section("What is collected").matchAll(/^\| `(\w+)` \|[^|]*\| ([^|]+?) \|/gm),
].map(([, field, storedIn]) => ({ field, storedIn }));
const followUps = section("Follow-up backend tasks");

describe("KYC-lite fields", () => {
  it("are listed in the document", () => {
    expect(collected.length).toBeGreaterThan(0);
  });

  it.each(collected)("$field matches the schema", ({ field, storedIn }) => {
    if (storedIn === "Not built") {
      expect(followUps).toContain(`- [ ] \`${field}\``);
      expect(userFields.has(field)).toBe(false);
    } else {
      expect(storedIn).toBe(`\`User.${field}\``);
      expect(userFields.has(field)).toBe(true);
    }
  });
});
