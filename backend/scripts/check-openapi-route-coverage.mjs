import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BACKEND_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');

const DEFAULT_SPEC_PATH = path.join(BACKEND_ROOT, 'src', 'docs', 'openapi.yaml');
const DEFAULT_ALLOWLIST_PATH = path.join(__dirname, 'openapi-route-allowlist.json');

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace'];

/**
 * Normalize a route path so that code routes and OpenAPI paths can be compared.
 * - Ensures a leading slash
 * - Collapses duplicate slashes
 * - Strips trailing slashes (except for root "/")
 * - Converts Express-style params (:id, :id?, :id*) to OpenAPI-style ({id})
 * - Converts wildcard segments ("*") to "{wildcard}"
 */
export function normalizePath(rawPath) {
  if (typeof rawPath !== 'string') {
    throw new TypeError(`Route path must be a string, received ${typeof rawPath}`);
  }
  let p = rawPath.trim();
  if (!p.startsWith('/')) {
    p = `/${p}`;
  }
  p = p.replace(/\/{2,}/g, '/');
  p = p.replace(/\/+$/, '');
  if (p === '') {
    p = '/';
  }
  const segments = p.split('/').map((segment) => {
    if (segment === '*') {
      return '{wildcard}';
    }
    if (segment.startsWith(':')) {
      const name = segment.slice(1).replace(/[?*+]+$/, '');
      return `{${name}}`;
    }
    return segment;
  });
  return segments.join('/') || '/';
}

export function normalizeMethod(method) {
  return String(method || '').trim().toLowerCase();
}

export function routeKey(method, routePath) {
  return `${normalizeMethod(method)} ${normalizePath(routePath)}`;
}

/**
 * Parse the `paths:` section of an OpenAPI YAML document without pulling in a
 * YAML dependency. Only path keys and their immediate HTTP method keys are
 * needed for coverage checking, so a line-oriented parser is sufficient.
 */
export function parseOpenApiPaths(yamlContent) {
  const lines = String(yamlContent).split(/\r?\n/);
  const routes = new Set();

  let inPaths = false;
  let pathsIndent = -1;
  let currentPath = null;
  let currentPathIndent = -1;

  for (const rawLine of lines) {
    if (rawLine.trim() === '' || rawLine.trim().startsWith('#')) {
      continue;
    }
    const indent = rawLine.length - rawLine.trimStart().length;
    const trimmed = rawLine.trim();

    if (!inPaths) {
      if (/^paths\s*:\s*$/.test(trimmed)) {
        inPaths = true;
        pathsIndent = indent;
      }
      continue;
    }

    // Any top-level key at or above the paths indent ends the paths section.
    if (indent <= pathsIndent && !trimmed.startsWith('-')) {
      if (indent === pathsIndent) {
        inPaths = false;
        currentPath = null;
        continue;
      }
    }

    // Path entry: "/some/path:" (quoted or unquoted)
    const pathMatch = trimmed.match(/^(['"]?)(\/[^'"]*)\1\s*:\s*$/);
    if (pathMatch && indent > pathsIndent) {
      currentPath = normalizePath(pathMatch[2]);
      currentPathIndent = indent;
      continue;
    }

    if (currentPath && indent > currentPathIndent) {
      const methodMatch = trimmed.match(/^([A-Za-z]+)\s*:/);
      if (methodMatch) {
        const method = normalizeMethod(methodMatch[1]);
        if (HTTP_METHODS.includes(method)) {
          routes.add(`${method} ${currentPath}`);
        }
      }
    }
  }

  return routes;
}

/**
 * Load the allow-list of intentionally undocumented routes.
 * Supported formats:
 *   - JSON array of "METHOD /path" strings
 *   - JSON object with a "routes" array of "METHOD /path" strings
 *   - Plain text file with one "METHOD /path" per line ("#" comments allowed)
 */
export function loadAllowlist(allowlistPath) {
  if (!allowlistPath || !fs.existsSync(allowlistPath)) {
    return new Set();
  }
  const content = fs.readFileSync(allowlistPath, 'utf8');
  const entries = [];

  const trimmed = content.trim();
  if (trimmed === '') {
    return new Set();
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : parsed.routes;
    if (!Array.isArray(list)) {
      throw new Error(
        `Allow-list ${allowlistPath} must be a JSON array or an object with a "routes" array`,
      );
    }
    entries.push(...list);
  } else {
    for (const line of content.split(/\r?\n/)) {
      const cleaned = line.replace(/#.*$/, '').trim();
      if (cleaned) {
        entries.push(cleaned);
      }
    }
  }

  const allow = new Set();
  for (const entry of entries) {
    if (typeof entry !== 'string') {
      throw new Error(`Allow-list entry must be a string, received ${typeof entry}`);
    }
    const [method, ...rest] = entry.trim().split(/\s+/);
    const routePath = rest.join(' ');
    if (!method || !routePath) {
      throw new Error(`Invalid allow-list entry "${entry}" (expected "METHOD /path")`);
    }
    allow.add(routeKey(method, routePath));
  }
  return allow;
}

/**
 * Extract registered routes from an Express router/app instance by walking its
 * internal route stack. Handles nested routers mounted with `use()`.
 */
export function extractRoutesFromExpressApp(app, prefix = '') {
  const routes = new Set();
  const stack = app?._router?.stack || app?.router?.stack || [];

  const joinPaths = (base, sub) => {
    const combined = `${base || ''}/${sub || ''}`;
    return normalizePath(combined);
  };

  for (const layer of stack) {
    if (!layer) continue;

    if (layer.route) {
      const routePath = layer.route.path;
      const methods = layer.route.methods || {};
      const paths = Array.isArray(routePath) ? routePath : [routePath];
      for (const p of paths) {
        for (const [method, enabled] of Object.entries(methods)) {
          if (enabled) {
            routes.add(routeKey(method, joinPaths(prefix, p)));
          }
        }
      }
      continue;
    }

    if (layer.name === 'router' && layer.handle) {
      const subStack = layer.handle.stack || [];
      const layerPath = layer.regexp
        ? regexpToPathPrefix(layer.regexp)
        : '';
      const nested = extractRoutesFromExpressApp(
        { _router: { stack: subStack } },
        joinPaths(prefix, layerPath),
      );
      for (const r of nested) {
        routes.add(r);
      }
    }
  }

  return routes;
}

/**
 * Best-effort conversion of an Express mount regexp back into a path prefix.
 * Express stores mount paths as regexps like /^\/api\/v1\/?(?=\/|$)/i.
 */
function regexpToPathPrefix(regexp) {
  const source = regexp?.source || '';
  const match = source.match(/^\^\\\/(.*?)\\\/\?\(\?=/);
  if (match) {
    return `/${match[1].replace(/\\\//g, '/')}`;
  }
  const simple = source.match(/^\^\\\/([^\\]*)/);
  if (simple) {
    return `/${simple[1]}`;
  }
  return '';
}

/**
 * Load the route table from backend/src/app.ts. The app module is expected to
 * export the Express app (default or named `app`). If the module cannot be
 * imported (e.g. missing build output), fall back to scanning route files.
 */
export async function loadRegisteredRoutes(appModulePath) {
  const resolved = path.resolve(appModulePath);
  const moduleUrl = pathToFileURL(resolved).href;
  const imported = await import(moduleUrl);
  const app = imported.default || imported.app || imported.createApp?.();
  if (!app) {
    throw new Error(
      `Could not find an Express app export in ${resolved}. Expected default export, "app", or "createApp()".`,
    );
  }
  return extractRoutesFromExpressApp(app);
}

export function diffRoutes(registered, documented, allowlist = new Set()) {
  const undocumented = [];
  for (const route of registered) {
    if (documented.has(route)) continue;
    if (allowlist.has(route)) continue;
    undocumented.push(route);
  }
  undocumented.sort();
  return undocumented;
}

export function formatUndocumentedReport(undocumented, specPath) {
  const lines = [
    `OpenAPI route coverage check failed: ${undocumented.length} registered route(s) are missing from ${specPath}.`,
    '',
    'Undocumented routes:',
    ...undocumented.map((route) => `  - ${route}`),
    '',
    'Add the missing path entries to backend/src/docs/openapi.yaml, or add intentionally',
    'undocumented internal endpoints (health probes, docs JSON route) to',
    'backend/scripts/openapi-route-allowlist.json.',
  ];
  return lines.join('\n');
}

export async function runCoverageCheck({
  appModulePath = path.join(BACKEND_ROOT, 'src', 'app.ts'),
  specPath = DEFAULT_SPEC_PATH,
  allowlistPath = DEFAULT_ALLOWLIST_PATH,
} = {}) {
  const specContent = fs.readFileSync(specPath, 'utf8');
  const documented = parseOpenApiPaths(specContent);
  const allowlist = loadAllowlist(allowlistPath);
  const registered = await loadRegisteredRoutes(appModulePath);
  const undocumented = diffRoutes(registered, documented, allowlist);
  return { registered, documented, allowlist, undocumented };
}

async function main() {
  const args = process.argv.slice(2);
  const getArg = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
  };

  const appModulePath = getArg('--app', path.join(BACKEND_ROOT, 'src', 'app.ts'));
  const specPath = getArg('--spec', DEFAULT_SPEC_PATH);
  const allowlistPath = getArg('--allowlist', DEFAULT_ALLOWLIST_PATH);

  try {
    const { undocumented } = await runCoverageCheck({
      appModulePath,
      specPath,
      allowlistPath,
    });

    if (undocumented.length > 0) {
      console.error(formatUndocumentedReport(undocumented, specPath));
      process.exit(1);
    }

    console.log(
      `OpenAPI route coverage check passed: all registered routes are documented or allow-listed.`,
    );
  } catch (error) {
    console.error(`OpenAPI route coverage check error: ${error.message}`);
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  main();
}