import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(FRONTEND_ROOT, '..');
const SCHEMA_PATH = path.join(REPO_ROOT, 'docs', 'event-schema.md');
const CATALOG_PATH = path.join(FRONTEND_ROOT, 'src', 'lib', 'analytics-events.ts');

/**
 * Parse docs/event-schema.md and extract the canonical event catalog.
 *
 * Expected markdown shape (one section per event):
 *
 *   ### `event_name`
 *
 *   | Field | Type | Required |
 *   | ----- | ---- | -------- |
 *   | `field_a` | string | yes |
 *   | `field_b` | number | no |
 *
 * Returns a Map<eventName, Set<fieldName>>.
 */
function parseSchema(markdown) {
  const events = new Map();
  const lines = markdown.split(/\r?\n/);

  let currentEvent = null;
  let inTable = false;

  const headingRe = /^#{2,4}\s+`?([a-z0-9_]+)`?\s*$/i;
  const tableHeaderRe = /^\|\s*Field\s*\|/i;
  const tableRowRe = /^\|\s*`?([a-z0-9_]+)`?\s*\|/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();

    const headingMatch = headingRe.exec(line);
    if (headingMatch) {
      currentEvent = headingMatch[1];
      if (!events.has(currentEvent)) {
        events.set(currentEvent, new Set());
      }
      inTable = false;
      continue;
    }

    if (!currentEvent) continue;

    if (tableHeaderRe.test(line)) {
      inTable = true;
      continue;
    }

    // Skip the markdown separator row (| --- | --- |).
    if (inTable && /^\|[\s:|-]+\|?$/.test(line)) {
      continue;
    }

    if (inTable) {
      if (!line.startsWith('|')) {
        inTable = false;
        continue;
      }
      const rowMatch = tableRowRe.exec(line);
      if (rowMatch) {
        events.get(currentEvent).add(rowMatch[1]);
      }
    }
  }

  return events;
}

/**
 * Load the frontend catalog from analytics-events.ts.
 *
 * The catalog module is expected to export `EVENT_CATALOG` (an object keyed by
 * event name, each value describing its fields). We support a couple of common
 * shapes so the drift check stays resilient:
 *   - { [eventName]: { fields: { [fieldName]: ... } } }
 *   - { [eventName]: { [fieldName]: ... } }
 *   - { [eventName]: string[] }  (array of field names)
 */
async function loadCatalog() {
  let mod;
  try {
    mod = await import(pathToFileURL(CATALOG_PATH).href);
  } catch (err) {
    throw new Error(
      `Failed to import frontend catalog at ${CATALOG_PATH}. ` +
        `Ensure it can be loaded directly by Node (e.g. run via tsx). ` +
        `Original error: ${err.message}`,
    );
  }

  const catalog = mod.EVENT_CATALOG ?? mod.default ?? mod.catalog;
  if (!catalog || typeof catalog !== 'object') {
    throw new Error(
      `Frontend catalog at ${CATALOG_PATH} does not export EVENT_CATALOG.`,
    );
  }

  const events = new Map();
  for (const [eventName, definition] of Object.entries(catalog)) {
    let fields;
    if (Array.isArray(definition)) {
      fields = definition;
    } else if (definition && typeof definition === 'object') {
      if (definition.fields && typeof definition.fields === 'object') {
        fields = Array.isArray(definition.fields)
          ? definition.fields
          : Object.keys(definition.fields);
      } else {
        fields = Object.keys(definition);
      }
    } else {
      fields = [];
    }
    events.set(eventName, new Set(fields));
  }

  return events;
}

function diffSets(expected, actual) {
  const missing = [...expected].filter((x) => !actual.has(x)).sort();
  const extra = [...actual].filter((x) => !expected.has(x)).sort();
  return { missing, extra };
}

async function main() {
  let markdown;
  try {
    markdown = await readFile(SCHEMA_PATH, 'utf8');
  } catch (err) {
    console.error(`✖ Could not read schema file: ${SCHEMA_PATH}`);
    console.error(`  ${err.message}`);
    process.exit(1);
  }

  const schemaEvents = parseSchema(markdown);
  if (schemaEvents.size === 0) {
    console.error(`✖ No events found in ${SCHEMA_PATH}.`);
    console.error('  Check that event headings and field tables match the expected format.');
    process.exit(1);
  }

  let catalogEvents;
  try {
    catalogEvents = await loadCatalog();
  } catch (err) {
    console.error(`✖ ${err.message}`);
    process.exit(1);
  }

  const problems = [];

  // Events present in schema but missing from the frontend catalog.
  for (const eventName of [...schemaEvents.keys()].sort()) {
    if (!catalogEvents.has(eventName)) {
      problems.push(`  - missing event in frontend catalog: "${eventName}"`);
    }
  }

  // Events present in the frontend catalog but missing from the schema.
  for (const eventName of [...catalogEvents.keys()].sort()) {
    if (!schemaEvents.has(eventName)) {
      problems.push(`  - extra event in frontend catalog (not in schema): "${eventName}"`);
    }
  }

  // Field-level comparison for events present in both.
  for (const eventName of [...schemaEvents.keys()].sort()) {
    if (!catalogEvents.has(eventName)) continue;

    const schemaFields = schemaEvents.get(eventName);
    const catalogFields = catalogEvents.get(eventName);
    const { missing, extra } = diffSets(schemaFields, catalogFields);

    for (const field of missing) {
      problems.push(`  - event "${eventName}": missing field in frontend catalog: "${field}"`);
    }
    for (const field of extra) {
      problems.push(`  - event "${eventName}": extra field in frontend catalog (not in schema): "${field}"`);
    }
  }

  if (problems.length > 0) {
    console.error('✖ Event schema drift detected between docs/event-schema.md and frontend catalog.');
    console.error(`  Schema:  ${path.relative(REPO_ROOT, SCHEMA_PATH)}`);
    console.error(`  Catalog: ${path.relative(REPO_ROOT, CATALOG_PATH)}`);
    console.error('');
    for (const problem of problems) {
      console.error(problem);
    }
    console.error('');
    console.error(`Found ${problems.length} drift issue(s). Update the frontend catalog to match the schema.`);
    process.exit(1);
  }

  console.log(
    `✔ Event schema drift check passed: ${schemaEvents.size} event(s) match between ` +
      `docs/event-schema.md and the frontend catalog.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(`✖ Unexpected error during event schema drift check: ${err.message}`);
  process.exit(1);
});