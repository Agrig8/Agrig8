# OpenAPI ↔ Frontend Types Drift Check

## Purpose

The drift check script (`scripts/check-openapi-types-drift.mjs`) detects when
the hand-maintained frontend API types in `frontend/src/lib/api/types.ts` have
diverged from the OpenAPI contract in `backend/src/docs/openapi.json`.

Drift is defined as:

- A required field declared in an OpenAPI component schema is absent from the
  corresponding TypeScript interface.
- An enum field's set of allowed values differs between the OpenAPI spec and the
  TypeScript union literal.

## Running locally

```bash
# From the repository root
node scripts/check-openapi-types-drift.mjs

# With verbose output (shows each schema checked)
node scripts/check-openapi-types-drift.mjs --verbose

# Via npm script
pnpm check:openapi-types-drift
```

Exit code 0 means no drift. Exit code 1 means drift was detected and the
output describes the specific mismatches.

## CI integration

The check runs automatically in the **Frontend Required Gate** CI job whenever
either `frontend/**` or `backend/**` files change. It is placed after the build
and test steps so it only runs when those gates have already passed.

## OpenAPI route coverage gate

The drift check above only compares generated types against the spec. A second
gate, `backend/scripts/check-openapi-route-coverage.mjs`, asserts that every
route registered in `backend/src/app.ts` (including the routers mounted under
`backend/src/routes/`, such as `publicApi.router.ts`) has a matching
`method + path` entry in `backend/src/docs/openapi.yaml`.

### Running locally

```bash
# From the repository root
node backend/scripts/check-openapi-route-coverage.mjs

# Via npm script
pnpm check:openapi-route-coverage
```

Exit code 0 means every registered route is documented (or allow-listed).
Exit code 1 means at least one registered route has no OpenAPI path entry; the
output lists each undocumented `METHOD /path` pair so it can be fixed directly.

### Allow-list format

Intentionally undocumented internal endpoints (health probes, the docs JSON
route, etc.) are declared in `backend/scripts/openapi-route-coverage.allowlist.json`:

```json
{
  "allow": [
    { "method": "GET", "path": "/health", "reason": "liveness probe" },
    { "method": "GET", "path": "/health/ready", "reason": "readiness probe" },
    { "method": "GET", "path": "/docs/json", "reason": "serves the OpenAPI document" }
  ]
}
```

- `method` is matched case-insensitively (`GET`, `POST`, ...).
- `path` must match the registered route path exactly, including parameter
  placeholders (e.g. `/api/v1/trades/:id`).
- `reason` is required and is printed alongside the entry so reviewers can see
  why a route is exempt.

Keep the allow-list as small as possible. Any new entry should be justified in
the pull request description.

### Regenerating the spec artifacts

When a route is documented (or an existing path entry changes), regenerate the
derived artifacts so the YAML, JSON, and TypeScript types stay in sync:

```bash
# Regenerate backend/src/docs/openapi.json from openapi.yaml
pnpm --filter backend run openapi:build

# Regenerate TypeScript types under backend/src/types/generated/
pnpm --filter backend run openapi:types
```

Commit `backend/src/docs/openapi.yaml`, `backend/src/docs/openapi.json`, and the
files under `backend/src/types/generated/` together. The backend docs gate in
`.github/workflows/ci.yml` runs the route coverage check, the type drift check,
and the generated-artifact sync assertions in the same job, so a stale JSON or
type file fails CI alongside an undocumented route.

### Fixing a coverage failure

1. Add the missing path (and its operations) to `backend/src/docs/openapi.yaml`.
2. Regenerate `openapi.json` and the generated types as shown above.
3. If the route is intentionally internal, add it to the allow-list instead,
   with a `reason`.
=======

## Schema map

The script compares a curated set of schemas. Add new entries to `SCHEMA_MAP`
in `scripts/check-openapi-types-drift.mjs` when you introduce a new API
response type that has a hand-maintained frontend counterpart:

```js
const SCHEMA_MAP = {
  // OpenAPI schema name  →  TypeScript interface name
  AuthChallengeResponse: "ChallengeResponse",
  TradeSummary: "TradeResponse",
  // ...
};
```

Schemas marked `additionalProperties: true` with no concrete required fields or
properties are skipped automatically; they carry no structural contract to enforce.

## Fixing drift

When the check fails:

1. If the **backend changed** (new field added to a route): add or update the
   corresponding field in `frontend/src/lib/api/types.ts`.
2. If the **frontend added a type** that is not yet in the spec: update
   `backend/src/docs/openapi.json` to reflect the actual shape, or remove the
   stale field from the TypeScript interface.
3. For **enum drift**: ensure both sides agree on the full set of values. Use
   the OpenAPI spec as the source of truth — the backend enforces these values
   at runtime.
