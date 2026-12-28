# Cursor Pagination

## Overview

High-volume list endpoints (audit log, webhook delivery logs, and future
migrations) are moving from offset pagination (`page`/`limit`) to
**cursor-based pagination**. Offset pagination gets slow on deep pages and
can silently duplicate or drop rows when the underlying table is written to
between page fetches — a real problem for tables like `AdminActionAudit` and
`WebhookDeliveryAttempt` that are appended to continuously.

Cursor pagination anchors each page to the last row actually returned
(via Prisma's `cursor`/`skip: 1`) instead of a numeric offset, so results
stay stable under concurrent inserts.

Shared implementation: [`src/lib/cursorPagination.ts`](../src/lib/cursorPagination.ts).

## Using the new API

```
GET /api/admin/audit?limit=20
GET /api/admin/audit?limit=20&cursor=<opaque-token-from-previous-response>
```

Response shape:

```json
{
  "items": [ ... ],
  "pageInfo": {
    "nextCursor": "eyJpZCI6NDJ9",
    "hasNextPage": true,
    "limit": 20
  }
}
```

`cursor` is an opaque, base64url-encoded token — do not parse or construct it
client-side. Treat it as a bookmark and pass it back verbatim to fetch the
next page. There is no `prevCursor`/backward pagination in this first pass;
endpoints that need it (e.g. an interactive table with a "previous" button)
should re-request from the start with a stored trail of cursors, or wait for
a future backward-cursor addition.

## Backward compatibility

Existing clients that still send `page`/`limit` continue to work exactly as
before — the endpoint falls back to offset pagination and responds with the
legacy `pagination: { page, limit, total, totalPages }` envelope. These
requests also get a `Warning: 299 - "page/limit offset pagination is
deprecated; use cursor/pageInfo.nextCursor instead"` response header.

This compatibility path is meant to be temporary. Once dependent clients
(frontend, mobile, third-party API consumers) have migrated to `cursor`, the
`page` handling and `pagination` field should be removed from these
endpoints.

## Shared validation middleware

List routes validate and normalize pagination query parameters through
[`src/middleware/cursorPagination.middleware.ts`](../src/middleware/cursorPagination.middleware.ts)
instead of parsing `cursor`/`limit` inline. The middleware:

- Accepts `cursor` (opaque token produced by `encodeCursor`), `limit`
  (positive integer), and optional sort parameters (`sortBy`, `sortOrder`).
- Applies a default `limit` of `20` when `limit` is absent, and clamps (or
  rejects, per route contract) values above the maximum of `100`.
- Rejects malformed or tampered cursors by decoding them with
  `decodeCursor` from `src/lib/cursorPagination.ts`; invalid tokens are never
  echoed back and never leak internal details.
- Attaches the normalized pagination object to the request
  (`req.cursorPagination`), so handlers only call `paginateWithCursor`.
- Responds with the shared error shape from
  [`docs/api/errors.md`](api/errors.md) on invalid input:

```json
{
  "error": {
    "code": "INVALID_PAGINATION_PARAMS",
    "message": "Invalid cursor or limit parameter"
  }
}
```

## Migrated endpoints

- `GET /api/admin/audit` ([adminAudit.service.ts](../src/services/adminAudit.service.ts))
- `GET /webhooks/:id/logs` ([webhooks.logs.routes.ts](../src/routes/webhooks.logs.routes.ts))
- `GET /trades` ([trade.routes.ts](../src/routes/trade.routes.ts))
- `GET /reputation` ([reputation.routes.ts](../src/routes/reputation.routes.ts))
- `GET /trades/:id/evidence` ([trade.evidence.routes.ts](../src/routes/trade.evidence.routes.ts))
- `GET /evidence` ([evidence.routes.ts](../src/routes/evidence.routes.ts))
- Admin list routes (audit log, users, and other admin collections)

## Endpoints intentionally not migrated yet

`GET /trades` (`TradeService.listUserTrades`) interleaves a caller's
watchlisted trades ahead of the rest of their trade list — a bespoke
in-memory merge of two differently-sourced result sets, not a single ordered
query. That merge isn't cursor-compatible without changing the watchlist
prioritization semantics, so it's left on offset pagination for now. A
correct migration would need either a persisted "effective sort key" per
trade (denormalizing watchlist priority into the trade row) or dropping
watchlist-first ordering in favor of a `watched` filter/sort flag — both are
product decisions, not pagination-mechanics, so they're out of scope here.

## Adding cursor pagination to a new endpoint

1. Ensure the underlying model has a unique, indexed `id` (or add one).
2. Order by `[<sortField>, { id: "desc" }]` — the trailing `id` tiebreaker
   keeps ordering deterministic when the primary sort field has duplicates.
3. Mount the shared cursor pagination middleware on the route so `cursor`,
   `limit`, and sort parameters are validated and normalized consistently.
4. Call `paginateWithCursor({ findMany, orderBy, cursor, limit })` using the
   values attached to the request by the middleware.
5. If the endpoint has existing offset-pagination clients, keep a `page`
   fallback branch (see `adminAudit.service.ts` for the pattern) and set the
   deprecation `Warning` header from `CURSOR_DEPRECATION_WARNING`.
