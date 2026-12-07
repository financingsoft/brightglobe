# Globe Play V1 — Final Contract Completeness Addendum

**Status:** Proposed contract supplement · review and merge required  
**Revision:** 1.0 · 2026-12-07  
**Repository:** `financingsoft/brightglobe`  
**Authority:** `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` remains the sole V1 scope, priority, sequencing and acceptance authority. This addendum clarifies residual cross-cutting requirements; it does not replace or duplicate the domain contracts.

## 1. Purpose and closeout rule

This is a final completeness pass over the existing Globe Play V1 contract set, including the master contract, implementation plan, mature-marketplace benchmark, PR #74–#80 supplements, and the current listing/media consolidation work. It is intentionally one consolidated amendment, not a new series of overlapping contracts.

The eight capability groups previously identified (lifecycle, package safety, consumer marketplace, release management, review/appeals, commerce, operations, and global distribution) are already substantially represented in the existing contracts. They are not recreated here. Their authoritative owners and acceptance evidence remain the existing documents and the G-01–G-40 audit register.

A requirement is not complete merely because it appears in this addendum. Contracted, implemented, automated-tested, Staging-verified and owner-accepted remain separate statuses.

## 2. Existing coverage — no duplicate contracts

| Capability | Existing authority / evidence register | Closeout treatment |
|---|---|---|
| App, listing, submission, artifact, release and distribution lifecycle | Master contract; implementation plan; lifecycle and submission contracts; G-01–G-08 | Keep independent aggregates and state machines; no new lifecycle contract |
| Upload safety, signing, scanning, provenance and takedown | Master contract; Security & Trust; G-05, G-19, G-20, G-35, G-38 | Keep private quarantine and independent security/release approvals |
| Consumer catalogue, search, detail, reviews and PC/mobile parity | Master contract; Discovery/Public Read; PR #75/#79; G-09, G-12, G-24, G-25, G-31, G-36 | Preserve API-backed route and parity requirements |
| Developer organizations, teams, verification and submission | Developer Platform; PR #78; G-01, G-13, G-14, G-16 | Canonical identity and tenant membership remain authoritative |
| Review, moderation, appeals and privileged operations | Admin Operations; PR #77/#78; G-02, G-03, G-15, G-22, G-23, G-30, G-32 | Preserve separation of duties and auditable decisions |
| Analytics, notifications, privacy and operations | Analytics/Privacy/Operations; G-17, G-18, G-26–G-29, G-33, G-34, G-40 | Preserve event integrity, retention, SLO and cost evidence |
| Commerce and rewards | Master plan and commerce exclusions | Paid checkout, subscriptions, seller payouts, ads, BD/BG rewards and marketplace ledger remain outside V1 |
| Global/platform distribution | Master contract and field-parity audit; G-10, G-35, G-37 | V1 platform limits below remain binding |

## 3. Residual requirements clarified by this addendum

### 3.1 Developer API, automation and webhooks — P1 maturity capability

When a public developer API or webhook product is approved for implementation, it MUST provide:

- Organization- and app-scoped credentials with least-privilege scopes; credentials are shown only at creation, stored as hashes where feasible, expirable, revocable and rotatable.
- Per-credential quotas, endpoint-level rate limits, usage visibility, audit history and immediate revocation.
- Versioned OpenAPI schemas, compatibility/deprecation policy, stable error envelopes, request IDs, pagination and idempotency for writes.
- Webhook event IDs, schema versions, signed payloads, timestamp validation, replay protection, secret rotation, bounded exponential retries, delivery logs, dead-letter handling and authorized replay.
- Safe callback registration and delivery controls that prevent SSRF, private-network access, DNS rebinding and unsafe redirects.
- No secrets, raw tokens, private review evidence or unnecessary personal data in webhook payloads or logs.

This is a P1 ecosystem capability, not a V1 launch blocker unless the master plan is explicitly revised. It does not authorize new paid providers or external services.

### 3.2 Evidence-based publisher and app trust — V1 baseline; advanced scoring deferred

Trust must be represented as separate, explainable facts rather than one opaque or purchasable score. Where available, the UI and API may expose:

- Publisher identity verification and its exact scope/status/expiry.
- App ownership and distribution-rights verification, separately from publisher identity.
- Package provenance, signer continuity, scan decision and scan freshness.
- Release status, supported platform/region, current safety restrictions and active takedown state.
- Moderation or enforcement state only to the extent legally and operationally publishable.
- User experience signals with eligibility, sample-size and freshness context.

Every trust signal MUST identify its source, scope, last-verified time and status semantics. “Verified publisher” MUST NOT imply that every app is safe, malware-free, endorsed or legally distributable in every territory. Missing evidence is “unknown”, not “passed”. Paid placement, developer spend, ratings, review sentiment or unverified download counts MUST NOT improve a safety/verification label.

A composite reputation score, predictive risk ranking and advanced trust analytics remain P1/P2 candidates requiring separate methodology, fairness, appeal and anti-manipulation review. They are not V1 launch requirements.

### 3.3 App quality and crash telemetry — optional, privacy-gated P1

Marketplace analytics MUST NOT claim crash-free sessions, ANRs, active installations, retention or verified installs unless the relevant signal is collected from a defined, trustworthy source.

- Separate marketplace web analytics, official-store reports, publisher-supplied reports and opt-in first-party app telemetry.
- Mark provenance, coverage, freshness, platform/version and confidence for every quality metric.
- Any future SDK or telemetry integration requires explicit product/security/privacy review, data minimization, consent/legal basis, retention limits, deletion handling and an opt-out path where required.
- Do not collect message content, contacts, precise location, advertising identifiers or unrelated sensitive data for marketplace quality metrics.
- No mandatory Globe Play SDK is required for V1. No telemetry means “not available”, not a zero crash rate.
- Never equate a page view, click, download authorization or download completion with an install or active user.

### 3.4 Platform and artifact support matrix — V1 hard boundary

| Platform | V1 supported path | Prohibited assumption |
|---|---|---|
| Android | Globe-hosted APK only after publisher authority, rights, package identity, archive checks, malware scan, signer continuity, independent approval and region eligibility | Upload approval alone authorizes public distribution |
| iOS/iPadOS | Official App Store or approved TestFlight path; eligible alternative distribution only after separate legal/platform approval | Generic public IPA hosting or universal sideloading |
| Windows/macOS/Linux | Verified official store or publisher distribution link and platform metadata | Globe-hosted desktop installers in V1 |
| Web/PWA | Link/catalogue and declared compatibility only where the app is actually available | Treating a listing as proof of hosted execution or installation |

The matrix is a release gate. Unsupported platform/artifact combinations MUST fail closed at submission and distribution selection. Region and device compatibility are evaluated before presenting an action to the user.

### 3.5 User support and service communication

User-facing and publisher-facing support must distinguish general help, policy appeal, copyright/legal complaint, security incident and account/privacy request. Each case type must define intake fields, visibility, evidence access, ownership, status, response target, escalation, closure reason and audit history. Private reporter data and restricted security evidence must never enter public app projections.

Service-status communication and incident notices must be scoped to affected components/regions and must not disclose exploitable security details. Marketing notifications remain distinct from transactional/security notices and honor user preferences and applicable consent rules.

These requirements refine G-17, G-18, G-26, G-29 and G-33; they do not create a second support or notification system.

## 4. Priority and V1 boundary

- **P0 / V1:** evidence-backed publisher/app/package trust facts; explicit platform/artifact eligibility; truthful install/download metrics; secure support/report/appeal handling; existing lifecycle, privacy, safety and operational gates.
- **P1:** scoped Developer API, webhooks, publisher automation, expanded quality telemetry, analytics exports and richer trust reporting.
- **P2 / separate approval:** composite reputation/risk scoring, advertising network, paid placement optimization, paid checkout, subscriptions, seller payouts, BG/BD rewards and advanced personalization.

No item in this addendum silently promotes P1/P2 to P0. Changes to V1 scope require an explicit master-plan revision and owner approval.

## 5. Cross-contract invariants

1. One Globe project, one canonical account identity and one organization membership authority. Do not create a parallel account center.
2. Preserve the official Payload and Better Auth integration boundaries; do not modify either core.
3. Keep public approved projections separate from private drafts, submissions, staff evidence, quarantined artifacts and personal data.
4. Listing, artifact, release and distribution approvals remain independent. No single badge or status may collapse them.
5. All sensitive commands are server-authorized, object-scoped, tenant-isolated, idempotent where retryable, concurrency-safe and audited.
6. Public anonymous reads remain cache-first/projection-backed. Private/personalized/moderation data is no-store and never shared-cached.
7. Neon remains the transactional source of truth; binary/media objects belong in controlled object storage, not database byte columns. Avoid per-page-view Neon writes.
8. No new Worker, database, paid service, SDK, scanner, queue or third-party integration without documented need, security/cost review and approval.
9. No Staging migration/deployment, Production action, DNS, secret, R2 exposure, signing, store submission or external side effect is authorized by this contract.
10. No PR merge is authorized by this contract. Existing explicit merge approval rules remain in force.

## 6. Final acceptance evidence

Before V1 can be accepted, the traceability register must show each P0 requirement's current source paths, route/API, schema, authorization, cache/event behavior, test identifiers, exact evidence commit, blockers and target round. The following are mandatory:

- Submission-to-publication-to-download E2E with independent listing, artifact, release and distribution approvals.
- Negative tests proving unapproved, unscanned, revoked, wrong-platform, wrong-region and wrong-signer artifacts cannot be distributed.
- Publisher ownership/invitation and cross-tenant authorization tests.
- Staff separation-of-duties, step-up, restricted evidence access, audit and appeal tests.
- Public catalogue/search/detail/reviews and developer-console PC/mobile E2E, including empty, timeout and degraded states.
- Cache HIT/BYPASS, cache-key isolation, projection freshness, targeted invalidation and origin/Neon query-count evidence.
- Privacy export/deletion/retention tests including derived projections, analytics, queues, logs and backups.
- Queue replay/dead-letter, webhook replay (when enabled), incident, restore and emergency takedown drills.
- Accessibility, localization, SEO, API compatibility and security/supply-chain test evidence.
- Approved SLO, RPO/RTO and cost/capacity budgets with measured Staging results.
- Separate Product, Security, Data, Operations and Legal acceptance; Production authorization remains a separate decision.

Green CI, merged contracts, a passing unit test, or a draft migration is not Staging verification or V1 acceptance.

## 7. Closeout decision

This addendum closes the *contract supplementation pass* only after review and merge. It does not close any implementation round, mark any G-01–G-40 finding fixed, promote draft migrations, or claim that the marketplace is launch-ready. The implementation plan and traceability register must continue to report contract, code, test, Staging and owner-acceptance status independently.
