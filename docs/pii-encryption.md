# PII Encryption at Rest

**Owner:** Backend/Security (`@Ndifreke000`)
**Status:** Living document — update whenever a new PII-bearing column is added.
**Related:** `backend/src/services/encryption.service.ts`, `backend/src/services/manifest.service.ts`, `backend/src/lib/piiAudit.ts`, `backend/scripts/verify-pii-encryption.ts`

---

## 1. Classified PII Inventory

| Column | Table | Classification | Encrypted? | Search need |
|---|---|---|---|---|
| `driverName` | `DeliveryManifest` | Direct identifier (name) | ✅ App-layer AES-256-GCM | No — mediator/seller view only |
| `driverIdNumber` | `DeliveryManifest` | Direct identifier (gov't ID) | ✅ App-layer AES-256-GCM | No |
| `vehicleRegistration` | `DeliveryManifest` | Indirect identifier | ✅ App-layer AES-256-GCM | No |
| `routeDescription` | `DeliveryManifest` | Free-text, may contain address fragments | ✅ App-layer AES-256-GCM | No |
| `driverNameHash` / `driverIdHash` | `DeliveryManifest` | SHA-256 blind index of the above | N/A (already a one-way hash) | Yes — equality match, see §3 |
| `walletAddress` | `User`, `Trade.buyerAddress/sellerAddress`, etc. | Pseudonymous identifier (Stellar public key) | Not encrypted — public by design, required for on-chain joins and is not classified as PII under NDPR guidance for public blockchain addresses | Yes — primary key lookups |

There is currently **no phone/contact-number column** in `backend/prisma/schema.prisma`. If one is added (e.g. a `phone` field for delivery contact), it must be added to this table and to `PII_COLUMNS` in `backend/scripts/verify-pii-encryption.ts` before it ships, following the pattern in §2–§3 below.

## 2. Encryption Design

`EncryptionService` (`backend/src/services/encryption.service.ts`) implements envelope-style encryption:

- **Cipher:** AES-256-GCM (authenticated encryption).
- **Key derivation:** a per-record data key is derived with `pbkdf2Sync(masterSecret, salt, 200_000, 32, "sha256")`, where `salt = sha256(masterSecret:recordId:keyVersion)`. `recordId` is the trade ID today, which means every trade's manifest is encrypted under a distinct derived key even though they share one root secret (`JWT_SECRET` by default) — the "envelope" layer. Ciphertext is stored as `keyVersion:salt:iv:ciphertext:tag`.
- **Rotation:** `rotateCiphertext()` re-derives under a new `keyVersion` and re-encrypts, so old and new key versions can co-exist during a rotation (dual-version acceptance).

### Roadmap to full KMS-backed envelope encryption

The current design derives data keys from a single root secret in application config rather than a managed KMS. This is tracked as a **TODO**: swap `masterSecret` for a per-environment Data Encryption Key (DEK) fetched from a KMS (AWS KMS / GCP KMS / Vault Transit) and wrapped by a KMS Customer Master Key, so compromising `JWT_SECRET` alone no longer compromises PII ciphertext. This does not require a schema change — only `EncryptionService`'s key-sourcing.

## 3. Search-by-identity via blind index

Direct equality search on `driverName` / `driverIdNumber` is supported without decrypting rows, via `driverNameHash` / `driverIdHash` — SHA-256 hashes of the plaintext computed at write time (`manifest.service.ts::sha256`). These are deterministic, so `WHERE driverNameHash = sha256(query)` performs an equality blind-index lookup. They are intentionally **not** used for the on-chain audit trail's confidentiality guarantee alone — see `docs/threat-model.md` TH-D-02 for the preimage-reveal caveat during disputes.

## 4. Migration & Rollback

Ciphertext columns (`driverName`, `driverIdNumber`, `vehicleRegistration`, `routeDescription`) are plain `VARCHAR`/`TEXT` columns — encryption is transparent at the application layer (`ManifestService.submitManifest` always encrypts before `create`). No separate backfill migration was required because these columns were introduced encrypted-by-default (migration `20260326000001_add_manifest_evidence` plus `feat(backend): encrypt sensitive trade data at rest`).

Run `backend/scripts/verify-pii-encryption.ts` after any migration or backfill touching these tables to assert **zero plaintext remnants**:

```bash
npx ts-node backend/scripts/verify-pii-encryption.ts
```

It walks every column in the inventory table above and fails (exit code 1) if any stored value doesn't match the `keyVersion:salt:iv:ciphertext:tag` ciphertext envelope. Rollback plan: if a future migration needs to decrypt in bulk (e.g. moving to a new KMS scheme), use `EncryptionService.decrypt` / `rotateCiphertext` in a batched script guarded by the dual-version window described in §2, never a raw SQL `UPDATE`.

## 5. Access Logging on Decrypt

Every decrypt of manifest PII (`ManifestService.getManifestByTradeId`) writes a structured audit event via `logPiiAccess()` (`backend/src/lib/piiAudit.ts`), following the same `audit: true` convention as escrow audit logs (`backend/src/lib/escrowAudit.ts`). Each entry records `resource`, `recordId` (trade ID), `fields` decrypted, `actor` (caller wallet address), and `action`. Ship these logs to the same aggregator as other audit events and alert on unexpected `actor` values relative to trade participants/mediator allowlist.

## 6. Key Rotation Procedure & Drill

Rotation is driven by an authenticated admin endpoint rather than a manual script. The endpoint lives in `backend/src/routes/admin.privacy.routes.ts` and is guarded by `admin.middleware.ts`, an elevated action scope from `adminActionScope.middleware.ts`, and feature gating via `adminFeatureGate.middleware.ts`. Every call requires a `reason` (captured by `backend/src/lib/adminReason.ts`) and is recorded in `adminAudit.service.ts`.

### 6.1 Endpoint-driven rotation

1. **Start a rotation** — `POST /admin/privacy/pii-keys/rotate` with `{ "newVersion": "v2", "reason": "..." }`. The service (`backend/src/services/keyRotation.service.ts`) creates the new key version in the secret store and persists a rotation job row (status `in_progress`, `fromVersion`, `toVersion`, cursor). The old version stays active for decrypts.
2. **Re-encrypt in bounded batches** — the endpoint (or a repeated call with the same job) processes `DeliveryManifest` rows in bounded batches, calling `rotateCiphertext(ciphertext, tradeId, "v2")` and writing the result back. Per-record progress is tracked on the job (`lastProcessedId`, `processedCount`, `totalCount`) so the pass is resumable.
3. **Resume after interruption** — if the process crashes or the request is aborted, calling the rotate endpoint again resumes from `lastProcessedId`. No record is skipped or double-counted; rows already on `v2` are idempotently skipped.
4. **Verify** — run `npx ts-node backend/scripts/verify-pii-encryption.ts` to confirm every row is well-formed and no ciphertext references the old version.
5. **Retire the old version** — `POST /admin/privacy/pii-keys/retire` with `{ "version": "v1", "reason": "..." }`. Retirement is **refused** (HTTP 409) while any ciphertext still references the old version; the service re-counts references before marking the version retired.

### 6.2 Rollback for an interrupted rotation

- **Mid-rotation (some rows on `v1`, some on `v2`):** do nothing destructive. `decrypt()` reads `keyVersion` from the payload, so both versions remain readable. Either resume the rotation (re-call the rotate endpoint) or, to abandon it, re-run the rotate endpoint targeting the original version (`newVersion: "v1"`) — this re-encrypts the already-migrated rows back and leaves the store consistent on `v1`.
- **Never** delete or retire a key version while `verify-pii-encryption.ts` reports any ciphertext under it, and never bulk-decrypt via raw SQL `UPDATE` (see §4).
- **After retirement:** retirement is only permitted once zero references remain, so there is no mixed state to roll back; if a retired version must be restored, re-introduce it in the secret store before any decrypt is attempted.

### 6.3 Observability

- **Decrypt-access logging:** every decrypt performed during and after rotation (including each re-encryption read) emits a `piiAudit` record via `logPiiAccess()` containing `actor` (the admin/service identity driving the rotation), `recordId` (trade ID), `fields`, and `action`. Alert on decrypt volume spikes or unexpected `actor` values outside the rotation window.
- **Admin audit:** rotation start, each batch checkpoint, resume, completion, and retirement are recorded in `adminAudit.service.ts` with the operator identity and the `reason` string.
- **Job metrics:** track `processedCount / totalCount`, batch duration, and any rows that fail re-encryption (surfaced as job errors, never silently skipped).

### 6.4 Cadence alignment

The rotation cadence follows `.github/workflows/secrets-rotation-reminder.yml`. When that reminder fires, run the endpoint-driven procedure above (rotate → verify → retire) and record the outcome here with a date and owner, mirroring the format used in `docs/admin-secret-rotation.md`.

**Drill status:** TODO — schedule a staging drill rotating the manifest data key end-to-end via the admin endpoint (rotate → verify → retire) and record the outcome here with a date and owner, mirroring the format used in `docs/admin-secret-rotation.md`.

## 7. Performance Impact

TODO — measure p50/p95 latency of `POST /trades/:id/manifest` and `GET /trades/:id/manifest` with encryption enabled vs. a stubbed pass-through `EncryptionService`, and confirm the overhead is under the 10% budget set in issue #208. Not yet measured in this change.
