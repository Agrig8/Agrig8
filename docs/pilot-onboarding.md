# Pilot Onboarding

Issue: #362. **Status: draft.** Retention periods are proposed and need approval.

How to bring a cooperative's sellers, buyers and mediators into the pilot. For who takes
part and how the pilot grows, see [Pilot Program Scope](./pilot-program-scope.md).

## Before you start

- [ ] The cooperative fits a profile in the [scope](./pilot-program-scope.md#who-takes-part)
      and has named a coordinator.
- [ ] The coordinator has a copy of the [status tracker](#status-tracker).
- [ ] Everyone has been told what is [collected](#kyc-lite), why, and for how long.

There is no online sign-up yet. `PilotSignupForm` exists in the frontend, but no page
shows it and the backend endpoint it calls does not exist. The coordinator signs people up.

## Wallet setup

Everyone needs their own Stellar wallet. Amana never holds anyone's keys.

1. Install [Freighter](https://www.freighter.app/) and create a wallet.
2. Write the recovery phrase on paper and keep it somewhere safe. Never photograph it,
   send it, or store it online.
3. **Never share the recovery phrase**, including with the coordinator or Amana staff.
   Nobody can recover a wallet without it.
4. On a shared device, use a separate browser profile for each person and lock Freighter
   after use.
5. Choose the network the coordinator gives you, and add some XLM for transaction fees.

If a phrase is lost or seen by someone else, tell the coordinator, don't start new trades,
and set up a new wallet. Trust score does not move to the new wallet.

## Seller checklist

| Done | Step | Screen or endpoint |
|:-:|---|---|
| ☐ | Set up a wallet | Freighter |
| ☐ | Coordinator confirms membership | [KYC-lite](#kyc-lite) |
| ☐ | Connect the wallet and sign in | `/`; [`POST /auth/challenge`, `POST /auth/verify`](./api/overview.md#authentication) |
| ☐ | Set a display name | `PATCH /users/me` |
| ☐ | Send the wallet address to the buyer | None |
| ☐ | Check the starting trust score is 50 | `/reputation`; [`GET /users/me/reputation`](./api/reputation.md) |
| ☐ | Learn to log driver details | `/vault`; [`POST /trades/:id/manifest`](./api/trades.md#manifest) |
| ☐ | Learn to open a dispute | `/trades/[id]`; [`POST /trades/:id/dispute`](./api/trades.md#open-a-dispute) |
| ☐ | Complete a first trade | [First trade](#first-trade) |

## Buyer checklist

| Done | Step | Screen or endpoint |
|:-:|---|---|
| ☐ | Set up a wallet | Freighter |
| ☐ | Coordinator confirms membership | [KYC-lite](#kyc-lite) |
| ☐ | Add enough of the trade token for the first trade | Freighter |
| ☐ | Connect the wallet and sign in | `/`; [`POST /auth/challenge`, `POST /auth/verify`](./api/overview.md#authentication) |
| ☐ | Set a display name | `PATCH /users/me` |
| ☐ | Learn to create a trade and agree the loss ratio | `/trades/create`; [`POST /trades`](./api/trades.md#create-a-trade) |
| ☐ | Learn to pay into escrow | `/trades/[id]`; [`POST /trades/:id/deposit`](./api/trades.md#deposit) |
| ☐ | Learn to confirm delivery and release funds | `/trades/[id]`; [`confirm`](./api/trades.md#confirm-delivery), [`release`](./api/trades.md#release-funds) |
| ☐ | Learn to open a dispute | `/trades/[id]`; [`POST /trades/:id/dispute`](./api/trades.md#open-a-dispute) |
| ☐ | Complete a first trade | [First trade](#first-trade) |

## Mediator checklist

Recruiting, vetting and training mediators is covered by issue #367. Its guide,
`docs/mediator-recruitment-guide.md`, is pending. Finish that process first.

| Done | Step | Screen or endpoint |
|:-:|---|---|
| ☐ | Finish recruitment and training | Issue #367 |
| ☐ | Set up a wallet used only for mediation | Freighter |
| ☐ | Declare any link to buyers or sellers in the cooperative | None |
| ☐ | Contract admin registers the wallet | Contract function `add_mediator` |
| ☐ | Operator adds the wallet to the backend and frontend lists | `ADMIN_STELLAR_PUBKEYS`, `NEXT_PUBLIC_MEDIATOR_WALLETS` |
| ☐ | Open the dispute list | `/mediator/disputes` |
| ☐ | Resolve a practice dispute on testnet | `/mediator/disputes/[id]` |

> **`ADMIN_STELLAR_PUBKEYS` also gives access to the [admin API](./api/admin.md).** There is
> no mediator-only setting, so add only people trusted with both.

## Assigning roles

- **Buyer and seller** are not account types. They are set for each trade by the addresses
  entered when it is created, so one person can be a buyer in one trade and a seller in
  another.
- **Mediator** needs the three steps above: contract, backend and frontend. When someone
  stops mediating, undo all three.

## First trade

Do this on testnet with the coordinator present and a small amount.

1. The buyer creates the trade at `/trades/create`. Both sides agree the loss ratio first.
2. The buyer pays into escrow.
3. The seller logs the driver's details at `/vault`.
4. The buyer confirms delivery.
5. The buyer releases the funds.

The [demo script](./pilot-demo-script.md) shows each screen, and lists the steps the app
cannot finish by itself yet. A plain-language explainer for participants is pending in
issue #368.

## KYC-lite

These are light checks that someone is a real member of a cooperative. They are not a full
identity check.

### What is collected

| Field | Why | Stored in | Kept for | Encryption |
|---|---|---|---|---|
| `walletAddress` | Identifies the account | `User.walletAddress` | Until erased | None; it is public on Stellar |
| `displayName` | Shown to trade partners | `User.displayName` | Until erased | None; don't use a full legal name |
| `cooperativeMemberId` | Confirms membership | Not built | Pilot end + 90 days | Required |
| `contactChannel` | Phone or email for trade problems | Not built | Pilot end + 90 days | Required |
| `region` | Checks the person is in a pilot area | Not built | Pilot end + 90 days | Not required if limited to a list of states |

**Until the missing fields are built**, the cooperative keeps them in its own member
register, and tells the operator only that a person has been checked. Do not put them in
`displayName`, trade notes, or the status tracker.

### What is not collected

- Government ID numbers, or copies of ID documents
- Date of birth, home address or photographs
- Bank details
- Wallet recovery phrases or secret keys
- Farm GPS location

The driver's ID number on a delivery manifest is separate. It belongs to a trade, and it is
already encrypted.

### Follow-up backend tasks

Neither the `User` model nor any other table has these fields:

- [ ] `cooperativeMemberId`: encrypted column
- [ ] `contactChannel`: encrypted column
- [ ] `region`: a fixed list of values, not free text
- [ ] Delete all three automatically 90 days after the pilot ends
- [ ] Include all three in the privacy export and erase routes

Each encrypted column must be added to the inventory in
[PII Encryption at Rest](./pii-encryption.md) and to `PII_COLUMNS` in
`backend/scripts/verify-pii-encryption.ts` before it ships.

`scripts/__tests__/pilot-onboarding-fields.test.mjs` checks this section against the `User`
model. When a field is built, update both tables here.

## Privacy

- **Encryption:** contact details and member IDs must use the AES-256-GCM service described
  in [PII Encryption at Rest](./pii-encryption.md).
- **Trust score:** onboarding details do not affect it. Everyone starts at 50, and only
  trades and disputes change it. See the
  [Trust Score Data Dictionary](./trust-score-data-dictionary.md).
- **Trust scores are public.** Anyone who knows a wallet address can look up its score. Tell
  participants before they join.
- **Requests to see or delete data:** an admin uses
  `GET /admin/privacy/users/:walletAddress/export` or
  `DELETE /admin/privacy/users/:walletAddress`. Deleting also removes the person's trades
  from Amana's database, including for the other party, so settle open trades first.
  Records on Stellar cannot be deleted.

## Status tracker

Keep one copy per cooperative, next to the pilot scope records. **Use counts only**, with no
names, contact details or wallet addresses.

```markdown
# Onboarding status: <cooperative>

Cohort: <1/2/3>   Coordinator role: <title>   Updated: <YYYY-MM-DD>

| Step                         | Sellers | Buyers | Mediators |
|------------------------------|--------:|-------:|----------:|
| Target                       |         |        |           |
| Told how their data is used  |         |        |           |
| Membership checked           |         |        |           |
| Wallet set up                |         |        |           |
| Signed in                    |         |        |           |
| Mediator access granted      |     n/a |    n/a |           |
| First trade or practice case |         |        |           |

Blocked on:
Ready to start: yes / no   Decided by:   Date:
```

A cooperative is ready when every "First trade or practice case" count meets its target.
