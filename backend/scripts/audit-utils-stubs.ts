import { promises as fs } from 'fs';
import * as path from 'path';

export type Disposition = 'delete' | 'keep' | `tracked by issue #${number}`;

export interface UtilsInventoryRow {
  file: string;
  relativePath: string;
  importedByCount: number;
  bytes: number;
  lines: number;
  disposition: Disposition;
}

export interface UtilsInventory {
  generatedAt: string;
  utilsDir: string;
  srcDir: string;
  totalFiles: number;
  totalBytes: number;
  totalLines: number;
  rows: UtilsInventoryRow[];
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git']);

/**
 * Recursively collect every file under `dir`, including subdirectories.
 * Results are returned as absolute paths sorted for deterministic output.
 */
export async function collectFiles(dir: string): Promise<string[]> {
  const results: string[] = [];

  async function walk(current: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      throw err;
    }

    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  }

  await walk(dir);
  results.sort();
  return results;
}

function isTestFile(filePath: string): boolean {
  const normalized = filePath.split(path.sep).join('/');
  return (
    normalized.includes('/__tests__/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(normalized)
  );
}

function isSourceFile(filePath: string): boolean {
  return SOURCE_EXTENSIONS.has(path.extname(filePath));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Build a matcher that detects an import/reference to the given file name.
 * Matches the bare file name (with or without extension) as a path segment,
 * e.g. `./orphanedEvidence`, `../utils/orphanedEvidence`, `orphanedEvidence.ts`.
 */
function buildReferenceMatcher(fileName: string): RegExp {
  const base = fileName.replace(/\.[^.]+$/, '');
  const escapedBase = escapeRegExp(base);
  const escapedName = escapeRegExp(fileName);
  // Match either the full filename or the extension-less base name, bounded by
  // path/quote characters so `foo` does not match `foobar`.
  return new RegExp(
    `(?:^|[\\s'"/\\\\])(?:${escapedName}|${escapedBase})(?:['"/\\\\]|$)`,
  );
}

async function readSourceFiles(srcDir: string): Promise<Array<{ path: string; content: string }>> {
  const files = await collectFiles(srcDir);
  const sources: Array<{ path: string; content: string }> = [];

  for (const file of files) {
    if (!isSourceFile(file) || isTestFile(file)) {
      continue;
    }
    const content = await fs.readFile(file, 'utf8');
    sources.push({ path: file, content });
  }

  return sources;
}

function countLines(content: string): number {
  if (content.length === 0) {
    return 0;
  }
  const lines = content.split(/\r\n|\r|\n/);
  // A trailing newline produces an empty final element; don't count it.
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.length;
}

/**
 * Determine disposition for a file based on import count and optional
 * tracked-issue annotations. Files with zero imports are marked `delete`
 * unless an issue number is supplied via `trackedIssues`.
 */
export function determineDisposition(
  importedByCount: number,
  trackedIssue?: number,
): Disposition {
  if (trackedIssue !== undefined) {
    return `tracked by issue #${trackedIssue}`;
  }
  return importedByCount > 0 ? 'keep' : 'delete';
}

export interface AuditOptions {
  /** Root of the backend package (defaults to cwd). */
  backendRoot?: string;
  /** Optional map of relative utils path -> issue number for pending stubs. */
  trackedIssues?: Record<string, number>;
}

export async function auditUtilsStubs(options: AuditOptions = {}): Promise<UtilsInventory> {
  const backendRoot = options.backendRoot ?? process.cwd();
  const srcDir = path.join(backendRoot, 'src');
  const utilsDir = path.join(srcDir, 'utils');
  const trackedIssues = options.trackedIssues ?? {};

  const utilsFiles = await collectFiles(utilsDir);
  const sources = await readSourceFiles(srcDir);

  const rows: UtilsInventoryRow[] = [];

  for (const file of utilsFiles) {
    const relativePath = path.relative(backendRoot, file).split(path.sep).join('/');
    const fileName = path.basename(file);
    const matcher = buildReferenceMatcher(fileName);

    let importedByCount = 0;
    for (const source of sources) {
      if (path.resolve(source.path) === path.resolve(file)) {
        continue;
      }
      if (matcher.test(source.content)) {
        importedByCount += 1;
      }
    }

    const content = await fs.readFile(file, 'utf8');
    const bytes = Buffer.byteLength(content, 'utf8');
    const lines = countLines(content);

    const trackedIssue = trackedIssues[relativePath];
    const disposition = determineDisposition(importedByCount, trackedIssue);

    rows.push({
      file: fileName,
      relativePath,
      importedByCount,
      bytes,
      lines,
      disposition,
    });
  }

  const totalBytes = rows.reduce((sum, row) => sum + row.bytes, 0);
  const totalLines = rows.reduce((sum, row) => sum + row.lines, 0);

  return {
    generatedAt: new Date().toISOString(),
    utilsDir: path.relative(backendRoot, utilsDir).split(path.sep).join('/'),
    srcDir: path.relative(backendRoot, srcDir).split(path.sep).join('/'),
    totalFiles: rows.length,
    totalBytes,
    totalLines,
    rows,
  };
}

export function renderMarkdown(inventory: UtilsInventory): string {
  const header = [
    '| File | Imported By | Bytes | Lines | Disposition |',
    '| --- | ---: | ---: | ---: | --- |',
  ];

  const body = inventory.rows.map((row) => {
    return `| \`${row.relativePath}\` | ${row.importedByCount} | ${row.bytes} | ${row.lines} | ${row.disposition} |`;
  });

  const footer = [
    '',
    `**Total files:** ${inventory.totalFiles}  `,
    `**Total bytes:** ${inventory.totalBytes}  `,
    `**Total lines:** ${inventory.totalLines}`,
  ];

  return [...header, ...body, ...footer].join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const backendRoot = args.find((arg) => !arg.startsWith('--')) ?? process.cwd();
  const jsonOutIndex = args.indexOf('--json');
  const mdOutIndex = args.indexOf('--markdown');

  const inventory = await auditUtilsStubs({ backendRoot });

  if (jsonOutIndex !== -1 && args[jsonOutIndex + 1]) {
    await fs.writeFile(args[jsonOutIndex + 1], JSON.stringify(inventory, null, 2), 'utf8');
  } else {
    process.stdout.write(`${JSON.stringify(inventory, null, 2)}\n`);
  }

  if (mdOutIndex !== -1 && args[mdOutIndex + 1]) {
    await fs.writeFile(args[mdOutIndex + 1], renderMarkdown(inventory), 'utf8');
  }
}

if (require.main === module) {
  main().catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
}