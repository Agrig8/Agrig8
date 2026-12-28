# Maintainer Onboarding and Rotation Runbook

How to give a new maintainer access, hand over ownership and secrets, and remove
access when someone leaves.

Open a GitHub issue for each onboarding or offboarding, copy in the relevant
checklist, and record who did each step and when. **Never put secret values in it.**

## 1. Before you start

- A governance maintainer approves the change and the
  [review team](pr-review-ownership.md#ownership-by-path) the person will join.
- Steps marked **(admin)** need repository admin rights; **(owner)** steps need an
  `Agrig8` organization owner.
- Give the least access that covers the role. Most maintainers need **Write** or
  **Maintain**, not **Admin**.

## 2. Granting access

- [ ] Confirm two-factor authentication is on: organization **People** page (owner).
- [ ] Add the person to their team: organization **Teams** (owner).
- [ ] Check the team's role: repository **Settings → Collaborators and teams** (admin).
- [ ] **Branch protection.** Only repository admins can edit **Settings → Branches**.
      If the role includes this, walk through
      [branch-protection-policy.md](../branch-protection-policy.md) for `main` and
      `develop`, run its verification checklist, and add a line to its log.
- [ ] **Workflow approval.** Check who may approve runs from outside contributors in
      **Settings → Actions → General**. Workflow changes need a second infra
      maintainer.
- [ ] **Environment approval.** If they will approve staging runs, add them under
      **Settings → Environments → staging → Required reviewers** (admin). It is used
      by `.github/workflows/staging-signing-key-rotation.yml`.
- [ ] **Admin API**, only if needed: add their wallet's public address to
      `ADMIN_STELLAR_PUBKEYS` and restart the backend.
- [ ] Have them install the secret-scanning hook: `./scripts/install-git-hooks.sh`.
- [ ] Have them read [SECURITY.md](../../SECURITY.md),
      [secrets-policy.md](../secrets-policy.md) and
      [incident-response.md](../runbooks/incident-response.md).

## 3. Transferring required-check ownership

A required check belongs to the team that owns the code it tests, as set out in
[pr-review-ownership.md](pr-review-ownership.md).

| Required check | Defined in | Owning team |
|---|---|---|
| `Frontend Required Gate` | `.github/workflows/ci.yml` | Frontend maintainers |
| `Backend Required Gate` | `.github/workflows/ci.yml` | Backend maintainers |
| `Contracts Required Gate` | `.github/workflows/ci.yml` | Contract maintainers |

Infra maintainers review changes to the workflow file itself.

- [ ] The outgoing owner lists open failures, flaky tests and pending changes for
      their check in the handover issue.
- [ ] The incoming owner reviews one recent passing run and one failing run.
- [ ] Update [`.github/CODEOWNERS`](../../.github/CODEOWNERS) and
      `pr-review-ownership.md` in the same pull request if a team changes.
- [ ] Confirm the check names in **Settings → Branches** still match `ci.yml`. A
      renamed check blocks every merge.

CODEOWNERS currently lists placeholder teams. Code-owner review cannot be enforced
until they exist in the organization.

## 4. Handing over secrets

The inventory, owners and maximum ages are in
[secrets-policy.md section 8](../secrets-policy.md#8-secrets-inventory--automated-rotation-schedule).
Hand over **responsibility**, not values: the new owner rotates the secret and
stores the new value themselves.

- [ ] List the secrets that move, using the inventory.
- [ ] Give the new owner access to where each one is stored: the Kubernetes secret,
      **Settings → Secrets and variables → Actions**, or the Supabase or Pinata
      dashboard.
- [ ] Rotate each secret using its procedure:
  - `ADMIN_SECRET_KEY`: [admin-secret-rotation.md](../admin-secret-rotation.md)
  - `PINATA_JWT`: [ipfs-pinning-credential-rotation.md](../runbooks/ipfs-pinning-credential-rotation.md)
  - all others: [secrets-policy.md](../secrets-policy.md)
- [ ] Update the owner in the `secrets-policy.md` inventory **and** in
      [`secrets-rotation-status.json`](../../backend/scripts/secrets-rotation-status.json),
      and set `lastRotated`.
- [ ] Run `./scripts/verify-secrets-rotation.sh`.

### Automated rotation workflows

| Workflow | What it does | At handover |
|---|---|---|
| [`secrets-rotation-reminder.yml`](../../.github/workflows/secrets-rotation-reminder.yml) | Every Monday at 08:00 UTC, checks secret ages and opens an issue for any due within 14 days | It assigns the issue to the `owner` in `secrets-rotation-status.json`, so an outdated owner means the reminder goes to the wrong person |
| [`staging-signing-key-rotation.yml`](../../.github/workflows/staging-signing-key-rotation.yml) | Rotates `STAGING_SIGNING_KEY` on the first day of each quarter at 02:00 UTC | It uses `GH_ROTATION_TOKEN`, a personal access token, and `STAGING_ADMIN_JWT`. Replace both if they belong to the person leaving, or rotation will fail |

After replacing either one, run the signing-key workflow by hand from the
**Actions** tab. A run with `dry_run` on does not test the tokens; only a real
rotation does.

## 5. Offboarding

For a planned departure, finish sections 3 and 4 first. If an account may be
compromised, or the departure is not friendly, do the steps marked **(first)**
immediately and handle it as a
[security incident](../runbooks/incident-response.md).

### Remove access

- [ ] **(first)** Remove the person from the organization or its teams, and from
      **Settings → Collaborators and teams** (owner).
- [ ] **(first)** Remove their address from `ADMIN_STELLAR_PUBKEYS` and restart the
      backend.
- [ ] **(first)** Remove their access to Kubernetes, Supabase, Pinata and any cloud
      or monitoring accounts.
- [ ] Remove them from **Settings → Environments → staging → Required reviewers**.
- [ ] Remove or replace their entries in `.github/CODEOWNERS`. If a team would be
      left empty, assign a new owner in the same pull request.
- [ ] Check **Settings → Deploy keys** and **Settings → Webhooks** for anything they
      added.

### Revoke credentials

- [ ] **(first)** Rotate `ADMIN_SECRET_KEY` if they could read it.
      `secrets-policy.md` requires this at offboarding, whatever its age.
- [ ] Rotate every other secret they could read, not only those they owned.
- [ ] Revoke `GH_ROTATION_TOKEN` and `STAGING_ADMIN_JWT` if they created them.
- [ ] If they held an on-chain role, have the contract admin remove or transfer it.
- [ ] Update `lastRotated` and `owner` in `secrets-rotation-status.json`, then run
      `./scripts/verify-secrets-rotation.sh`.

### Review their recent actions

Cover at least the last 30 days, or longer if there is any concern:

- [ ] GitHub: organization **Settings → Audit log**, filtered by `actor:<username>`
      (owner). Look for changes to branch protection, secrets, permissions and
      webhooks.
- [ ] Application: `GET /admin/audit`, checking entries with their `actorAddress`
      ([admin API](../api/admin.md#admin-action-audit-history)).
- [ ] Repository: their merged changes to `.github/`, `infra/` and
      `contracts/amana_escrow/src/`.
- [ ] Record the outcome in the offboarding issue. Report anything suspicious
      through [SECURITY.md](../../SECURITY.md), not in a public issue.

## 6. Rotation cadence and coverage

- Review team membership every quarter, with the ownership review in
  [pr-review-ownership.md](pr-review-ownership.md#keeping-ownership-current).
- For a planned rotation, overlap the outgoing and incoming maintainers for two
  weeks where possible.
- The targets in [maintainer-response-sla.md](maintainer-response-sla.md) **do not
  pause during a rotation**. Before someone leaves, name in the handover issue who
  covers:
  - security reports (1 business day to acknowledge);
  - first response on issues and pull requests (3 business days); and
  - paths that need two reviewers: contracts, admin routes and workflows.
- If nobody can cover one of these, say so in the handover issue, with an end date,
  and tell the repository owner.

## Related

- [Maintainer response SLA](maintainer-response-sla.md)
- [Pull request review ownership](pr-review-ownership.md)
- [Branch protection policy](../branch-protection-policy.md)
- [Secrets policy](../secrets-policy.md)
