# Globe Play V1 Cross-Contract Reconciliation and Implementation Gate

**Status:** Proposed reconciliation · Product/security/engineering approval required · No runtime or infrastructure change authorized  
**Base:** `main` at `1bbd969adddb2833d5e0777d53f10b9540e32378`  
**Authority:** `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` remains the sole scope, delivery and acceptance authority. This document identifies conflicts and proposes a consistent interpretation; it does not silently amend domain policy or authorize implementation.

## 1. Why this reconciliation is required

The source, lifecycle, admin, security, projection and submission documents describe overlapping parts of one publication workflow but do not yet define a single implementable contract. Coding against only one document risks incompatible database states, API contracts, authorization boundaries and event semantics.

This document is a decision register. Items marked **Proposed** require explicit owner approval before DDL or runtime implementation. Items marked **Required invariant** are security/consistency constraints already expressed across the existing contracts and must not be weakened.

## 2. Cross-contract conflict matrix

| ID | Conflict / gap | Evidence in current contracts or inspected source | Proposed resolution | Blocks |
|---|---|---|---|---|
| C-01 | Submission aggregate ambiguity | Listing Submission decision proposes one `(app, locale, revision)` submission unit and says a separate `app_submissions` table is not needed unless evidence requires it; Release Lifecycle separately models App Submission | **Proposed:** V1 uses listing revision UUID as submission/case subject; do not create a second submission aggregate unless audit/SLA/assignment requirements cannot be represented without it. Keep reviewer case/assignment records separate from content snapshot. | Submission API, schema |
| C-02 | Listing state mismatch | Source-schema draft lacks `changes_requested`; Listing Submission proposal and Release Lifecycle use it. Lifecycle also includes `validation_failed` and `ready_for_submission`, while source revision states do not. | **Proposed:** persist only durable workflow states; treat validation failure as a rejected command with structured errors, not a persisted revision state. Add `changes_requested` only after the exact transition table and DDL check constraints are approved. | DDL, API, UI |
| C-03 | Three lifecycle boundaries unclear | Release Lifecycle describes listing, app submission, artifact and release; Listing Submission decision separates app status from locale revision status. | **Proposed:** canonical aggregates are App, Listing Revision/Submission, Artifact, Release, Review Case and Distribution Source. No lifecycle may implicitly approve or mutate another. | All workflow services |
| C-04 | Reviewer roles not implementable | Admin Operations requires staff separation and four-eyes controls; Listing Submission decision says staff identity/role storage and authorization boundary are undefined. | **Proposed:** define staff principal, staff membership, scoped capabilities, assignment, separation-of-duties and break-glass before route implementation. Better Auth authentication alone is not staff authorization. | Admin API, grants |
| C-05 | Review case model incomplete | Admin Operations requires evidence, risk, assignment, decision, reason, notes, SLA and appeal linkage; source schema evidence inspected does not establish a complete operational case model. | **Proposed:** model review case and append-only decision history independently from immutable listing content. Sensitive evidence references use restricted storage and access audit. | Admin console |
| C-06 | Artifact lifecycle mismatch | Source schema has scan and approval fields; Release Lifecycle has upload/quarantine/metadata/scanning/security review/approval states. | **Proposed:** distinguish upload session/object state, scan verdict, human security decision and artifact approval. Do not compress these into one mutable status. Define retry/error/quarantine transitions and evidence retention. | Upload/scanner |
| C-07 | Release and distribution states overlap | Release Lifecycle defines release states; source schema separately models version, artifact and distribution source statuses. | **Proposed:** version/release candidate, artifact approval and distribution-source verification remain distinct aggregates. A release can become active only when all required linked records are approved and eligible. | Release service |
| C-08 | Projection event scope is narrower than lifecycle triggers | Projection Pipeline v1 lists app/review upsert/delete events; Public Read API contract also names publisher trust, release activation and takedown as projection triggers. | **Proposed:** separate internal domain events from sanitized public projection events. Add explicit release/publisher/takedown projection invalidation semantics where public data changes. Never put private evidence or download credentials in outbox payloads. | Outbox/Queue |
| C-09 | Takedown authorization and cache invalidation are conflated in some workflow descriptions | Contracts require immediate download blocking; projection contract says cache purge is not authorization. | **Required invariant:** authorization revocation is synchronous/authoritative and independent of projection/cache purge. Projection events update public visibility asynchronously; they never grant download permission. | Download launch gate |
| C-10 | Public API and Web discovery contract mismatch | Public Read API contract details app/review reads; inspected OpenAPI exposes only app detail/reviews. Web search/category pages currently lack complete live catalog/search integration. | **Proposed:** approve a single public endpoint inventory and schemas for catalog/search/categories/category apps/publisher profile/collections before wiring UI. PC and Mobile Web share request/response contracts. | Discovery UI |
| C-11 | Platform declaration overstates artifact support | Inspected platform enum covers Android/iOS/Web/Windows/macOS/Linux while Artifact format constraint is APK-only. | **Required invariant:** platform target metadata is not proof of installable Globe artifact support. Publish only distribution paths with validated platform-specific security and delivery. | Publisher UI, release |
| C-12 | Locale acceptance differs by layer | Inspected service normalizes underscore separators; developer category query rejects underscore-form locale. | **Required invariant:** one canonical BCP-47 parser/normalizer across API, service, DB and Web; define fallback metadata explicitly. | API consistency |
| C-13 | Contract maturity is inconsistent | Admin Operations, Security & Trust, Release Lifecycle and Submission decision are Draft/proposal documents; Projection Pipeline requires staging proof. | **Required invariant:** draft contracts cannot be treated as approved implementation authority. Resolve and record approvals before dependent implementation. | All P0 implementation |

## 3. Proposed canonical lifecycle model

This section is a proposed common vocabulary, not a database schema.

### 3.1 App aggregate

App identity and platform-level state only:
- initial state: `draft`;
- public state only after at least one locale listing is approved and published;
- platform-level suspension/archive is separate from a locale revision decision;
- app suspension/takedown must affect all relevant public availability and download authorization.

### 3.2 Listing Revision / Submission

**Recommended V1 decision:** one immutable `(app_id, locale, revision_id)` is the submission snapshot and stable reviewer subject. A separate `app_submissions` table is deferred unless approved requirements demonstrate that revision identity cannot support the needed workflow.

Proposed durable states:
- `draft`
- `submitted`
- `in_review`
- `changes_requested`
- `approved`
- `published`
- `rejected`
- `superseded`

Rules:
- Validation errors do not mutate state.
- `changes_requested` leaves the submitted snapshot immutable; publisher creates a new draft revision.
- `approved` does not itself make content public; publication is an explicit authorized operation.
- Each locale is reviewed independently.
- Existing published locale remains public until a replacement is approved and published.
- All transitions use expected-state/version checks, idempotency and append-only audit.

### 3.3 Review Case

Review case is operational workflow, not the listing content itself. It owns queue, assignment, SLA, risk, reviewer, internal notes, evidence references, decision history and appeal linkage. It references the immutable revision and never mutates it.

### 3.4 Artifact

Keep separate:
1. upload session and object lifecycle;
2. immutable object version and computed digest;
3. extracted package metadata and signer identity;
4. scanner engine/version/verdict/evidence;
5. human security decision and artifact approval.

A clean scanner verdict is evidence, not release approval. A rejected/revoked artifact cannot be attached to an active release.

### 3.5 Release and Distribution

Release lifecycle remains separate from listing review and artifact approval. A release references approved listing revision(s), approved artifact(s), platform/region eligibility and verified distribution sources. Rollback creates a new auditable release operation. Withdrawal/takedown blocks new authorization immediately.

## 4. Canonical role and trust boundary proposal

The following are capability domains, not assumptions about existing roles or current deployed infrastructure:

| Principal | Allowed responsibility | Must not be able to |
|---|---|---|
| Publisher Owner/Admin/Release Manager | Manage own organization drafts, submit, view own review outcomes, manage permitted releases | Review own submission, access other tenants, approve security exceptions |
| Listing Reviewer | Review listing metadata/content, request changes, approve/reject within assigned scope | Approve binaries, alter publisher data, access unrelated security evidence |
| Security Reviewer | Review package/security evidence and security exceptions within scope | Approve own exception, change listing content or bypass release approval |
| Trust & Safety Reviewer | Review reports, abuse, policy enforcement and takedown cases | Access unrelated private publisher evidence |
| Support Read-only | Minimum necessary support case visibility | Change listing/release/security state or retrieve private package bytes |
| Scanner Service | Write authenticated scan result/evidence for exact immutable object version | Approve artifact, approve release or publish content |
| Release Service | Enforce release transitions after required approvals | Invent or override reviewer/security approval |
| Projection Relay/Consumer | Apply sanitized public projection events and cache invalidation | Mutate authoritative source state or grant downloads |
| Download Authorizer | Make live authorization decision and issue narrowly scoped access | Approve/publish artifacts or trust stale cache state |
| Public Read Worker | Anonymous SELECT-only published projection reads | Write projections, access private source data or hold purge credentials |

**Approval required:** identity linkage, role source, capability matrix, MFA/step-up policy, emergency access, database roles/grants, separation-of-duties rules and audit retention.

## 5. Canonical event boundaries

Do not conflate internal domain events with public projection events.

### Internal domain events

May include workflow identifiers and restricted operational references, but must remain access-controlled and must not be exposed to public APIs or ordinary Queue payloads. Examples:
- listing submission/decision;
- reviewer assignment/appeal;
- artifact upload/scan/security decision;
- release approval/activation/withdrawal;
- publisher verification/suspension;
- download authorization revocation.

### Public projection events

Contain only sanitized, approved, published public data or deletion/invalidation instructions. They must never contain:
- canonical user IDs, emails or identity documents;
- internal reviewer notes, private evidence, scanner internals or risk signals;
- quarantine/private object keys, long-lived download URLs, secrets or authorization tokens;
- draft or pending content.

Required projection effects to define:
- listing publish/update/delete;
- publisher public profile/trust status changes;
- release activation/update/withdrawal;
- public review moderation/aggregate changes;
- category/collection relationship changes;
- takedown public visibility removal.

**Important:** download revocation is a synchronous authorization-domain operation; projection delivery and cache purge are subsequent visibility operations.

## 6. API surface inventory to approve before implementation

The exact path naming may follow the existing API conventions, but the operation inventory must be complete and consistent across OpenAPI, route policy manifest and tests.

### Developer private API
- create/list/read/update draft;
- submit a locale revision;
- list submission/review status history;
- upload initialization/completion and upload status;
- read release candidates and permitted publisher release actions.

### Staff-only API
- list/filter review cases;
- assign/reassign/escalate;
- record approve/request-changes/reject decisions;
- access restricted evidence through audited authorization;
- manage security review, release decision, appeal and takedown cases according to role.

### Public API
- app detail and reviews;
- catalog/search;
- categories and category apps;
- public publisher profile and published publisher apps;
- collections/featured discovery only if included in approved V1 scope;
- authorized hosted-download initiation as a separate non-cacheable authorization boundary.

No route should be implemented until the identity, policy, request/response, error, idempotency, pagination and audit contracts are approved.

## 7. Decision register — approvals required

| Decision | Recommendation | Required approver | Implementation blocked until |
|---|---|---|---|
| D-01 Submission aggregate | Listing revision UUID is V1 submission subject; defer separate app_submissions | Product + Engineering | Decision recorded in submission and lifecycle contracts |
| D-02 Listing states | Add changes_requested; validation failure is command error, not durable state | Product + Engineering + DB owner | State transition table and source-schema constraints reconciled |
| D-03 Review case | Separate operational case/assignment/decision history from immutable revision | Product + Trust/Safety + Engineering | Case schema, access policy and audit fields approved |
| D-04 Staff identity | Separate staff principal/capability from publisher membership and CMS roles | Security + Identity owner | Identity linkage, revocation, MFA and grants approved |
| D-05 Artifact status | Split upload/object, scan verdict, security decision and approval | Security + Engineering | State machine, evidence schema and retention approved |
| D-06 Release authority | Release service is sole authority for release transitions | Product + Security + Engineering | Release state/transition/permission contract approved |
| D-07 Event taxonomy | Separate internal domain events from sanitized public projection events | Data/Platform + Security | Event schemas, transaction boundaries and replay policy approved |
| D-08 Download revocation | Synchronous live authorization check; cache purge is not authorization | Security + Platform | Revocation SLO, token/URL model and staging proof approved |
| D-09 Public discovery API | Approve endpoint/field inventory shared by PC/Mobile Web | Product + API owner | OpenAPI and route policy manifest reconciled |
| D-10 Platform support | Android hosted APK only until other platform delivery gates exist | Product + Security | UI capability matrix and platform-specific acceptance approved |
| D-11 Locale normalization | Shared canonical BCP-47 parser and fallback contract | API + Product | API, DB and Web behavior aligned |

## 8. Required execution order

The 12-round master plan remains unchanged. This dependency order must be mapped into those rounds rather than creating a competing plan:

1. Approve decisions D-01 through D-11 and reconcile conflicting contracts.
2. Define staff identity, capability checks, database roles/grants and audit boundary.
3. Implement immutable localized submission and developer status/history.
4. Implement staff review cases, assignment, decisions, appeals and separation-of-duties.
5. Implement private artifact upload, quarantine, metadata extraction, scanning and security decisions.
6. Implement release authority, rollout, withdrawal and rollback.
7. Implement transactional outbox, relay, consumer, projection and cache invalidation.
8. Implement authoritative download authorization and emergency revocation.
9. Complete public catalog/search/category/publisher/review pagination and PC/Mobile Web integration.
10. Prove the complete flow and recovery/security gates in Staging.

Do not begin a dependent stage while its prerequisite decision is unresolved. Contract gaps must stop implementation, not be filled by undocumented assumptions.

## 9. Required contract updates after approval

After owners approve the decisions, update the authoritative domain documents in a single cohesive contract PR or tightly linked PR set:
- Listing Submission decision: submission aggregate, state machine, validation and API behavior.
- Release Lifecycle: remove ambiguity between listing submission and release; define artifact/release/distribution transitions.
- Admin Operations: staff principal, roles, review cases, queues, assignment, decisions and appeals.
- Security & Trust: staff access controls, evidence isolation, upload/scanner trust, download authorization.
- Projection Pipeline: internal-vs-public event taxonomy, transaction integration, release/takedown projection behavior.
- Public Read API: complete endpoint inventory, pagination, publisher/catalog/search/category schemas.
- Source Schema proposal: exact enums, constraints, indexes, grants and rollback plan; no DDL execution authorized by this document.
- Route Policy Manifest: every private, staff, public and download route mapped to identity, capability, rate-limit and cache policy.

Avoid copying the entire same policy into many documents. Each domain contract owns its detailed rules; cross-links and a single canonical vocabulary prevent drift.

## 10. Implementation PR acceptance requirements

Every implementation PR must:
- link findings from `GLOBE_PLAY_P0_GAP_REMEDIATION_EXECUTION_CONTRACT.md` (G-01 … G-11) and decisions (D-01 … D-11);
- identify the owning aggregate and authoritative service;
- include state transition and authorization tests;
- include migration/rollback plans where relevant;
- include unit, integration, security and contract tests;
- show CI results and explicitly list untested behavior;
- include Staging evidence for external infrastructure, permissions, Queue/R2, cache and download behavior;
- avoid unrelated project changes.

A contract PR, code PR, passing unit test or successful deploy alone does not close a finding. Mark it complete only when the required source, tests and staging evidence exist.

## 11. Explicit authorization boundary

This is a documentation-only proposal. It does not authorize:
- source/runtime changes, dependency additions or upstream code imports;
- Neon migration execution, schema mutation, role/grant changes or production writes;
- R2/Queue/DLQ provisioning, secrets, DNS, cache or Worker configuration;
- staging/production deployment or public release activation;
- merging this PR or any other PR.

Payload core and Better Auth core must remain unmodified. Existing V1 exclusions remain unchanged.

## 12. Audit evidence limitations

The reconciliation is based on the inspected contracts, schema drafts, OpenAPI and source routes. Statements that an implementation was not found remain scoped to those inspected surfaces. Runtime permissions, external services, deployed bindings and Staging behavior require separate evidence and must not be inferred from draft files.


## 13. Follow-up source-of-truth review — avoid duplicate design work

A second pass against the existing source-schema, public-read reconciliation and projection contracts refines several findings above. The following details are now explicit audit evidence and must be considered before implementation.

### 13.1 Existing schema proposal already contains partial operational structures

`PLAY_V1_SOURCE_SCHEMA_PROPOSAL.md` already proposes:
- `moderation_cases` with target, reporter, assigned reviewer, reason code, status and resolution code;
- `audit_events` covering security, ownership, submission, review, moderation, artifact and release decisions;
- role separation for Marketplace API, public reader, relay, projector, CMS, scanner callback and Operations;
- append-only reviewer decision/audit behavior;
- transactional source mutation + audit + outbox;
- scanner callback authority limited to its assigned artifact/job.

Therefore, do not describe moderation case storage, generic audit, outbox, receipt or watermark tables as wholly absent, and do not create duplicate tables by default.

**Remaining verified design gap:** the proposed `moderation_cases` fields do not yet express the full Admin Operations contract: priority, SLA deadlines/aging, escalation, assignment history, policy version, internal/external response separation, evidence access log, appeal-to-parent case relation, second approver and decision history are not all represented in the listed fields. The proposal also does not define a dedicated staff principal/membership/capability source. A generic `platform_operator` actor type and a conceptual Operations role do not establish staff authentication, active membership, revocation or authorization.

### 13.2 Submission aggregate and locale grouping remain unresolved

The source schema proposal has `app_listing_revisions` but no `app_submissions` table in its V1 table inventory. It says the listing revision is an immutable submission snapshot, while its DDL decision list still leaves open whether locales are reviewed independently or as a grouped app submission. The Listing Submission decision proposes independent `(app, locale, revision)` submissions. Release Lifecycle separately names an App Submission lifecycle.

**Required contract reconciliation before implementation:** carry the already-proposed D3/D1 decision into the source-schema and Release Lifecycle contracts; do not reopen the product decision unless an owner explicitly rejects it. The recommended implementation model is:
- **Option A (recommended):** listing revision is the submission aggregate and review subject; each locale is independently submitted/reviewed. Review case is a separate operational record referencing the revision.
- **Option B:** a parent app-submission aggregate groups one or more locale revisions, with explicit child revision membership and partial approval semantics.

Do not create both models implicitly. The selected model must define resubmission, locale partial approval, first publication, existing published locale continuity, cancellation and appeal linkage.

### 13.3 Listing status discrepancy is confirmed at the schema proposal level

The source-schema proposal's listing revision enum is `draft, submitted, in_review, approved, rejected, superseded`. It does not include `changes_requested`, while Release Lifecycle uses `changes_requested`. The proposal says a requested change creates a new revision, but the durable status and transition back to publisher action are not defined consistently.

**Required decision before DDL:** define whether `changes_requested` is a durable state on the submitted revision or whether the review case carries the request while the immutable revision remains in a terminal reviewed state. The chosen rule must be reflected in SQL checks, transition table, API response, developer UI and audit events. Never mutate the submitted revision content.

### 13.4 Existing projection reconciliation already owns several public-read decisions

`PLAY_PUBLIC_READ_CONTRACT_RECONCILIATION.md` already:
- says not to duplicate outbox/receipt/watermark DDL;
- specifies the missing source-side publication transaction, event builder, relay, Queue consumer, Neon adapter and Cloudflare purge adapter;
- identifies public catalogue/category/search API schema gaps;
- identifies rating cache-tag inconsistencies and before/after publisher/category invalidation;
- defines the implementation sequence and requires explicit Staging approval.

The current Projection Pipeline contract enumerates only four v1 public projection event types: app upsert/delete and review upsert/delete. It already requires immediate authoritative download revocation independent of cache purge.

**Correction to this reconciliation:** these adapter and public-read gaps are not newly discovered work and must be implemented against the existing reconciliation contract. The unresolved cross-contract issue is the event taxonomy boundary: the domain contracts must decide whether publisher trust, release visibility and takedown are represented by expanded sanitized app projection events, dedicated public projection events, or deletion/invalidation instructions. Do not put private operational events or security evidence in public projection payloads.

### 13.5 Release/artifact schema is a partial data model, not a complete operational pipeline

The source-schema proposal already separates `app_versions`, `app_artifacts` and `distribution_sources`, and defines scan/approval/verification states. It also says upload scanning, staged rollout, notifications, analytics and appeals can be added in later additive migrations. The Release Lifecycle contract requires upload init/complete, scan result, security review, release scheduling, rollout, pause, withdrawal and rollback.

**Remaining gap:** the current proposal's Artifact fields do not define upload-session ownership/expiry, quarantine object lifecycle, scan job identity/engine version/evidence, callback authentication/replay protection, human security decision history, immutable promotion record or operational retry/timeout policy. Existing status columns alone are not proof that those services or storage flows exist.

### 13.6 Implementation plan alignment

The authoritative implementation plan already defines the 12 rounds:
- Rounds 1–3: audit, architecture/contract reconciliation, technical foundation;
- Round 4: user/developer system;
- Round 5: marketplace core;
- Round 6: developer publishing and private artifact intake;
- Round 7: review/moderation and release approval;
- Round 8: user interactions;
- Round 9: distribution;
- Round 10: security/operations;
- Round 11: full integration testing;
- Round 12: deployment and V1 closure under separate explicit approval.

This reconciliation does not create a parallel schedule. The immediate work remains within Rounds 1–3 until contract decisions and the read-only infrastructure inventory are accepted. Code implementation must then follow the approved round gates.

### 13.7 Updated evidence labels

- **Confirmed design discrepancy:** source-schema listing status omits `changes_requested`; Release Lifecycle includes it.
- **Confirmed unresolved decision:** locale grouping is explicitly open in the source-schema proposal, while the Listing Submission proposal recommends independent locale submissions.
- **Partially designed, not complete:** moderation case/audit structures and artifact status fields exist in the logical proposal, but the full operational requirements are not represented or proven.
- **Not implemented in inspected runtime paths:** staff workflow, full submission/review/release services, artifact intake/scanning and download authorization remain unproven by the inspected routes and runtime evidence.
- **Already specified elsewhere:** public discovery API and outbox/relay/purge adapter requirements are detailed in the Public Read Contract Reconciliation; implement against that contract instead of re-proposing them.



## 14. Correction — existing V1 decisions that already resolve part of the matrix

The V1 Product Decisions and Listing Submission decision proposal were re-read after the source-schema comparison. This correction takes precedence over any broader wording in Sections 2 and 13:

- **Locale grouping is already proposed as independent per-locale publication.** `PLAY_V1_PRODUCT_DECISIONS.md` D3 and `PLAY_LISTING_SUBMISSION_V1_DECISIONS.md` D1 agree. The remaining task is to reconcile the stale/open wording in `PLAY_V1_SOURCE_SCHEMA_PROPOSAL.md` and the separate App Submission lifecycle wording in `PLAY_RELEASE_LIFECYCLE_CONTRACT.md`, not to ask Product to decide the same question again.
- **A separate `app_submissions` table is already not recommended for V1 by default.** The remaining task is to align API naming, review case references and release lifecycle vocabulary with the revision-as-submission model.
- **Staff role names have already been proposed** in the Listing Submission decision proposal (`app_reviewer`, `trust_safety_reviewer`, `security_reviewer`, `support_readonly`, and exceptional `super_admin`). The missing design is the authoritative staff principal/membership/capability record, provisioning and revocation lifecycle, permission evaluation, MFA/step-up, audit of privileged reads, and exact database grants. Do not invent a competing role vocabulary.
- **The durable `changes_requested` state is already the recommended submission decision.** The outstanding work is explicit approval and consistent schema/lifecycle/API/transition mapping, not another open-ended choice.

Accordingly, update D-01, D-02 and D-04 in the decision register as contract-alignment tasks. Reopen a product decision only with a documented owner rejection or new evidence.
