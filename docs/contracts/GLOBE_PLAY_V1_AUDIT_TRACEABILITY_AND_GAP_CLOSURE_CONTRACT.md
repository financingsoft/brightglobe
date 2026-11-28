# Globe Play V1 — Audit-to-Contract Traceability & Gap Closure Contract

**Status:** Proposed execution and acceptance supplement · review required  
**Revision:** 1.0 · 2026-11-29  
**Repository:** financingsoft/brightglobe  
**Authority:** The Marketplace Implementation Plan remains the sole scope, sequencing and acceptance authority. This document does not override it or authorize runtime changes.

## 1. Purpose

This contract closes the traceability gap between audited source code and the existing Globe Play V1 contracts. It consolidates findings from the repository/source audits and the current contract amendments so that every in-scope capability has an explicit owner contract, implementation surface, test obligation and release proof.

A capability is not complete because:
- a contract mentions it;
- a schema/table or route stub exists;
- a UI page renders;
- a test directly mutates database rows into a target state;
- a CI workflow passes; or
- a feature works locally without Staging evidence.

Every finding MUST be labelled independently as:
1. **Contracted** — an authoritative contract defines the behavior and acceptance criteria.
2. **Implemented** — runtime code exists and is wired into the real request/event path.
3. **Tested** — automated tests exercise the actual service/API boundary and negative paths.
4. **Staging-verified** — the deployed isolated Staging topology proves the behavior.
5. **Accepted** — named product/security/operations owners accept the evidence.

These states must never be collapsed into a single “done” checkbox.

## 2. Contract precedence and scope

1. `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` is the only V1 delivery, priority and acceptance authority.
2. `docs/PLAY_MARKETPLACE_MASTER_CONTRACT.md` governs product and engineering invariants.
3. Existing domain contracts own detailed behavior: data/schema, developer platform, submission/release, security/trust, public read/projection, discovery/route policy, analytics, admin operations, privacy and operations.
4. `docs/contracts/GLOBE_PLAY_P0_GAP_REMEDIATION_EXECUTION_CONTRACT.md` (PR #76), `docs/contracts/GLOBE_PLAY_V1_CROSS_CONTRACT_RECONCILIATION.md` (PR #77), the submission/lifecycle/admin amendments (PR #78), and public listing/distribution amendment (PR #79) are supporting proposals until reviewed and merged.
5. This document is a traceability and gap-closure supplement. It does not silently promote P1/P2 capabilities into P0 or change the V1 exclusions.

V1 exclusions remain: paid checkout, subscriptions, seller payouts, ads, BD/BG incentives, a marketplace-owned token ledger, unrestricted on-chain transfer, advanced personalization and a dedicated search cluster. Existing Payload core and Better Auth core remain unmodified; official integration boundaries apply.

## 3. Evidence rules

For each row in the register below, the implementation owner MUST attach:
- exact contract section and decision reference;
- source path(s), service/route/worker binding and schema/migration identifier;
- API/OpenAPI request and response contract;
- authorization principal, object/tenant scope and negative test;
- cache classification, cache key, invalidation trigger and privacy classification;
- locale, SEO, accessibility and responsive behavior where user-facing;
- unit, integration, contract, E2E and security test identifiers;
- Staging environment, deployment revision, test timestamp and sanitized evidence;
- rollback/recovery and operational owner where stateful or security-critical.

Unknown evidence is recorded as **Not found in inspected paths** or **Staging proof required**, never as proof of absence across the entire system. Source audits must name the exact inspected path and commit.

## 4. Consolidated audit register

### 4.1 Findings already recorded in supporting contracts

| ID | Audited capability / gap | Current evidence and contract owner | Required closure evidence |
|---|---|---|---|
| G-01 | Immutable localized listing submission snapshots and submission commands | Developer API/schema and listing-submission decisions; PR #76 | Per-locale immutable snapshot, submit API, duplicate/idempotency and revision immutability tests |
| G-02 | Staff identity, capabilities and reviewer separation | Admin Operations; PR #76/#78 | Staff membership/capability source, server-side authorization and separation-of-duties negative tests |
| G-03 | Review queues, decisions, assignment, SLA, appeals and evidence access | Admin Operations; PR #76/#78 | Real queue services and case history, restricted evidence access audit, appeal lifecycle E2E |
| G-04 | Listing state vocabulary and lifecycle ownership mismatch | Source schema, Lifecycle contract; PR #76/#77/#78 | One approved state machine, transition table, migration compatibility and invalid-transition tests |
| G-05 | Private upload quarantine, file validation and malware scanning | Security/Trust + Lifecycle; PR #76 | Upload-to-quarantine flow, scanner identity/callback verification, malicious/timeout/error test cases |
| G-06 | Release orchestration and approval gates | Lifecycle; PR #76/#77 | Release service, expected-state/version checks, rollout/pause/halt/withdraw/rollback E2E |
| G-07 | Transactional outbox, idempotent projection and event ownership | Projection + Lifecycle; PR #76/#77 | Source mutation and outbox atomicity, retry/replay/order tests, real Neon adapter and consumer proof |
| G-08 | Download authorization and immediate revocation | Security/Trust + Public Read; PR #76/#79 | Live authorization service, short-lived grants, revoke/takedown test, no permanent hosted artifact URL |
| G-09 | Public catalogue/search/discovery and PC/mobile web parity | Master/Discovery/Route Policy + PR #75/#76 | Real API-backed routes, mobile interaction parity, route-manifest and browser E2E proof |
| G-10 | Platform declaration versus actual artifact-format support | Data/Lifecycle + PR #76/#77 | Per-platform distribution capability matrix; reject unsupported artifact combinations |
| G-11 | Consistent BCP-47 locale normalization | Developer API/Data + PR #76/#77 | Shared parser, underscore/hyphen normalization tests, fallback and hreflang checks |
| G-12 | Public privacy/content disclosures, scoped trust signals, region/platform selection, version history, SSR failure mapping and review pagination | Public Read API; PR #79 | API schema, public projection, accessible UI, pagination and 404-vs-503 tests |

These rows are not declared implemented. The cited PRs are proposals until merged, and a merged contract still requires runtime and Staging evidence.

### 4.2 Additional end-to-end gaps that must be explicitly verified

The following rows are **audit obligations**. They are not claims that the feature is absent from every repository path. The owner must inspect the named domain and either attach existing contract/code evidence or add a domain-contract amendment before implementation.

| ID | Capability requiring contract-level closure | Minimum behavior that must be specified | Primary contract owner |
|---|---|---|---|
| G-13 | Publisher organization invariants | Exactly one active owner; prevent last-owner removal; transfer is atomic, dual-confirmed where appropriate, auditable and notification-backed; invitations expire, are single-use and hashed at rest | Developer Platform + Data |
| G-14 | Invitation and membership abuse controls | Token entropy/hash/expiry/replay prevention, resend/revoke, rate limits, email delivery retry/dead-letter handling, idempotency, role-change audit and cross-tenant denial | Developer Platform + Security |
| G-15 | Publisher suspension and trust revocation propagation | Define effects on app visibility, new submissions, release promotion, hosted downloads, team access, public trust projection, caches and appeals; distinguish publisher identity verification from app/IP rights | Security & Trust + Lifecycle + Projection |
| G-16 | App ownership transfer and slug/identity continuity | Eligibility, old/new owner approval, package signer continuity, outstanding submissions/releases, analytics/library continuity, redirect/canonical/sitemap invalidation and audit history | Developer Platform + Lifecycle + Public Read |
| G-17 | User privacy lifecycle | Account/data export, deletion request, identity unlinking, retention schedule, lawful exceptions/legal hold, pseudonymization of public reviews, backups expiry and processor/subprocessor responsibilities | Privacy + Data + Admin |
| G-18 | Data retention and evidence lifecycle | Separate retention classes for security evidence, scan reports, support cases, audit logs, analytics events, uploads, rejected artifacts and user content; legal hold and verified purge jobs | Privacy + Security + Operations |
| G-19 | Artifact download protocol robustness | Authorization before URL issuance, short expiry, object binding, range/resume, checksum verification, retry behavior, abuse throttling, CDN cache rules, hotlink prevention and revocation semantics | Security & Trust + Distribution |
| G-20 | Artifact and media storage lifecycle | Quarantine/approved/rejected separation, immutable object version and digest, lifecycle/expiry, orphan cleanup, malware re-scan, restore evidence, no accidental public bucket exposure | Data + Security + Operations |
| G-21 | API compatibility and client evolution | Versioning/deprecation policy, additive vs breaking change rules, schema compatibility checks, error envelope, pagination contract, idempotency, request IDs and consumer contract tests | API Platform + Developer |
| G-22 | Authentication/session and privileged action assurance | Better Auth official integration boundary, session revocation, MFA/step-up for sensitive staff actions where required, CSRF/CORS/origin policy, service identity and no trust in client-supplied roles | Identity + Security |
| G-23 | Rate limiting and abuse protection | Per-route and per-principal quotas, anonymous vs authenticated limits, upload/download/search/review/invitation protection, bot controls, retry-after semantics and alert thresholds | Security + Operations |
| G-24 | Locale negotiation and content fallback | URL locale precedence, Accept-Language behavior, default locale, missing translation labeling, fallback chains, canonical/hreflang, localized slug policy, RTL readiness and locale-specific date/number formatting | Product + Public Web |
| G-25 | Accessibility and responsive parity | Keyboard and screen-reader flows, semantic labels, focus management, contrast, reduced motion, touch targets, zoom/reflow and equivalent PC/mobile task completion | UX + Public Web |
| G-26 | Operational SLO and incident management | Service-level indicators/objectives for public reads, developer writes, uploads, scans and downloads; alert ownership, severity, escalation, status communication, incident timeline and postmortem | Operations |
| G-27 | Backup, restore and disaster recovery | RPO/RTO targets, Neon backup/PITR assumptions, R2 artifact recovery, config/secret recovery, restore drills, projection rebuild and proof that restored state preserves authorization/takedown correctness | Operations + Data + Security |
| G-28 | Queue and scheduled-job reliability | Retry/backoff, bounded attempts, dead-letter handling, replay authorization, poison-message isolation, duplicate delivery, ordering/version checks, backlog alerts and replay audit | Platform + Operations |
| G-29 | Observability and privacy-safe telemetry | Structured logs, traces, correlation IDs, redaction, metric cardinality controls, no secrets/PII in logs, audit-vs-telemetry separation and retention | Operations + Privacy |
| G-30 | Admin break-glass and emergency recovery | Time-bound access, reason/ticket, independent approval where feasible, session recording or action trail, alerting, automatic expiry and retrospective review | Admin + Security |
| G-31 | Search/catalogue quality and failure behavior | Query normalization, locale-aware matching, filters/sort semantics, empty/error states, abusive query limits, index freshness, deterministic pagination and graceful degraded mode | Discovery |
| G-32 | Review integrity and user-generated content | One review per policy-defined subject/version, edit history, helpful-vote dedupe, report reasons, manipulation detection, affiliation disclosure, author privacy, moderation and appeals | Reviews + Admin |
| G-33 | Notification delivery and user preferences | Verified recipient routing, consent/preferences, transactional vs marketing classification, dedupe, retry/dead-letter, unsubscribe, locale templates and delivery audit | Notifications + Privacy |
| G-34 | Analytics integrity and metric definitions | Event source of truth, event version, dedupe key, bot filtering, attribution window, download-start vs completion vs verified install, retention and export permissions | Analytics + Privacy |
| G-35 | Legal distribution and IP authorization | Rights-holder authorization scope, territory, platform, package/app, term/expiry, renewal/revocation, evidence access, takedown and appeal; do not infer distribution rights from publisher verification | Trust + Legal Operations |
| G-36 | Public SEO and route completeness | Dynamic sitemap eligibility, robots/noindex, canonical/hreflang, structured data parity with visible content, pagination indexing, redirects, 404/410/503 distinction and crawl budget safeguards | Discovery + Public Read |
| G-37 | Staging-to-production release governance | Environment separation, migration approval, secret/config promotion, artifact provenance, canary/rollback, compatibility checks, release freeze and explicit production authorization | Release Engineering |
| G-38 | Dependency and supply-chain security | Lockfile integrity, dependency update policy, SBOM/provenance, vulnerability triage, build isolation, signing of release artifacts and reproducible build evidence where feasible | Security + Release |
| G-39 | Third-party integration boundaries | Provider selection criteria, data-processing/security review, outage/degradation behavior, credential rotation, least privilege, exit/export strategy and no unapproved paid service | Architecture + Security |
| G-40 | Cost and capacity guardrails | Public cache hit/origin query targets, queue/storage growth budgets, upload/download egress, scanner cost, Neon compute behavior, alert thresholds and load-test evidence; no guaranteed zero-cost claims | Operations + Architecture |

### 4.3 Public Web and developer-console route completeness

The following source findings were recorded in the prior audit and must be included in the traceability matrix, with current route/API evidence refreshed before implementation:

- Search page currently renders a GET form but the inspected page did not consume search parameters or call a search API.
- Public API/OpenAPI inspected at the time exposed app detail and reviews but did not expose the full catalogue/search/categories/category-apps/publisher-profile/version-history/collections surface.
- Category landing content was hard-coded and category detail navigation/API coverage was not demonstrated.
- App detail linked to a publisher profile route not found in the inspected route tree.
- Sitemap inspected at the time contained locale roots and category roots only; dynamic published app, publisher and collection entries were not demonstrated.
- Review list consumed the first page only and did not expose cursor pagination.
- Mobile navigation hid some desktop controls; same responsive route did not prove equivalent mobile task completion.
- Detail-page distribution selection chose the first eligible-looking link rather than an explicit platform/device/region selection.
- API helper collapsed several upstream/configuration/schema errors into a not-found-like null result.

Required route families and states must be explicitly inventoried in the route policy manifest and mapped to API contracts:
1. Home/discovery landing.
2. Search results, filters, sort, no-result and degraded states.
3. Category index and category detail.
4. Editorial collections and collection detail.
5. Publisher public profile.
6. App/game detail, complete version history and reviews.
7. Developer console: organization, membership, invitations, app workspace, localization, submission status, artifacts, releases, analytics and support.
8. Admin console: queues, case detail, evidence, decisions, appeals, audit and break-glass.
9. Account/privacy surfaces required by the master contract.

Do not create placeholder routes that imply unsupported behavior. Every route must declare authentication, authorization, cacheability, indexability, locale behavior, API dependencies, empty/error/loading states and mobile acceptance.

## 5. Canonical capability lifecycle and domain boundaries

The implementation MUST keep the following aggregates and decisions separate:

- **Publisher organization:** legal/business identity, membership and verification.
- **App identity:** stable app record, owner and public lifecycle.
- **Listing revision:** immutable localized marketing/content snapshot.
- **Submission/review case:** review workflow, assignment, decisions, reason codes and appeals.
- **Artifact:** uploaded binary, digest, signer, provenance, scan and security approval.
- **Release:** version/build, track, rollout, approval, activation, pause, withdrawal and rollback.
- **Distribution source:** external store, verified developer link or Globe-hosted authorized artifact.
- **Public projection:** sanitized, rebuildable read model of approved/published facts.
- **Download authorization:** synchronous authorization decision independent of projection/cache freshness.
- **Review/report:** user-generated content and moderation lifecycle.
- **Analytics event:** versioned, privacy-minimized event, not an authoritative substitute for business state.

No single generic `status` field may represent multiple aggregates. Cross-aggregate transitions must be explicit, version-checked, idempotent and auditable.

## 6. Required end-to-end invariants

### 6.1 Identity, tenant and authorization
- Every developer-owned object is authorized server-side against canonical identity and active organization membership.
- Client-provided organization IDs, roles, owner flags or staff claims are never trusted without server-side resolution.
- Cross-tenant read/write tests are required for every object-bearing route.
- Ownership transfer, last-owner protection, invitation replay and membership revocation are transactional and auditable.
- Public anonymous endpoints expose only approved projection data.

### 6.2 Submission, review and release
- A submitted listing snapshot is immutable; each locale has a separately identified revision and review outcome.
- A published locale remains public while a newer revision is pending, unless an explicit safety action suspends it.
- Listing approval does not approve a binary; scanner success does not approve a release; publisher verification does not prove IP rights.
- Every transition checks expected state/version and an idempotency key.
- Rejection and changes-requested decisions include a policy reason and appeal path.
- Emergency paths preserve security checks and require retrospective review.

### 6.3 Distribution and revocation
- A download is authorized against current app, publisher, artifact, release, region, platform and policy state at issuance time.
- Hosted artifact URLs are short-lived, object-scoped and non-public by default.
- Takedown/suspension revokes new authorization immediately; cache purge is not the security boundary.
- External store/developer links are validated, typed and clearly distinguished from Globe-hosted files.
- Download click, redirect, authorization, transfer completion and verified install are distinct events.

### 6.4 Public projection and cache
- Source mutation and outbox record are atomic.
- Consumers are idempotent, version-aware and replayable.
- Projection contains only approved public fields and is rebuildable from authoritative records.
- Projection update precedes targeted cache invalidation.
- No shared cache for authenticated, personalized, draft, pending, quarantined, moderation-only or permission-dependent responses.
- Staging proves cache HIT/BYPASS, cache-key isolation, invalidation, cold-cache behavior and origin/Neon query counts.
- A stale public card must never authorize access to an artifact.

### 6.5 Privacy, retention and audit
- Data minimization and retention are defined per data class and purpose.
- User deletion/export requests have an auditable workflow and documented legal/operational exceptions.
- Backups, replicas, queues, logs and derived projections are included in retention/deletion design.
- Security evidence and audit history are protected against ordinary operator mutation.
- Logs and analytics never contain secrets, raw invitation tokens or unnecessary personal data.

## 7. API, schema and compatibility requirements

Every endpoint must define:
- method/path/version, authentication and authorization policy;
- request schema, response schema, standard error codes and request/correlation ID;
- pagination, sorting, filtering and locale behavior;
- idempotency and concurrency semantics for writes;
- rate limits and abuse response;
- cache policy and invalidation ownership;
- OpenAPI source/generation and backward-compatibility policy.

Every schema change must define:
- owning aggregate and tenant boundary;
- FK to canonical identity, uniqueness and check constraints;
- nullability/defaults and enum/state ownership;
- indexes and expected query path;
- retention/deletion behavior;
- migration forward/rollback plan and data backfill;
- Staging rehearsal evidence.

Do not execute draft SQL/migrations solely because this contract names a required field or state. Product, Security and Database owners must approve the canonical model and migration plan first.

## 8. Test and acceptance matrix

Each capability must have, as applicable:

| Test layer | Mandatory proof |
|---|---|
| Unit | Domain rules, validators, state transitions, locale parsing, policy decisions |
| Service integration | Real service transaction, database constraints, idempotency and rollback |
| API contract | OpenAPI/schema conformance, error envelope, auth and compatibility |
| Security | Cross-tenant denial, privilege escalation, replay, SSRF/upload abuse, URL expiry/revocation, evidence isolation |
| Worker/Queue | Retry, duplicate, out-of-order, poison message, replay and dead-letter |
| Web E2E | PC and mobile completion, keyboard/accessibility, empty/error/degraded states |
| SEO | Initial HTML, canonical/hreflang, sitemap, robots, structured data and status-code correctness |
| Performance | Cold/warm cache, concurrent miss, p95/p99, origin query count and upload/download throughput |
| Recovery | Backup restore, projection rebuild, queue replay and emergency takedown after restore |
| Staging acceptance | Real isolated Worker/Neon/R2/Queue bindings, end-to-end evidence and rollback rehearsal |

Tests that directly update database rows into approved/published states are fixture/setup tests only. They do not prove the real review/release workflow.

## 9. Observability, SLO and operations

Before V1 acceptance, Operations must approve:
- SLI/SLO and error-budget definitions for public reads, developer writes, review queues, artifact scanning and downloads;
- alert thresholds, owner, escalation path and after-hours responsibility;
- structured logs, traces and request IDs with secret/PII redaction;
- Queue age/dead-letter, scan backlog, upload failure, download denial and cache-origin metrics;
- incident severity, containment, communications, evidence preservation and postmortem;
- RPO/RTO, restore runbook, scheduled restore drill and projection rebuild;
- cost/capacity budgets for Neon compute, R2 storage/egress, CDN, Queue and scanning.

SLO values, RPO/RTO and thresholds must be proposed with workload assumptions and explicitly approved; this contract does not invent numerical targets.

## 10. Mature-code reuse gate

Reuse is permitted only after a candidate is evaluated for:
- license and attribution;
- security posture and maintenance activity;
- framework/runtime/database compatibility;
- tenancy, identity and permission fit;
- API/data model fit and migration cost;
- accessibility, localization and mobile support;
- upgrade path, extension points and lock-in;
- test quality and operational burden.

Reuse candidates remain advisory until approved. Do not import code or dependencies, deploy third-party services, or change the Payload/Better Auth core boundary without review.

## 11. Required contract-to-source traceability artifact

Before Round 4 runtime implementation begins, create and maintain a machine-readable traceability register (JSON or YAML) with one record per capability:

`capability_id`, `priority`, `contract_path`, `contract_section`, `decision_id`, `source_paths`, `schema_objects`, `api_operations`, `route_ids`, `auth_policy`, `cache_policy`, `events`, `tests`, `staging_evidence`, `owner`, `status`, `blockers`.

Allowed status values:
- `not_audited`
- `contracted`
- `contract_conflict`
- `implementation_missing`
- `partially_implemented`
- `implemented_unverified`
- `automated_tests_passed`
- `staging_verified`
- `accepted`
- `deferred_by_scope`

The register must support both directions:
- Contract requirement → source/API/UI/tests/deployment proof.
- Source route/service/table/event → owning contract and acceptance requirement.

Any production source surface without a contract owner is a blocking finding. Any contract requirement with no source/test mapping is an unimplemented or unverified requirement, not “complete”.

## 12. Round-level execution gates

| Round | Required closure |
|---|---|
| R1 Audit | Refresh all findings against current main commit; inspect complete route tree, OpenAPI, schema, Workers, bindings, tests and CI. Record confidence and evidence. |
| R2 Contract | Reconcile all contracts, decisions, state machines, scope and owners; approve unresolved Product/Security/Database/Legal decisions. |
| R3 Foundation | Verify Staging identity schema, role isolation, Worker topology, R2/Queue, observability, migration/rollback rehearsal and contract guard. |
| R4 Publisher/developer | Close G-13/G-14/G-16 and tenant authorization, organization lifecycle and invitation abuse controls. |
| R5 Catalogue/consumer | Close G-09/G-12/G-24/G-25/G-31/G-36; API-backed discovery, responsive parity, locale, SEO and public failure behavior. |
| R6 Submission/release intake | Close G-01/G-04/G-05/G-10/G-20/G-21/G-35; immutable listing snapshots, artifact intake, rights and API compatibility. |
| R7 Review/security | Close G-02/G-03/G-15/G-22/G-23/G-30/G-32; staff controls, review/appeal, trust propagation and abuse/security controls. |
| R8 Reviews/library | Close G-32/G-33 and library privacy/preferences behavior; moderation, pagination, notifications and user controls. |
| R9 Distribution/release | Close G-06/G-08/G-16/G-19/G-37/G-38; release state machine, authorized downloads, rollback, revocation and supply chain. |
| R10 Operations/analytics | Close G-17/G-18/G-26/G-28/G-29/G-34/G-40; privacy lifecycle, operations, event integrity, observability and cost guardrails. |
| R11 Verification | Execute complete test matrix including load, security, accessibility, localization, backup/restore, incident and Staging E2E. |
| R12 Acceptance | Product, Security, Data, Operations and Legal sign off evidence; unresolved P0 blocks release. Production release requires separate explicit authorization. |

Round mapping does not move a P1/P2 item into V1. The master plan's priority and scope remain authoritative.

## 13. Decisions and stop conditions

The following require explicit owner approval before implementation where not already decided by an authoritative contract:
- final staff identity/capability source and step-up requirements;
- legal retention periods, deletion exceptions and legal-hold policy;
- RPO/RTO and service SLO numerical targets;
- publisher/app/IP rights evidence and territorial policy;
- exact supported artifact/platform/region matrix;
- scanner/provider selection and external service processing terms;
- API deprecation windows and client support policy;
- rollout automation thresholds and emergency exception policy.

Stop affected implementation when:
- source behavior conflicts with a binding contract;
- a data migration changes canonical identity or aggregate ownership;
- authorization or privacy behavior is undefined;
- an external provider, dependency, paid service or cloud resource is newly required;
- a security-critical path lacks a negative test;
- Staging evidence cannot be produced or is not representative.

## 14. Non-authorization statement

This document is a proposed contract supplement only. It does not authorize:
- runtime code changes;
- database DDL or migrations;
- role/grant changes;
- R2/Queue/Worker provisioning;
- secret, DNS or environment changes;
- third-party dependency/service adoption;
- Staging deployment;
- Production deployment or release;
- BG/BD ledger, payout, reward or Mainnet actions;
- merging this or any other pull request.

All existing explicit approval and merge gates remain in force.
