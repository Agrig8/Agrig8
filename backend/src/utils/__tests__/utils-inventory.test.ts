import * as fs from 'fs';
import * as path from 'path';

const UTILS_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.resolve(__dirname, '..', '..');
const AUDIT_SCRIPT = path.resolve(__dirname, '..', '..', '..', 'scripts', 'audit-utils-stubs.ts');

interface InventoryRow {
  file: string;
  importedBy: number;
  bytes: number;
  lines: number;
  disposition: string;
}

function walk(dir: string, base: string = dir): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(full, base));
    } else if (entry.isFile()) {
      files.push(path.relative(base, full));
    }
  }
  return files;
}

function isTestFile(relPath: string): boolean {
  return (
    relPath.includes(`${path.sep}__tests__${path.sep}`) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(relPath)
  );
}

function collectSourceFiles(dir: string): string[] {
  const all = walk(dir);
  return all
    .filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f))
    .filter((f) => !isTestFile(f))
    .map((f) => path.join(dir, f));
}

function countImportsOf(utilsRelPath: string, sourceFiles: string[]): number {
  const normalized = utilsRelPath.split(path.sep).join('/');
  const withoutExt = normalized.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/, '');
  const baseName = path.basename(withoutExt);
  const utilsDirName = path.basename(UTILS_DIR);

  let count = 0;
  for (const file of sourceFiles) {
    // Skip the utils file itself.
    if (path.resolve(file) === path.resolve(UTILS_DIR, utilsRelPath)) continue;
    const content = fs.readFileSync(file, 'utf8');
    const patterns = [
      `utils/${withoutExt}`,
      `utils/${baseName}`,
      `./${baseName}`,
      `../${baseName}`,
      `/${baseName}'`,
      `/${baseName}"`,
    ];
    // Only count if the file actually references the utils module path or name
    // in an import/require statement.
    const importLines = content
      .split('\n')
      .filter((line) => /\b(import|require|from)\b/.test(line));
    const referenced = importLines.some((line) =>
      patterns.some((p) => line.includes(p)) ||
      line.includes(`${utilsDirName}/${baseName}`)
    );
    if (referenced) count += 1;
  }
  return count;
}

describe('backend/src/utils inventory', () => {
  const utilsFiles = walk(UTILS_DIR).filter((f) => !isTestFile(f));
  const sourceFiles = collectSourceFiles(SRC_DIR);

  it('contains at least one file', () => {
    expect(utilsFiles.length).toBeGreaterThan(0);
  });

  it('every remaining file under utils/ is imported by at least one non-test source file', () => {
    const dead: string[] = [];
    for (const rel of utilsFiles) {
      const imports = countImportsOf(rel, sourceFiles);
      if (imports === 0) {
        dead.push(rel);
      }
    }
    expect(dead).toEqual([]);
  });

  it('audit script emits a row for every file present, including subdirectories', () => {
    expect(fs.existsSync(AUDIT_SCRIPT)).toBe(true);

    // The audit script must be able to enumerate every file under utils/,
    // including nested directories. We verify the script's discovery logic
    // by requiring it to expose a runnable inventory function or by running
    // it and parsing its JSON output.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const auditModule = require(AUDIT_SCRIPT);
    const runAudit: (() => InventoryRow[]) | undefined =
      auditModule.runAudit || auditModule.default || auditModule.auditUtilsStubs;

    expect(typeof runAudit).toBe('function');

    const rows: InventoryRow[] = runAudit!();
    expect(Array.isArray(rows)).toBe(true);

    const rowFiles = new Set(rows.map((r) => r.file.split(path.sep).join('/')));
    for (const rel of utilsFiles) {
      const normalized = rel.split(path.sep).join('/');
      expect(rowFiles.has(normalized)).toBe(true);
    }
  });
});