# Pilot Demo Script

This is a step-by-step walkthrough for demoing Amana to pilot users and partners. Follow it
exactly so every demo covers the same steps in the same order. Allow **20 minutes** for the
demo, plus setup beforehand.

> **Checked against the code on 2026-12-22, but not yet run from start to finish.** Someone
> must complete one full [dry run](#dry-run-record) before this is used with an audience.

The demo covers four roles:

| Role | Who plays it | Account |
|---|---|---|
| **Seller** | Presenter, browser profile A | Seeded `Demo Seller — Kano Grains Co-op` |
| **Buyer** | Presenter, browser profile B | Seeded `Demo Buyer — Lagos Foods Ltd` |
| **Driver** | No login. The seller enters the driver's details on the manifest | n/a |
| **Mediator** | Presenter, browser profile C | Seeded `Demo Mediator` |

> Use three separate browser profiles, each with Freighter on **Testnet**, so you
> can switch roles without disconnecting wallets mid-demo.

## What the app cannot do by itself yet

Some buttons on the trade page prepare and sign a transaction but do not send it to Stellar.
Others do not appear when they are needed. The **operator** sends those steps from a
terminal, using the commands in [Operator commands](#operator-commands).

| Step | In the app | Operator command |
|---|---|---|
| Create trade | Works | Not needed |
| Deposit | **Deposit Funds** only shows for status `PENDING`, which the backend never sets | `deposit` |
| Log driver details | Works | Not needed |
| Confirm delivery | Signs, but does not send | `confirm_delivery` |
| Release funds | **Release Funds** shows to the seller, but only the buyer or an admin can release | `release_funds` |
| Open a dispute | Saves the dispute and signs, but does not send | `initiate_dispute` |
| Resolve a dispute | Works | Not needed |

---

## Part 1: Setup (once per demo environment)

### 1.1 Create three testnet wallets

```bash
# Stellar CLI: generates and funds each key on testnet
stellar keys generate demo-seller --network testnet --fund
stellar keys generate demo-buyer --network testnet --fund
stellar keys generate demo-mediator --network testnet --fund

stellar keys address demo-seller     # G... seller address
stellar keys address demo-buyer      # G... buyer address
stellar keys address demo-mediator   # G... mediator address
```

Import each secret (`stellar keys show <name>`) into Freighter in its own browser
profile. Make sure the **buyer** wallet holds at least **100** of the trade token.

Use these wallets for demos only.

### 1.2 Deploy the contract and register the mediator

Follow [Contract Deployment to a Local Network](./contract-deployment-local-network.md). For
this demo, deploy to **testnet**. Then register the mediator, using the contract admin's key:

```bash
export CONTRACT_ID=<C... contract id>

stellar contract invoke --id "$CONTRACT_ID" --source <admin-key> --network testnet \
  -- add_mediator --mediator_address "$(stellar keys address demo-mediator)"
```

### 1.3 Configure the backend and frontend

Set up both apps as described in the [README](../README.md), then add the following.

In `backend/.env`:

```bash
AMANA_ESCROW_CONTRACT_ID=<C... contract id>

# Lets the mediator open the dispute list. Also gives admin API access.
ADMIN_STELLAR_PUBKEYS=<mediator G... address>

# Seeded demo accounts. Without these, placeholder addresses are used
# and you won't be able to sign in as the demo users.
DEMO_SELLER_ADDRESS=<seller G... address>
DEMO_BUYER_ADDRESS=<buyer G... address>
DEMO_MEDIATOR_ADDRESS=<mediator G... address>

# Optional: shows the pilot trade cap in step 2
PILOT_MAX_TRADE_AMOUNT_USDC=500
```

In `frontend/.env.local`:

```bash
NEXT_PUBLIC_ADMIN_WALLETS=<mediator G... address>
NEXT_PUBLIC_MEDIATOR_WALLETS=<mediator G... address>
NEXT_PUBLIC_CONTRACT_ID=<C... contract id>
NEXT_PUBLIC_RPC_URL=https://soroban-testnet.stellar.org
NEXT_PUBLIC_STELLAR_RPC_URL=https://soroban-testnet.stellar.org
```

### 1.4 Start and seed

```bash
corepack enable
./scripts/dev-up.sh           # Postgres and Redis

cd backend
pnpm install
pnpm exec prisma migrate deploy
pnpm exec prisma db seed      # safe to re-run before every demo
pnpm dev                      # http://localhost:4000

# In a second terminal
cd frontend
pnpm install
pnpm dev                      # http://localhost:3000
```

The seed prints a `Pilot demo:` block. Check that it lists your three addresses
(lowercased) and these trades:

| Seeded trade | Status | Amount | Use it to |
|---|---|---:|---|
| `demo_funded` | FUNDED | 250 USDC | Show a funded trade |
| `demo_disputed` | DISPUTED | 120 USDC | Show a disputed trade |

> **Seeded trades are for showing only.** They are not on Stellar, so signing any action on
> them fails.

The data in `shared-test-fixtures/` is for automated maths tests and is not used here.

### Operator commands

Keep a terminal open where the audience can't see it. Set these once:

```bash
export CONTRACT_ID=<C... contract id>
export TRADE_ID=<number from the trade page address, /trades/NUMBER>
invoke() { stellar contract invoke --id "$CONTRACT_ID" --source "$1" --network testnet -- "${@:2}"; }
```

| Step | Command |
|---|---|
| 3. Deposit | `invoke demo-buyer deposit --trade_id "$TRADE_ID"` |
| 5A. Confirm delivery | `invoke demo-buyer confirm_delivery --trade_id "$TRADE_ID"` |
| 5A. Release funds | `invoke demo-buyer release_funds --trade_id "$TRADE_ID" --caller "$(stellar keys address demo-buyer)"` |
| 5B. Open the dispute | `invoke demo-buyer initiate_dispute --trade_id "$TRADE_ID" --initiator "$(stellar keys address demo-buyer)" --reason_hash "demo-dispute"` |

After each command, wait a few seconds and refresh the page to see the new status.

---

## Part 2: The demo

Say the **bold lines** out loud. Actions are in normal text.

### Step 1: The problem (1 min, no clicks)

**"Farmers ship produce on trust. Buyers pay late or not at all, and when goods arrive damaged, nobody agrees who pays. Amana holds the payment in a smart contract until delivery, and settles damage with a split both sides agreed up front."**

### Step 2: Buyer creates the trade (4 min, profile B)

1. Open `/`, connect the wallet and sign in.
2. Open **Trades** in the top navigation, then click **Create Trade** (`/trades/create`).
3. **Trade details:** choose a commodity and unit. Enter quantity `10` and price per unit
   `10`, and choose `USDC`. Check that the total is **100**. Enter the seller and buyer
   addresses from 1.1. Click **Continue to Negotiation**.
4. **Loss ratio:** leave the slider at **50 / 50** and click **Review Trade**.
   **"The loss ratio is agreed now, before anything goes wrong. If the goods are damaged, this is how the loss is shared."**
5. **Review:** click **Lock Funds & Create Trade** and sign in Freighter.
6. On **Trade Created**, click **View Trade Details**. The operator notes the trade number in
   the page address.

> The app says "Trade created — funds locked" here, but the money only moves in step 3. Don't
> read that message out.

*(Optional, if the pilot cap is set)* Before step 5, go back and enter quantity `100`. After
you click **Lock Funds & Create Trade**, the message says the trade is over the pilot limit
of 500 USDC. **"During the pilot, trade size is capped to limit risk."** Change the quantity
back to `10`.

### Step 3: Buyer funds the escrow (2 min, profile B)

1. The operator runs the **deposit** command.
2. Refresh the trade page. The status is now **FUNDED**.
   **"The money has left the buyer, but the seller doesn't have it yet. It's held by the contract until delivery is confirmed or a dispute is settled."**

### Step 4: Seller dispatches with the driver's manifest (3 min, profile A)

1. Switch to profile A (seller) and open **Vault** (`/vault`) in the top navigation.
2. Under **Driver/Vehicle Manifest**, click **Log Driver Details** and enter:
   - Driver Name: `Amina Khalid`
   - Driver Phone: `+234 803 000 0000`
   - License Plate: `GEG 1123 H`
3. Submit and sign in Freighter. Check that the message names the trade from step 2. The form
   uses a recent FUNDED or DELIVERED trade, so it could pick a seeded one.
   **"The driver's identity is recorded against this shipment. Only a hash goes on the blockchain, so we can prove who carried the goods without publishing personal data."**

### Step 5: Delivery, the happy path or a dispute (4 min, profile B)

Pick **one** path for the audience. Path B is recommended because it shows the mediator.

**Path A: goods arrive fine**

1. On the trade page, click **Confirm Delivery**, then **Yes, Confirm Delivery**, and sign.
2. The operator runs the **confirm delivery** command. Refresh: the status is **DELIVERED**.
3. The operator runs the **release funds** command. Refresh: the status is **COMPLETED**.
   **"The seller is paid as soon as the buyer is satisfied. No invoices, no chasing."**
4. Skip to step 7.

**Path B: goods arrive damaged**

1. On the trade page, click **Initiate Dispute**. Enter `3 of 20 bags arrived water-damaged`,
   confirm, and sign.
2. The operator runs the **open the dispute** command. Don't skip the click in step 1: it is
   what adds the dispute to the mediator's list.
3. Refresh. The status is **DISPUTED**, and the funds stay locked.
   **"In a real delivery, the buyer films the damage with the driver present, so everyone sees the same evidence."**

### Step 6: Mediator resolves the dispute (3 min, profile C)

1. Switch to profile C (mediator) and open `/mediator/disputes`.
2. Click the trade from step 2. This opens the **Mediator Panel**. It says no evidence was
   found unless a video was uploaded.
3. Under **Resolve Dispute**, click **Resolve — Equal Split (50/50)**, then
   **Confirm Resolution**, and sign in Freighter.
   **"The mediator can't send the money anywhere else. They can only choose how it is split between the buyer and the seller."**
4. Wait for **Submitted**, then refresh the trade page. The status is **COMPLETED**.

> **If asked about the amounts:** the seller gets about 75 and the buyer 25, not 50 each. The
> mediator decided half the value was lost, and the two sides had agreed to share losses
> 50 / 50, so the seller bears half of that half. The platform fee comes out of the seller's
> share.

### Step 7: Wrap-up (1 min)

- Open **Help** (`/help`) in the top navigation to show where pilot users find answers and
  how to contact support.
- **"That's the full loop: agree, lock, dispatch, deliver, settle."**

---

## Part 3: Screenshots and video

Take these during a dry run, using only the demo wallets and the made-up details above.
**Capture new ones for every release** so they match what is on screen.

**Tools**

- Screenshots: the browser's own tool. In Chrome, open DevTools, press
  `Ctrl`/`Cmd` + `Shift` + `P`, and run **Capture screenshot**.
- Video: OBS Studio, or the screen recorder built into your computer.
- Use a 1440 × 900 window at 100% zoom.

**Before saving, check** that no recovery phrase, secret key, terminal or real person's
details are visible.

**Where to keep them:** `docs/assets/pilot-demo/`. Create the folder with the first
capture. Keep videos over 10 MB out of git; attach them to the GitHub release instead.

**Names:** `<release>-<step>-<role>-<screen>.<png|mp4>`, in lower case with hyphens. For
example, `v1-2-0-02-buyer-create-trade.png`.

| Step | Role | Screen | What to show |
|---|---|---|---|
| 02 | buyer | `create-trade` | Loss ratio step |
| 02 | buyer | `review-trade` | Review step |
| 03 | buyer | `trade-funded` | Trade page, FUNDED |
| 04 | seller | `driver-manifest` | Filled-in driver form |
| 05 | buyer | `trade-disputed` | Trade page, DISPUTED |
| 06 | mediator | `dispute-list` | List of disputes |
| 06 | mediator | `resolve-dispute` | Mediator Panel |
| 07 | buyer | `help` | Help page |

When a new release's captures are added, delete the old ones.

---

## Part 4: Demo checklist

**The day before**

- [ ] Run the whole script once, including the path you will show.
- [ ] Re-run the seed.
- [ ] Record a backup video of the full demo.

**30 minutes before**

- [ ] Run the [staging smoke test](./staging-smoke-testing.md) against the demo backend:
      `STAGING_URL=http://localhost:4000 ./scripts/staging-admin-smoke-test.sh`
- [ ] `curl http://localhost:4000/health/ready` returns 200.
- [ ] Each browser profile is connected to the right wallet, on **Testnet**.
- [ ] The buyer has at least 100 of the trade token, and all three wallets have XLM for fees.
- [ ] Profile C can open `/mediator/disputes`.
- [ ] The operator's terminal has `CONTRACT_ID` and `invoke` set.
- [ ] A second trade has been created and funded in advance, as a fallback.

**Presenter roles**

| Role | Does |
|---|---|
| Presenter | Speaks and drives the browser |
| Operator | Runs the terminal commands and watches for errors |
| Note-taker | Writes down questions and feedback |

One person can present and operate, but should practise first.

**If something is slow or fails**

| After | Do this |
|---|---|
| 15 seconds | Keep talking, and refresh the page |
| 60 seconds | Switch to the trade you funded in advance |
| 2 minutes, or a second failure | Play the backup video from that step |

You can also use `demo_funded` and `demo_disputed` to show what a status looks like, but not
to sign anything.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| Mediator can't open `/mediator/disputes` (403) | Add the address to `ADMIN_STELLAR_PUBKEYS` and restart the backend |
| No resolve buttons in the Mediator Panel | Add the address to `NEXT_PUBLIC_MEDIATOR_WALLETS` and restart the frontend |
| "Missing NEXT_PUBLIC_CONTRACT_ID or NEXT_PUBLIC_RPC_URL" | Set both, and restart the frontend |
| "Dispute ID must be a numeric on-chain trade_id" | You opened a seeded dispute. Reload and open the live one |
| Resolving fails after signing | Check the mediator is registered on the contract (1.2) |
| The dispute isn't in the mediator's list | Click **Initiate Dispute** in the app first (step 5B) |
| Status doesn't change after a command | Check the command succeeded, then check the backend is running with the right contract ID |
| Seeded trades don't show for the buyer or seller | Set `DEMO_*_ADDRESS`, then re-run the seed |
| Unexpected pilot limit message | Lower the amount, unset `PILOT_MAX_TRADE_AMOUNT_USDC`, or turn off the `pilot_trade_cap` feature flag |
| Freighter shows the wrong network | Switch Freighter to **Testnet** in each profile |

---

## Dry run record

| Date | Release or commit | Path | Run by | Result |
|---|---|---|---|---|
| _Pending_ | | | | |
