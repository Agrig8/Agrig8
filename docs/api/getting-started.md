# API Getting Started

Copy-paste curl commands that take you from an empty local stack to a scheduled
escrow release. Commands run from the repository root in one shell session and
use fixed development wallets and seeded trades, so only the auth token varies.

> **Current status.** Steps 1 to 6 need only the local stack. The on-chain calls
> in step 7 (create, deposit, manifest, tranche release) are documented but
> **cannot complete today**; see [Known gaps](#known-gaps). The commands were
> derived from the route code and have not yet been run against a live stack, so
> run the [verification](#verify-this-guide) below before relying on them.

Conventions shared by every endpoint (auth, rate limits, idempotency) are in
[overview.md](./overview.md). Error codes are in [errors.md](./errors.md).

## 1. Start the stack

You need Docker, Node.js 20+, `curl` and `jq`. Install dependencies and configure
the backend first, as described in the README's
[Backend setup](../../README.md#backend-setup).

```bash
./scripts/dev-up.sh     # Postgres, Redis and migrations
```

Seed the demo data for the development wallets. **This deletes existing users,
trades and disputes in the database it points at.**

```bash
export DEMO_BUYER_ADDRESS=GCK3KLJFFF7GT6KZPITKIORN4GBKOH5YA5J3SSD5C3FFIRVOFWADOH2G
export DEMO_SELLER_ADDRESS=GBCFMGTV53TLEJW5FEFIBTHS2WPDLQ4VEFVDWKMTKODZI6DKIGCEROHW
export DEMO_MEDIATOR_ADDRESS=GA2F4XCMFTDPAFXJVKMJL7VL4D2JTWQ4HJWBEOYI3H2STUIHI3TCF3O5
(cd backend && npx tsx prisma/seed.ts)
```

These wallets come from [`scripts/api-smoke.mjs`](../../scripts/api-smoke.mjs).
Anyone can sign as them: never fund them or use them outside a local stack.

Start the API in a second terminal:

```bash
cd backend && npm run dev
```

Back in the first terminal:

```bash
API=http://localhost:4000/api/v1
curl -s http://localhost:4000/health/live     # expect 200
```

`/api/v1` is the stable lane. The same routes without the prefix are deprecated;
see [api-versioning.md](../api-versioning.md).

## 2. Get an auth token

Request a challenge, sign it with the buyer wallet, and exchange the signature
for a token:

```bash
CHALLENGE=$(curl -s -X POST $API/auth/challenge \
  -H 'Content-Type: application/json' \
  -d "{\"walletAddress\":\"$DEMO_BUYER_ADDRESS\"}" | jq -r .challenge)

SIGNATURE=$(node scripts/api-smoke.mjs sign buyer "$CHALLENGE")

TOKEN=$(curl -s -X POST $API/auth/verify \
  -H 'Content-Type: application/json' \
  -d "{\"walletAddress\":\"$DEMO_BUYER_ADDRESS\",\"signedChallenge\":\"$SIGNATURE\"}" | jq -r .token)
```

Both calls return `200`, with `{"challenge":"..."}` and `{"token":"eyJ..."}`.
Your own client signs the challenge's UTF-8 bytes with the wallet's Ed25519 key
and sends the signature as base64url.

If it fails: `401` means the challenge expired, was already used, or the signature
is wrong, so request a new one. `429` means more than 10 auth calls in 15 minutes.

## 3. List your trades

```bash
curl -s "$API/trades?status=FUNDED" -H "Authorization: Bearer $TOKEN"
```

`200`, trimmed:

```json
{
  "items": [
    { "tradeId": "demo_funded", "amountUsdc": "250.0000000", "status": "FUNDED" }
  ],
  "pagination": { "page": 1, "limit": 20, "total": 1, "hasMore": false }
}
```

`GET /trades` uses `page` and `limit`. Some other list endpoints use cursors; see
[cursor-pagination.md](../../backend/docs/cursor-pagination.md).

If it fails: `401 AUTH_ERROR` means the token is missing, expired or revoked.

## 4. List evidence on a disputed trade

```bash
curl -s "$API/trades/demo_disputed/evidence" -H "Authorization: Bearer $TOKEN"
```

`200`, trimmed. The seed adds no evidence files:

```json
{
  "items": [],
  "limits": { "maxEvidencePerParty": 10, "source": "default" },
  "pagination": { "page": 1, "limit": 20, "total": 0, "totalPages": 1 }
}
```

If it fails: `403` means your wallet is not a party to the trade, and `409` means
the trade was never disputed.

## 5. Schedule the release in tranches

Split the 250 USDC trade into two tranches. The first is already due. Posting
again replaces the schedule.

```bash
curl -s -X POST "$API/trades/demo_funded/schedule" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"milestones":[
        {"milestoneIndex":0,"amountUsdc":"100","dueAt":"2026-01-01T00:00:00Z"},
        {"milestoneIndex":1,"amountUsdc":"150","dueAt":"2030-01-01T00:00:00Z"}]}'
```

`201`, trimmed:

```json
{
  "tradeId": "demo_funded",
  "milestoneCount": 2,
  "nextReleaseDate": "2030-01-01T00:00:00.000Z",
  "milestones": [
    { "milestoneIndex": 0, "amountUsdc": "100", "released": false },
    { "milestoneIndex": 1, "amountUsdc": "150", "released": false }
  ]
}
```

If it fails: `400` means the trade is not `CREATED` or `FUNDED`, or the body is
invalid (`VALIDATION_ERROR`). `403` means you are not the buyer or seller.

## 6. Verify

Read the schedule back:

```bash
curl -s "$API/trades/demo_funded/schedule" -H "Authorization: Bearer $TOKEN"
```

`200` with `"milestoneCount": 2`. Then confirm that escrow rules are enforced: a
full release before delivery is refused.

```bash
curl -s -X POST "$API/trades/demo_funded/release" -H "Authorization: Bearer $TOKEN"
```

`400`, trimmed:

```json
{
  "code": "TRADE_INVALID_STATUS",
  "message": "Trade must be DELIVERED to release funds (current: FUNDED)",
  "details": { "currentStatus": "FUNDED" }
}
```

## 7. On-chain steps

These calls return an unsigned transaction (`unsignedXdr`) for the caller's
wallet to sign and submit. They need a deployed escrow contract and funded
accounts; for a local Stellar network see
[contract-deployment-local-network.md](../contract-deployment-local-network.md).

Seeded trades exist only in the database, so `TRADE_ID` must be the numeric id
returned by the first call.

| # | Caller | Request | Success |
|---|---|---|---|
| 1 | Buyer | `POST /trades` | `201 { "tradeId": "1", "unsignedXdr": "AAAA..." }` |
| 2 | Buyer | `POST /trades/$TRADE_ID/deposit` | `200 { "unsignedXdr": "AAAA..." }` |
| 3 | Seller | `POST /trades/$TRADE_ID/manifest` | `201 { "manifestId": 1, "ipfsHash": "Qm...", "unsignedXdr": "AAAA..." }` |
| 4 | Buyer | `POST /trades/$TRADE_ID/release/milestone` | `200` with `unsignedXdr` |
| 5 | Either | `GET /trades/$TRADE_ID` | `200` with the current `status` |

```bash
# 1. Create
curl -s -X POST "$API/trades" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"sellerAddress\":\"$DEMO_SELLER_ADDRESS\",\"amountUsdc\":\"100\",\"buyerLossBps\":5000,\"sellerLossBps\":5000}"

# 2. Deposit
curl -s -X POST "$API/trades/$TRADE_ID/deposit" -H "Authorization: Bearer $TOKEN"

# 3. Manifest: use a seller token; requires Pinata credentials
curl -s -X POST "$API/trades/$TRADE_ID/manifest" \
  -H "Authorization: Bearer $SELLER_TOKEN" -H 'Content-Type: application/json' \
  -d '{"driverName":"Amina Khalid","phone":"+2348030000000","licensePlate":"GEG 1123 H","vehicleType":"Truck",
       "estimatedDeliveryWindow":{"from":"2030-01-01T08:00:00Z","to":"2030-01-01T18:00:00Z"}}'

# 4. Release the first due tranche (schedule it first, as in step 5)
curl -s -X POST "$API/trades/$TRADE_ID/release/milestone" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"milestoneIndex":0}'
```

If it fails: `TRADE_NOT_FOUND`, `TRADE_ACCESS_DENIED`, `TRADE_INVALID_STATUS` and
`TRADE_BUILD_FAILED` are explained in [errors.md](./errors.md). The manifest and
tranche routes return the legacy `{ "error": "..." }` shape. A manifest call
returns `503` when IPFS is unavailable.

### Known gaps

The backend and contract disagree in ways that stop step 7. Each needs a code
change:

| Affected call | Cause | Result |
|---|---|---|
| Create, deposit | Tokens carry the wallet address in lowercase, but both handlers require the uppercase Stellar form | `400 Invalid buyer wallet address` |
| Create | The backend sends 6 arguments to `create_trade`; the contract also expects `expires_at` | Simulation fails |
| Manifest | The backend calls `submit_trade_manifest`; the contract has `submit_manifest` with different arguments | Transaction build fails |
| Tranche release | The backend calls `release_milestone`; the contract has `release_tranche` | Transaction build fails |

## Verify this guide

With the stack seeded and the API running, this script runs steps 2 to 6 and fails
on any status that differs from this page:

```bash
node scripts/api-smoke.mjs
```

It does not cover step 7. Set `API_URL` to test another local address. When you
change this guide or the routes it uses, run the script and include its output in
the pull request.
