# Mediator Recruitment and Training Guide

How to find, vet, train and onboard mediators for the pilot. Mediators decide how
escrowed money is split when a buyer and seller disagree.

The dispute rules come from [mediator-quorum.md](./mediator-quorum.md) and
[deadline-extension-caps.md](./deadline-extension-caps.md). If this guide disagrees
with them, they are right.

## 1. Candidate profile

Required:

- Practical knowledge of agricultural trade in the pilot region: crop quality,
  spoilage, transport, weighing.
- Fluent in the languages the participating cooperatives use.
- Able to explain a decision clearly in writing.
- Reliable internet access and a Stellar wallet they control.

Helpful: experience in arbitration, cooperative management or produce inspection.

### Impartiality

A candidate cannot mediate for the pilot if they are:

- a member, employee or officer of a participating cooperative or buyer;
- an owner, lender or supplier with money at stake in one; or
- close family of someone who is.

Past ties must be disclosed. For any single dispute, a mediator with a connection to
either party or the driver must step aside and tell the pilot lead. The contract
does not check for conflicts, so this relies on disclosure.

## 2. Vetting steps

1. **Application:** background, region, languages, and all ties to participants.
2. **Identity and references:** confirm identity and speak to two references, at
   least one from outside the participating cooperatives.
3. **Conflict check:** compare disclosed ties with the pilot participant list.
4. **Sample case:** the candidate reviews a practice dispute and writes a decision.
5. **Interview** with the pilot lead and a current mediator, if there is one.
6. **Decision** by the pilot lead, recorded with reasons.
7. **Agreement:** the candidate accepts the impartiality rules and commitments here.

Keep identity documents and reference notes out of the repository and GitHub issues.

## 3. Cohort size

The final number depends on the pilot scope (#361), which is not published yet.
Until then:

- Quorum needs one outcome to reach a weight of **3**, and mediators have weight
  **1** by default. So **at least 3** mediators must be free to vote and must agree.
- Recruit **5**, so that one can be away and another can step aside for a conflict.
- Without quorum, one mediator decides alone. Recruit at least 2 so there is always
  someone without a conflict.

## 4. Training

### Module 1: The trade and its evidence

- Walk through a trade using the [demo script](./pilot-demo-script.md).
- Learn what each record shows. On-chain events such as `ManifestSubmitted`,
  `EvidenceSubmitted` and `VideoProofSubmitted` are listed in
  [event-flow.md](./event-flow.md).
- Compare the evidence with the manifest: were the driver and shipment as described,
  and do the times make sense?
- The backend does not process manifest, evidence or video events from the chain, so
  a record can exist on-chain without appearing in the app. Ask an operator to check
  if something seems to be missing.

### Module 2: Resolving a dispute

1. Open `/mediator/disputes` and select the dispute.
2. Open the **Mediator Panel** and review the evidence and the agreed loss ratio.
3. Choose the seller's share. The rest goes back to the buyer.
4. Confirm and sign with your wallet. **A decision cannot be undone.**

A mediator can only choose the split. They cannot send money anywhere else.

### Module 3: Quorum votes

Quorum is **off by default**. When an admin turns it on, disputes at or above the
threshold need several mediators to agree.

| Setting | Default |
|---|---|
| Escrow value at which quorum applies (`value_threshold`) | 10,000,000,000 |
| Weight one outcome needs (`required_weight`) | 3 |
| Voting window, from the **first vote** (`vote_window_secs`) | 7 days |
| Weight that must have voted for the fallback (`fallback_min_weight`) | 2 |
| Mediator weight | 1, up to 10 |

- Weight counts per outcome. Three votes for three different splits reach nothing.
- Each mediator votes once and cannot change the vote.
- Every vote needs a rationale hash: write your reasons, store them, and submit the
  hash. Do not include personal details.
- If the window ends without quorum, a trade party or any mediator can trigger the
  fallback. The outcome with the most weight wins; in a tie, the one giving the
  seller **least** wins.

The mediator dashboard does not support quorum voting yet; it only shows the
single-mediator form. Votes must be submitted to the contract directly, with an
operator's help.

### Module 4: Deadline extensions

Mediators do not grant extensions; the buyer and seller both sign them. Know the
limits, because repeated extensions often come before a dispute:

- **3** extensions per trade by default (an admin can allow up to 12).
- **30 days** in total by default, from the original deadline (up to 365).

### Assessment

Before handling a real dispute, the trainee:

- [ ] resolves a practice dispute on testnet;
- [ ] writes a rationale that another mediator can follow;
- [ ] explains when quorum applies and what happens in a tie; and
- [ ] correctly identifies a conflict of interest in an example.

## 5. Commitments

These are **proposed** and take effect when the pilot lead confirms them with the
pilot scope (#361). No current document sets response times for mediators.

| Commitment | Target |
|---|---|
| Acknowledge a new dispute, or step aside | 2 business days |
| Decide, when ruling alone | 5 business days after acknowledging |
| Vote, when quorum applies | Within the 7-day voting window |
| Report a conflict found later | Same day |

- The two business-day targets use the follow-up and full-review times in
  [maintainer-response-sla.md](./governance/maintainer-response-sla.md), so someone
  in both roles has one set of numbers.
- The targets in [slo.md](./slo.md) measure the platform, not mediators. A slow
  decision does not count against them, but S3 (payout success) does count disputed
  trades as not released.
- Open disputes are checked at the weekly review in
  [pilot-telemetry-plan.md](./pilot-telemetry-plan.md#review-cadence). A missed
  target goes to the pilot lead, who can ask another mediator to take over.

## 6. Onboarding

`docs/pilot-onboarding.md` (#362) will cover account setup once written. Until then:

1. The mediator creates a wallet and shares only the **public** address.
2. The contract admin registers it with `add_mediator`, and sets a weight with
   `set_mediator_weight` only if it should differ from 1.
3. An operator gives the address dashboard access by adding it to
   `ADMIN_STELLAR_PUBKEYS` and restarting the backend. **This list also grants admin
   API access**, so confirm with the pilot lead first.
4. The mediator signs in, opens `/mediator/disputes`, and completes the assessment.

When a mediator leaves, call `remove_mediator`, remove the address from
`ADMIN_STELLAR_PUBKEYS`, restart the backend, and reassign their open disputes.

## Reviewer checklist

- [ ] Quorum numbers match [mediator-quorum.md](./mediator-quorum.md#configuration).
- [ ] Extension limits match [deadline-extension-caps.md](./deadline-extension-caps.md#the-caps).
- [ ] Nothing conflicts with [slo.md](./slo.md).
- [ ] This guide is linked from `docs/pilot-program-scope.md` (#361) and
      `docs/README.md` (#370) once they exist.
