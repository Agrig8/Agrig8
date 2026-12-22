# Documentation Index

Every document under `docs/`, grouped by topic. Add new documents here in the same
pull request that creates them.

## Reading paths

Short reading lists by role, in order.

### New backend contributor

1. [System architecture](./SYSTEM_ARCHITECTURE.md)
2. [Backend reliability layer](./backend.md)
3. [Data model relationships](./data-model-relationships.md)
4. [Getting started](./api/getting-started.md)
5. [API overview](./api/overview.md)
6. [Event flow](./event-flow.md)
7. [Logging levels](./logging-levels.md)
8. [Flaky tests policy](./flaky-tests-policy.md)

### Frontend or mobile contributor

1. [ADR-005](./adr/ADR-005-frontend-state-management.md)
2. [Getting started](./api/getting-started.md)
3. [Trades](./api/trades.md)
4. [Errors](./api/errors.md)
5. [Shared domain schemas](./shared-schemas.md)
6. [Analytics schema](./METRICS.md)

### Contract contributor

1. [Contract overview](./innov8_contract_overview.md)
2. [ADR-002](./adr/ADR-002-escrow-loss-sharing-model.md)
3. [Money-math invariants](./money-math-invariant-catalog.md)
4. [Contract error codes](./contract-error-codes.md)
5. [Contract event schema](./event-schema.md)
6. [Storage layout gate](./storage-layout-gate.md)
7. [Local contract deployment](./contract-deployment-local-network.md)

### Admin or operator

1. [Admin operations](./admin-operations.md)
2. [Admin](./api/admin.md)
3. [Admin key management](./admin-secret-management.md)
4. [Deployment](./runbooks/deployment.md)
5. [Rollback](./runbooks/rollback.md)
6. [Incident response](./runbooks/incident-response.md)
7. [SLOs and error budgets](./slo.md)
8. [Alert routing](./alert-routing-policy.md)

### Pilot operator

1. [Pilot demo script](./pilot-demo-script.md)
2. [Trust score data dictionary](./trust-score-data-dictionary.md)
3. [Mediator quorum](./mediator-quorum.md)
4. [Incident messages](./runbooks/incident-communication-templates.md)
5. [Incident response](./runbooks/incident-response.md)
6. [Pilot evaluation template](./governance/pilot-evaluation-template.md)

## Architecture and data

- [System architecture](./SYSTEM_ARCHITECTURE.md): Diagram of the backend subsystems, data flows and integrations.
- [Contract overview](./innov8_contract_overview.md): Escrow contract state rules for the agricultural supply chain.
- [Backend reliability layer](./backend.md): Reliability features built into the API.
- [Data model relationships](./data-model-relationships.md): Backend models, their fields and how they relate.
- [Database constraints](./database-constraint-inventory.md): Constraints and indexes defined by the Prisma schema.
- [Event flow](./event-flow.md): How on-chain contract events reach the backend.
- [Contract event schema](./event-schema.md): The single event schema and the clients generated from it.
- [Supply chain events](./supply_chain_event_schema.md): Standard event topics for produce tracking and payment release.
- [Shared domain schemas](./shared-schemas.md): Validation schemas shared by the backend and frontend.
- [Money-math invariants](./money-math-invariant-catalog.md): Every money-math rule the escrow contract enforces.
- [Storage layout gate](./storage-layout-gate.md): The check that keeps contract storage compatible across upgrades.
- [Mediator quorum](./mediator-quorum.md): Multi-mediator approval for high-value disputes.
- [Deadline extension caps](./deadline-extension-caps.md): Limits on how often a trade deadline can be extended.
- [Trust score data dictionary](./trust-score-data-dictionary.md): Inputs, formula and outputs of the trust score.
- [Analytics schema](./METRICS.md): Privacy-safe events sent by frontend analytics.
- [Contract issue notes](./ISSUES_DOCUMENTATION.md): Background on four escrow contract issues.

## ADRs

- [ADR-001](./adr/ADR-001-stellar-path-payment-architecture.md): Stellar path payment architecture.
- [ADR-002](./adr/ADR-002-escrow-loss-sharing-model.md): Escrow loss-sharing model.
- [ADR-003](./adr/ADR-003-offchain-vs-onchain-data-partitioning.md): What is stored on-chain and what is stored off-chain.
- [ADR-004](./adr/ADR-004-idempotency-and-retry-strategy.md): Idempotency and retry strategy.
- [ADR-005](./adr/ADR-005-frontend-state-management.md): Frontend state management.
- [ADR-006 (staged releases)](./adr/ADR-006-staged-releases-tranche-model.md): Tranche model for staged releases.
- [ADR-006 (vaults)](./adr/ADR-006-vaults-and-savings-goals-design.md): Design of vaults and savings goals.
- [ADR template](./adr/TEMPLATE.md): Starting point for a new ADR.
- [ADR review checklist](./adr/REVIEW_CHECKLIST.md): What to check when opening or reviewing an ADR.

## API

- [Getting started](./api/getting-started.md): Curl walkthrough against the seeded local stack.
- [API overview](./api/overview.md): Authentication, rate limits, pagination and idempotency.
- [Trades](./api/trades.md): Trade lifecycle endpoints.
- [Errors](./api/errors.md): Error shapes and the error code catalog.
- [Stellar proxy](./api/stellar.md): Endpoints that proxy the Stellar network.
- [Reputation](./api/reputation.md): Trust score and reputation history endpoints.
- [Savings and goals](./api/savings-goals.md): Savings vault and goal endpoints.
- [Admin](./api/admin.md): Admin-only endpoints.
- [API versioning](./api-versioning.md): The versioned lane and how routes are deprecated.
- [Contract error codes](./contract-error-codes.md): Structured errors raised by the escrow contract.

## Admin operations

- [Admin operations](./admin-operations.md): How protected admin routes are authorised and used.
- [Admin route guide](./admin-route-contribution-guide.md): How to add or change an admin route.
- [Admin endpoint checklist](./admin-endpoint-security-checklist.md): Required security review for any admin route.
- [Admin network isolation](./admin-network-isolation.md): How admin endpoints are kept off the public network.
- [Admin session binding](./admin-session-device-binding.md): Tying admin sessions to a device.
- [Admin key management](./admin-secret-management.md): How the admin signing key is provisioned and used.
- [Admin key rotation](./admin-secret-rotation.md): Rotating the admin signing key without downtime.
- [Admin transaction alerts](./admin-tx-failure-alerting.md): Alerts for failed admin contract transactions.
- [Admin CI policy](./admin-ci-policy.md): Required regression tests for admin changes.
- [Admin clawback](./admin_clawback_function.md): Specification of the emergency clawback function.
- [Clawback CLI](./cli-clawback.md): Running a clawback from the command line.

## Infrastructure and observability

- [Environment variables](./env-reference.md): Every environment variable, by stack.
- [Environment validation](./env-validation.md): How the backend checks its configuration at startup.
- [Docker profiles](./docker-profiles.md): Compose profiles for each environment.
- [Local contract deployment](./contract-deployment-local-network.md): Deploying the contract to a local Stellar network.
- [Graceful shutdown](./graceful-shutdown.md): What the backend does when it is told to stop.
- [Redis resilience](./redis-resilience.md): How each Redis consumer behaves during an outage.
- [Query performance](./query-performance-review.md): Finding and fixing slow database queries.
- [Migration rollback playbook](./migration-rollback-playbook.md): Applying migrations safely and rolling them back.
- [Logging levels](./logging-levels.md): Which log level to use and when.
- [Golden signals dashboard](./dashboards.md): The Grafana dashboard stored as code.
- [SLOs and error budgets](./slo.md): Reliability targets and the policy behind them.
- [SLO review log](./slo-review-log.md): Record of SLO reviews and changes.
- [Alert routing](./alert-routing-policy.md): How alerts are classified, routed and deduplicated.
- [Alert review log](./alert-review-log.md): Record of monthly alert reviews.

## Governance

- [Issue labels](./governance/label-policy.md): Labels used to triage issues.
- [Good first issue rubric](./governance/good-first-issue-rubric.md): When an issue suits a newcomer.
- [Maintainer response times](./governance/maintainer-response-sla.md): How quickly maintainers aim to respond.
- [PR review ownership](./governance/pr-review-ownership.md): Who reviews each part of the repository.
- [Branch protection](./branch-protection-policy.md): Checks that must pass before merging.
- [Deprecation policy](./DEPRECATION_POLICY.md): How APIs, events and configuration are retired.
- [Timelock policy](./TIMELOCK_POLICY.md): Mandatory delay before privileged contract operations.

## Pilots

- [Pilot demo script](./pilot-demo-script.md): Step-by-step demo for pilot users and partners.
- [Pilot evaluation template](./governance/pilot-evaluation-template.md): Cohort report and Phase 4 closure checklist.
- [Pilot evaluation example](./releases/2026-12-22-pilot-evaluation-example.md): The template filled in from demo data.

## Runbooks and incidents

- [Incident response](./runbooks/incident-response.md): Severity levels, response steps and escalation.
- [Incident messages](./runbooks/incident-communication-templates.md): Ready-to-send messages for pilot users.
- [Deployment](./runbooks/deployment.md): Deploying each part of the system.
- [Rollback](./runbooks/rollback.md): Undoing a bad deploy.
- [Database migration](./runbooks/database-migration.md): Short checklist for running a migration.
- [Emergency clawback](./runbooks/emergency-clawback.md): Recovering funds in an emergency.
- [SLO burn](./runbooks/slo-burn.md): Responding to an error-budget alert.
- [Redis maintenance](./runbooks/redis-maintenance.md): Maintaining Redis without risking double payouts.
- [IPFS key rotation](./runbooks/ipfs-pinning-credential-rotation.md): Rotating the Pinata API key.
- [Nightly E2E tests](./runbooks/nightly-e2e-lifecycle.md): Responding to a failed nightly lifecycle run.
- [Escrow-drain exercise](./runbooks/tabletop-exercise-escrow-drain.md): Practice run of a simulated escrow drain.
- [Postmortem template](./runbooks/postmortem-template.md): Starting point for an incident postmortem.
- [Postmortem archive](./postmortems/README.md): Published postmortems.

## Releases

- [Release note template](./releases/release-note-template.md): Starting point for a release note.
- [Admin clawback release](./releases/2026-08-28-admin-clawback.md): Release note for the admin clawback feature.
- [Changelog automation](./changelog-automation.md): How changelog entries are drafted and reviewed.
- [Software bill of materials](./sbom.md): The SBOM generated for each release.

## Security

- [Threat model](./threat-model.md): Threats to the escrow and dispute system.
- [Threat model checklist](./threat-model-review-checklist.md): Steps for each threat model review.
- [Secrets policy](./secrets-policy.md): Preventing and handling exposed secrets.
- [Secret scan allowlist](./secret-scan-allowlist-review.md): Adding and retiring scanner exceptions.
- [PII encryption](./pii-encryption.md): How personal data is encrypted at rest.
- [Security scanning](./security-scanning.md): Automated dependency scanning.
- [Vulnerability triage](./dependency-vulnerability-triage.md): Triaging vulnerable dependencies.

## Testing

- [Access control tests](./access_control_tests.md): Tests for admin-only contract calls.
- [Flaky tests policy](./flaky-tests-policy.md): Finding, quarantining and retrying flaky tests.
- [Mutation testing](./mutation-testing-baseline.md): Mutation testing baseline for money math.
- [Staging smoke tests](./staging-smoke-testing.md): Smoke tests for admin routes in staging.
- [Synthetic probes](./synthetic-probes-policy.md): Hourly automated run of the escrow journey in staging.
