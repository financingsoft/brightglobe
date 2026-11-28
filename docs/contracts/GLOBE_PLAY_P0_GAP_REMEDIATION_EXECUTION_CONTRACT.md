# Globe Play V1 P0/P1 Gap Register and Remediation Execution Contract

**Status:** Proposed execution supplement · Review required · No runtime or infrastructure change authorized  
**Base:** `main` at `1bbd969adddb2833d5e0777d53f10b9540e32378`  
**Authority:** `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` remains the sole scope, delivery and acceptance authority. This document supplements, and does not override, the master contract or existing domain contracts.

## 1. Purpose

Turn confirmed repository audit findings into traceable engineering work with explicit evidence, severity, dependencies, implementation boundaries and acceptance tests. This document prevents audit findings from remaining informal conversation notes and prevents a contract-only change from being represented as implemented functionality.

## 2. Non-goals and authorization boundary

This PR changes documentation only. It does not authorize:
- application/backend source changes, dependency installation or third-party code import;
- Neon migration execution, schema mutation, role/grant changes or production data changes;
- R2 bucket creation, object movement, Queue/DLQ provisioning, secrets, DNS, cache or Worker configuration;
- staging/production deployment, publishing real applications or enabling public downloads;
- merging this PR or any other PR.

Payload core and Better Auth core must remain unmodified. Use supported integration boundaries. V1 payment, subscription, payout, advertising and BD incentive features remain excluded unless the master contract is formally amended.

## 3. Evidence classification

Every finding uses one of these labels:
- **Confirmed:** directly supported by inspected repository source, route definitions, OpenAPI or checked-in contract text.
- **Not found in inspected paths:** no implementation found in the paths and API surfaces inspected; not a claim that no implementation exists anywhere in the repository or infrastructure.
- **Unknown / staging proof required:** source alone cannot prove runtime wiring, permissions, deployed configuration or end-to-end behavior.

A future implementation PR must link exact files, tests and CI results. A deployment claim additionally requires staging evidence. Draft SQL and proposed contracts are not proof of deployed controls.

## 4. Confirmed and qualified findings

### G-01 — Developer submission endpoint and immutable submission workflow
**Severity:** P0 · **Evidence:** Confirmed missing from inspected Developer Worker routes and `marketplace-api/developer-openapi.json`; submission decision document independently records the gap.

The current private Developer API supports organization-scoped draft creation, listing, detail and localization editing. No listing submission endpoint or submission history endpoint was found in the inspected route/OpenAPI surface.

**Required remediation**
- Add validated submit operation per app + locale + immutable listing revision.
- Enforce required listing fields and media references at submission time.
- Prevent mutation of submitted snapshots; corrections create a new revision.
- Make duplicate and concurrent submission idempotent and conflict-safe.
- Preserve the currently published locale while a new revision is under review.

**Acceptance**
- Tests cover tenant isolation, invalid/incomplete listing, duplicate submit, concurrent submit, immutable snapshot, locale independence and no pending-content leakage into public projections.

### G-02 — Staff identity, reviewer authorization and separation of duties
**Severity:** P0 · **Evidence:** Confirmed design gap recorded in `PLAY_LISTING_SUBMISSION_V1_DECISIONS.md`; no complete staff authorization implementation found in inspected surfaces.

Publisher organization roles, CMS roles and platform staff reviewer roles must remain separate. Better Auth session proves identity, not review permission.

**Required remediation**
- Define canonical staff identity linkage, role membership source, MFA/step-up requirements, suspension and revocation behavior.
- Define least-privilege database roles and grants before migration.
- Enforce reviewer assignment and action permissions server-side.
- Prevent submitters and publisher-tenant authorities from reviewing their own app.
- Require dual approval for explicitly defined high-risk exceptions.
- Audit queue reads and every privileged decision, with private evidence access separately logged.

**Acceptance**
- Tests cover unauthenticated access, non-staff access, role revocation, cross-tenant access, reviewer self-review prevention, privilege escalation, dual-control enforcement and audit completeness.

### G-03 — Listing review queue, decisions and appeal linkage
**Severity:** P0 · **Evidence:** Confirmed missing from inspected private routes; Admin Operations contract describes queues as required but remains draft.

**Required remediation**
- Implement a separate privileged Admin surface, not routes mounted on the Developer Worker.
- Provide queue filtering, assignment, priority, SLA aging, escalation and saved views.
- Support approve, request-changes and reject with stable policy/reason codes, expected revision version and idempotency key.
- Keep internal notes/private evidence out of publisher responses and public projections.
- Record decision history and appeal relationships immutably.

**Acceptance**
- Tests cover queue authorization, assignment races, stale revision decisions, duplicate decisions, reason-code validation, appeal linkage, privacy boundaries and audit events.

### G-04 — Listing state-machine reconciliation
**Severity:** P0 · **Evidence:** Confirmed contract/schema discrepancy.

The source-schema draft lists `draft`, `submitted`, `in_review`, `approved`, `published`, `rejected` and `superseded`; the lifecycle contract also names `changes_requested`. The decision proposal states that a requested change must result in a new immutable revision.

**Required remediation**
- Approve one canonical transition table before DDL or implementation.
- Define whether `changes_requested` is a persisted state and reconcile every enum/check, API schema, UI state and event.
- Keep listing-review state independent from artifact scan/approval and release state.
- Define appeal, resubmission, supersession and rollback semantics.

**Acceptance**
- Transition tests exercise every allowed and forbidden transition, stale writes, retries and concurrent reviewer actions.

### G-05 — Artifact upload, quarantine and scanning pipeline
**Severity:** P0 · **Evidence:** Not found in inspected Marketplace Worker routes/configuration and checked-in implementation paths; schema contains Artifact metadata/status fields, which do not prove a working pipeline.

**Required remediation**
- Private quarantine-first upload with bounded upload size, content-type and file-signature checks.
- Immutable object version binding and server-computed SHA-256.
- APK package/version metadata extraction and signer fingerprint verification.
- Malware scanning and explicit handling for clean, suspicious, malicious, timeout and scanner-error outcomes.
- Separate scanner evidence from human approval; scanner must not approve a release.
- Controlled promotion from quarantine to approved distribution storage.
- Do not expose private evidence or quarantine object keys publicly.

**Acceptance**
- Tests cover oversized/truncated files, MIME spoofing, hash mismatch, duplicate uploads, object-version substitution, scanner timeout/error, malicious verdict, replay and unauthorized object reads.
- Staging evidence proves actual private bucket policy, processor execution and object isolation before launch.

### G-06 — Release service and release lifecycle
**Severity:** P0 · **Evidence:** Not found as a complete executable business workflow in inspected Developer Worker dependencies/routes; draft schema includes release-related tables and guards.

**Required remediation**
- Implement a distinct Release Service with explicit state transitions and least-privilege grants.
- Require approved immutable listing revision, approved artifact/security evidence and eligible distribution source before publication.
- Support staged release, pause, withdrawal, rollback and emergency takedown as defined by the master/lifecycle contracts.
- Persist actor, reason, timestamps, policy version and before/after state.
- Do not allow Developer Worker or public projection worker to mutate release authority.

**Acceptance**
- End-to-end tests exercise submission → review → artifact approval → release approval → publication, plus rejection, pause, rollback and takedown.
- Tests must use real service boundaries and transactions, not direct SQL status mutation as a substitute for business workflow.

### G-07 — Transactional outbox, projection relay and public publication
**Severity:** P0 · **Evidence:** Draft SQL and projection abstractions exist; projection contract states source transaction integration, Neon adapter and relay/runtime proof remain required.

**Required remediation**
- Commit authoritative source mutation and outbox event in the same database transaction.
- Implement leased/idempotent relay and Queue consumer with retry, DLQ and replay controls.
- Project only approved immutable published revisions and approved distribution sources.
- Enforce aggregate-version ordering and idempotency.
- Implement cache invalidation with observable failures and bounded retry.
- Keep emergency download revocation independent of cache purge completion.

**Acceptance**
- Integration tests prove atomic source/outbox commit, duplicate delivery, out-of-order events, consumer crash/retry, DLQ replay, projection deletion and cache purge failure handling.
- Staging evidence proves the deployed relay/Queue/consumer bindings and Neon role permissions.

### G-08 — Authoritative download authorization and revocation
**Severity:** P0 · **Evidence:** No complete download authorization route/service found in inspected public API/OpenAPI surfaces; contracts require immediate authoritative blocking.

**Required remediation**
- Add an authoritative download authorization service that rechecks app, release, artifact, approval, source, platform, region and eligibility on every authorization.
- Issue narrowly scoped, short-lived access; prevent arbitrary object-key access.
- Define URL expiry, replay, token binding and revocation behavior.
- Ensure takedown/withdrawal blocks new authorization immediately without waiting for CDN invalidation.
- Document the maximum residual access window for already-issued URLs and implement the selected control (for example, an authorization proxy or suitably bounded signed URL lifetime).
- Audit authorization, denial and emergency revocation events.

**Acceptance**
- Tests cover revoked app/release/artifact/source, region/platform mismatch, expired/replayed tokens, guessed object keys, cache staleness, race between revoke and authorize, and already-issued URL behavior.
- Staging test demonstrates emergency takedown blocks new access within the approved SLO.

### G-09 — Public discovery and PC/Mobile parity
**Severity:** P1 (promote to P0 if launch acceptance requires these flows) · **Evidence:** Confirmed in inspected Web pages/OpenAPI.

The inspected public API exposes app detail and reviews, but no public search/catalog/category-listing endpoints were found in its OpenAPI. The inspected search page does not consume search results; categories page uses hard-coded categories; review page does not expose the available cursor pagination; developer detail links lack a matching public developer route in the inspected app tree; sitemap contains only locale home and category roots.

**Required remediation**
- Define public catalog, search, categories/category apps, publisher profile and required discovery APIs.
- Connect page forms, filters, sort, pagination and empty/error/loading states to canonical API parameters.
- Implement public publisher profile route or remove unsupported links.
- Add dynamic sitemap entries only for published/indexable content and correct locale alternates.
- Verify PC and Mobile Web use the same canonical data contract and preserve responsive usability.

**Acceptance**
- Contract tests assert request/response parity across PC/mobile viewports, locale/region parameters, cursor behavior, empty/error states, canonical URLs and SEO indexing rules.

### G-10 — Platform capability and artifact-format consistency
**Severity:** P0 for misleading install/download claims; otherwise P1 · **Evidence:** Confirmed schema/service mismatch.

App platform enums include Android, iOS, Web, Windows, macOS and Linux, while the inspected Artifact constraint only permits APK and APK MIME. Platform target metadata must not be interpreted as proof that every platform has a working Globe-hosted artifact pipeline.

**Required remediation**
- Define per-platform distribution capability matrix.
- Distinguish official-store links, verified publisher links and Globe-hosted APK.
- Do not show unsupported platform downloads or claim Globe-hosted distribution for non-APK formats until their validation, scanning, signing, release and update paths exist.
- Validate platform/device/region against actual active distribution source.

**Acceptance**
- Tests prove unsupported platform/artifact combinations cannot be published or downloaded and UI labels accurately describe external-store versus Globe-hosted delivery.

### G-11 — Locale normalization consistency
**Severity:** P1 · **Evidence:** Confirmed implementation inconsistency.

The app service normalizes underscore separators to BCP-47 hyphens, while the inspected developer categories query validates the raw locale with a regex that rejects underscore form.

**Required remediation**
- Use one shared locale parser/normalizer across route, service, persistence, API and Web.
- Define canonical BCP-47 casing and fallback behavior.
- Never silently substitute another locale as if it were translated content.

**Acceptance**
- Tests cover `en_US`, `en-US`, `zh_CN`, `zh-CN`, malformed tags, canonical output and missing-locale behavior.

## 5. Dependency order and delivery sequencing

Do not parallelize implementation in a way that creates incompatible state machines or permissions. Use these gates:

1. **Contract freeze:** reconcile listing state machine, staff identity, data disclosure, content rating, artifact lifecycle and platform capability matrix.
2. **Authorization foundation:** staff identity, reviewer roles, database grants and audit model.
3. **Submission foundation:** immutable localized revision submission and developer-facing status/history.
4. **Review operations:** queue, assignment, decisions, appeals and separation-of-duties tests.
5. **Artifact security:** quarantine upload, metadata extraction, scanning and evidence.
6. **Release authority:** release state machine, approval, rollout, withdrawal and rollback.
7. **Projection delivery:** transactional outbox, relay, consumer, cache invalidation and replay.
8. **Download authority:** per-request authorization, short-lived access and emergency revocation.
9. **Public experience:** catalog/search/category/publisher/review pagination and PC/Mobile parity.
10. **Staging proof:** end-to-end workflow, security, resilience, privacy, performance and recovery evidence.

The master contract's 12-round delivery plan remains authoritative; this sequence maps remediation dependencies and must be reconciled into its existing rounds rather than creating a competing plan.

## 6. Mature-code reuse gate

Before selecting or importing any external project/component, record:
- exact upstream repository, release/tag and commit;
- license and attribution/notice obligations;
- maintenance/security posture and known advisories;
- runtime/deployment model and operational burden;
- data handling and privacy implications;
- adapter boundary and ownership of authoritative state;
- test coverage, upgrade strategy and exit plan.

Candidates such as F-Droid server tooling, ClamAV and OWASP Dependency-Track are evaluation references only. No candidate is approved or integrated by this document. Do not introduce a second object-storage platform where Cloudflare R2 is already the chosen storage direction.

## 7. Required PR discipline

Each implementation stage must be a cohesive PR with:
- explicit linked finding IDs (G-01 … G-11);
- changed-file scope and architecture boundary;
- migration and rollback plan where applicable;
- unit, integration, security and contract tests;
- CI evidence and known limitations;
- staging evidence for infrastructure-dependent behavior;
- no unrelated refactor or unrelated project changes.

A documentation-only PR closes no runtime finding. Mark a finding **Implemented** only after source, tests and required staging evidence pass. Mark it **Accepted risk** only with an explicit owner, rationale, mitigation and expiry/revisit date.

## 8. Exit criteria

Globe Play V1 must not be declared launch-ready until:
- all P0 findings are implemented and verified;
- no draft or pending revision can leak into public projections;
- publisher, reviewer, scanner, release, projection and download permissions are isolated;
- a real end-to-end publication and download flow passes in staging;
- emergency takedown prevents new download authorization within the approved SLO;
- public Web/App surfaces reflect the same approved canonical listing and distribution state;
- all remaining P1 gaps have an approved launch disposition.

## 9. Audit limitations

This register reflects the repository paths, route definitions, OpenAPI documents, schema drafts and contracts inspected during this audit. “Not found” is intentionally scoped to those inspected surfaces. It does not prove that no hidden branch, external service or deployed infrastructure exists. Runtime claims require configuration inspection and staging evidence.

## 10. Related contracts

- `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md`
- `docs/PLAY_MARKETPLACE_MASTER_CONTRACT.md`
- `docs/PLAY_DEVELOPER_PLATFORM_CONTRACT.md`
- `docs/PLAY_LISTING_SUBMISSION_V1_DECISIONS.md`
- `docs/PLAY_ADMIN_OPERATIONS_CONTRACT.md`
- `docs/PLAY_RELEASE_LIFECYCLE_CONTRACT.md`
- `docs/PLAY_SECURITY_TRUST_CONTRACT.md`
- `docs/PLAY_PROJECTION_PIPELINE_CONTRACT.md`
- `docs/PLAY_PUBLIC_READ_API_CONTRACT.md`
- `docs/PLAY_PUBLIC_DISCOVERY_READINESS_AUDIT.md`
- `docs/contracts/GLOBE_PLAY_MATURE_CODE_REUSE_EXECUTION_CONTRACT.md`
- `docs/contracts/GLOBE_PLAY_CROSS_PLATFORM_STORE_FIELD_AUDIT_CONTRACT.md`
