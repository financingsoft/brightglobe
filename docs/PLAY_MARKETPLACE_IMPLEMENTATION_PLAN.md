# Globe Play Marketplace — Implementation Plan

**Status:** Consolidated authoritative implementation contract · Proposed pending review  
**Revision:** 1.0 · 2026-11-29  
**Parent contracts:** Product, Data, Domain Architecture, Developer Platform, Release Lifecycle, Security & Trust, Discovery, Analytics, Admin Operations and Commerce Extension contracts.

## Guiding rule

V1 must deliver a trustworthy, complete marketplace operating loop, not a thin catalogue. Build as a modular monolith with explicit domain boundaries and a single dedicated `globe-play` Worker. Use isolated feature branches and Staging-only validation. Do not modify the existing `globe` Production Worker, run Production migrations, deploy Production, create a BG Mainnet mint or issue real BG.

## Phase 0 — Contract and repository fit

- [x] Initial product, data and architecture contracts created in PR #12.
- [x] Existing plan and mature-marketplace benchmark upgrade consolidated in Revision 1.0 (this branch; not yet merged).
- [ ] Reconcile every proposed table and FK with the actual Staging canonical identity schema.
- [ ] Review existing PRs, CI and branch protection before implementation.
- [ ] Approve product, security, data and release contracts.
- [ ] Resolve Payload runtime/schema-isolation spike and package scanner selection.
- [ ] Define V1 platform and geography scope (Android direct distribution only where legally supported; iOS official App Store/TestFlight default).

## Phase 1 — Platform foundation and tenancy

- [ ] Create a dedicated `globe-play` Worker configuration without changing `globe`.
- [ ] Create an isolated Staging environment and unique Worker name.
- [ ] Decide public host/API Gateway routing; do not change Production DNS.
- [ ] Provision least-privilege marketplace database role on existing Neon Staging branch.
- [ ] Define tenant isolation and canonical identity middleware.
- [ ] Define OpenAPI generation, standard error envelope, request/correlation IDs, idempotency and rate limits.
- [ ] Select R2 quarantine/approved-artifact separation and lifecycle rules.
- [ ] Add environment validation, health/readiness endpoints and observability.

## Phase 2 — Publisher, catalogue and developer console

- [ ] Implement publisher organizations, memberships, invitations, roles and verification cases.
- [ ] Implement app catalogue, localized listing revisions, taxonomy, media and compatibility metadata.
- [ ] Implement developer console: app workspace, validation, submission snapshot, status, support and appeals.
- [ ] Implement public catalogue, search, categories, collections, app details and developer profiles.
- [ ] Implement user library: bookmarks, follows, download history and update subscriptions.
- [ ] Add object-level authorization and tenant-isolation tests.

## Phase 3 — Submission, review and release management

- [ ] Implement independent listing, submission, artifact and release state machines.
- [ ] Implement reviewer queues, assignments, reason codes, changes requested, rejection and appeals.
- [ ] Implement release tracks: internal preview, beta and production.
- [ ] Implement immutable release history, staged rollout, pause/halt, withdrawal and rollback.
- [ ] Enforce approval gates and expected-state/version checks on every transition.
- [ ] Add transactional outbox and idempotent domain event handling.

## Phase 4 — Package safety and distribution

- [ ] Implement resumable private upload-to-quarantine.
- [ ] Enforce upload size, MIME/magic-byte, archive safety and metadata extraction.
- [ ] Integrate asynchronous malware scanning and scanner callback identity.
- [ ] Verify package identifiers, publisher authority and signing-certificate continuity.
- [ ] Implement separate security approval, artifact promotion and withdrawal.
- [ ] Implement short-lived signed download authorization only for approved artifacts.
- [ ] Implement emergency takedown, cache invalidation and incident response.
- [ ] Keep iOS on official store/TestFlight unless an eligible alternative distribution path is separately approved.

## Phase 5 — Discovery, community and operations

- [ ] Implement PostgreSQL FTS, locale-aware search, filters and explainable ranking.
- [ ] Implement editorial collections and sponsored-label separation.
- [ ] Implement first-party experience reports, rating, revision history, helpfulness votes and report flow.
- [ ] Implement anti-spam/anti-manipulation controls and moderation/appeal workflows.
- [ ] Implement dedicated admin operations console with separated reviewer/security/support roles.
- [ ] Implement audit trails and support cases.

## Phase 6 — Analytics, notifications and growth

- [ ] Define versioned event schema, transactional outbox, Queue consumers and deduplication.
- [ ] Implement bot filtering, privacy minimization and event retention.
- [ ] Implement impressions, detail views, outbound clicks, download authorization and reliable completion metrics.
- [ ] Show verified installs only where trusted evidence exists.
- [ ] Implement developer and admin dashboards, exports and metric definitions.
- [ ] Implement notification preferences, app update alerts, review responses and policy notices.
- [ ] Implement SEO, sitemap, localized URLs, structured metadata and share/deep links.

## Phase 7 — CMS and editorial experience

- [ ] Run Payload compatibility spike against current Next.js/runtime/Postgres adapter.
- [ ] Confirm schema isolation and migration ownership.
- [ ] Implement articles, guides, collections, landing blocks and editorial workflows.
- [ ] Keep editorial permission separate from package/release/security approval.
- [ ] If compatibility is unreliable, deploy CMS on a conventional Node.js runtime.

## Phase 8 — Commerce and reward extensions (not V1 enabled)

- [ ] Commerce remains disabled until seller-of-record, payments, tax, refunds, sanctions and regional platform rules are approved.
- [ ] BG reward integration requires separate legal/platform approval and an approved event contract.
- [ ] Marketplace must never maintain its own token ledger or write directly to BD/BG balances.
- [ ] External store ratings/reviews, positive sentiment, clicks, redirects, downloads and unverified installs remain ineligible for rewards.

## Phase 9 — Release readiness

- [ ] CI: typecheck, lint, unit, integration, API contract, migration validation and security checks.
- [ ] Staging E2E: publisher onboarding, tenant isolation, listing submit/review, upload/scan/approve, staged release, download, rollback and takedown.
- [ ] Security: threat model, authorization review, upload tests, signer continuity, signed URL expiry, rate limits, audit and incident drills.
- [ ] Product: mobile browser, accessibility, localization, SEO, search quality and empty/error states.
- [ ] Analytics: event reconciliation, bot filtering, metric formula and privacy tests.
- [ ] Legal/policy: privacy, copyright, publisher authorization, distribution, store rules, user terms and content policy.
- [ ] Production: separate explicit approval for DNS, Worker deployment, database migration, R2 exposure and reward activation.

## Definition of Done — Mature V1

V1 is complete only when:
1. Users can discover, search, compare, save, follow, review and safely access apps across supported platforms.
2. Developers can verify their publisher identity, manage teams, localize listings, submit apps and manage release tracks.
3. Reviewers can process listing, package and release submissions with evidence, reason codes and appeals.
4. Security controls protect upload, artifact provenance, signing identity, scanning and download authorization.
5. Releases support controlled rollout, halt, withdrawal and auditable rollback.
6. Operations can manage reports, takedowns, incidents, support and privileged access.
7. Analytics distinguish impressions, clicks, download events and verified installs.
8. Tenant isolation, privacy, accessibility, localization, observability, backup/restore and release gates pass.

V1 does not require paid app checkout, developer payouts, BG rewards, advanced automated personalization or a dedicated search cluster. These are extension points, not launch blockers.

## Round 2 reconciliation — authoritative delivery sequence proposal

**Status:** Proposed replacement sequence; effective only after review and merge. This sequence supersedes the older Phase 0–9 ordering only when the reconciliation amendment is accepted. Work remains phase-sized; do not split a round into artificial micro-PRs.

| Round | Name | Scope and exit gate |
|---|---|---|
| 1 | Project audit | Repository, contracts, runtime, CI, data and deployment evidence recorded. No implementation. |
| 2 | Product and technical architecture | Product/domain boundaries, runtime topology, identity semantics, data ownership, V1 distribution and detailed contracts reconciled. Exit: all eight detailed contracts agree and contract guard passes. |
| 3 | Technical foundation | Read-only inventory of Neon branches/schema/roles, Cloudflare Workers/bindings, R2, Queues, gateway, environments and observability; then approved additive design and isolated local PostgreSQL rehearsal. Exit: physical canonical FK verified, role matrix tested, migration and rollback plan reviewed. Staging provisioning/migration is a separate explicit approval. |
| 4 | User and developer system | Canonical identity integration, developer organizations, memberships, invitations, verification, owner transfer and tenant isolation. Exit: authorization and cross-tenant negative tests pass. |
| 5 | Marketplace core | Public catalogue, categories, search, collections, app detail and locale-aware projection-backed pages. Exit: SEO, cache and projection correctness verified. |
| 6 | Developer publishing | Developer workspace, immutable localized listing revisions, submissions, version metadata and private artifact intake. Exit: snapshot immutability and upload quarantine tests pass. |
| 7 | Review and moderation | Publisher/app verification, review decisions, reports, copyright/takedown, appeals and release approval. Exit: state-machine and privilege-separation tests pass. |
| 8 | User interactions | Experience reports, ratings, comments where approved, bookmarks, follows, reports and user library. Exit: abuse, privacy and moderation gates pass. |
| 9 | Distribution | Verified Android APK provenance, scanning, signer continuity, authorization, CDN delivery, update metadata and withdrawal. iOS uses official App Store/TestFlight paths. Exit: end-to-end release/takedown/recovery evidence. |
| 10 | Security and operations | Threat controls, privileged operations, audit, support, analytics, alerting, incident and recovery runbooks. Exit: operational drills and least-privilege evidence. |
| 11 | Full integration testing | End-to-end, tenant isolation, security, performance, compatibility, migration, cache, failure/recovery and accessibility tests. Exit: all critical defects resolved or explicitly accepted. |
| 12 | Deployment and V1 closure | Production readiness and deployment only under separate explicit approval. Exit: monitored release, backup/recovery verification and signed V1 acceptance. |

### Round 6 execution record — developer listing submission

The developer listing submission slice is implemented in the current review branch and is pending PR review/CI. It adds the authenticated, idempotent submission API; server-built localized snapshot; immutable submission/revision membership; atomic audit and outbox writes; and disposable-PostgreSQL migration/privilege assertions. See `docs/contracts/GLOBE_PLAY_DEVELOPER_SUBMISSION_CONTRACT.md`.

This does not close Round 6 in full: artifact intake, package metadata and upload quarantine remain outstanding. It does not start or complete Round 7: reviewer queues, findings, decisions, changes-requested revision creation, appeals and staff review Worker/DB-role isolation remain outstanding. Do not mark Globe Play V1 launch-ready based on this stage.

### Round 7 execution record — staff review workflow (in progress)

The staff review contract and disposable-PostgreSQL migration draft are being added on branch `play-v1-staff-review-workflow`, based on the immutable submission workflow branch. The draft introduces review assignments, append-only findings/decisions/audit history, a separate NOLOGIN staff-review database group role, least-privilege grants, claimed-review ownership checks, submitter/reviewer separation through canonical provider identity, blocking-finding approval gates, and action-bound step-up provenance.

This is not a completed Round 7 implementation. The Staff Review Worker, authenticated queue/claim/finding/decision routes, transactional service layer, OpenAPI, CI migration application, and end-to-end lifecycle tests are still required before opening a stage-complete PR. Do not mark Round 7 complete or Globe Play V1 launch-ready. The draft migration is not applied to Neon.

### Cross-round gates
- Round 3 may inspect infrastructure read-only before approval, but no cloud resource creation, secrets, DNS, public R2 exposure, Staging migration or Production action is inferred from this plan.
- No PR is merged without explicit user authorization. Never merge another engineer's PR.
- Code/CI success, Staging runtime verification, Production deployment and product/legal acceptance are reported separately.
- No BG reward activation, token ledger or Mainnet operation is part of Globe Play V1.


---

# Revision 1.0 — Consolidated mature marketplace requirements

This amendment integrates the Google Play / Apple App Store cross-benchmark capability analysis into this implementation plan. This document is the primary delivery contract and execution checklist; the separate `docs/contracts/GLOBE_PLAY_MATURE_MARKETPLACE_CONTRACT.md` provides the capability benchmark/reference detail. Requirements below expand, rather than replace, the original phases and 12-round delivery sequence.

## A. Cross-benchmark capability matrix

| Capability | Google Play benchmark | Apple App Store benchmark | Globe Play requirement |
|---|---|---|---|
| Discovery | Search, category, recommendations, charts, editorial | Today, Apps, Games, Search, editorial | Home, Discover, Search, categories, charts, editorial, collections, controlled recommendations |
| Listing | Media, metadata, compatibility, rating, disclosures | Product page, editorial, ratings, privacy | Rich localized listing, publisher, media, version, compatibility, privacy, support, rights and region availability |
| Publisher | Account, console, team and app lifecycle | App Store Connect roles and app lifecycle | Verified publisher/org, team, invitations, roles, ownership transfer and audit |
| Publishing | Upload, tracks, staged publishing | Submission, TestFlight and release control | Drafts, immutable localized listing snapshots, test tracks, release scheduling and gates |
| Review | Policy checks, testing and review | Human review and policy/privacy review | Separate listing, publisher, artifact and release reviews; evidence, reason codes, appeals |
| Safety | Package integrity, Play Protect ecosystem, quality checks | Privacy/security review | Quarantine, malware scan, provenance, signer continuity, risk controls, takedown |
| Releases | Test tracks, staged rollout, release management | TestFlight and phased release where supported | Test tracks, staged rollout, pause, halt, withdrawal, rollback and changelog |
| User library | Downloads, updates and subscriptions | Download history, updates | Saved/followed apps, history, update subscriptions, platform-aware access |
| Reviews | Ratings, reviews, developer replies | Ratings, reviews, report and response | Version/context-aware ratings, moderation, helpfulness, publisher reply, appeals |
| Editorial | Featured collections | Today, editorial and events | Editorial collections, events, campaigns, scheduling and transparent sponsored labels |
| Analytics | Acquisition, installs, quality and release performance | Product performance analytics | Privacy-minimized developer analytics, definitions, funnels, exports and freshness |
| Regionality | Country/device targeting | Storefront availability and localization | Locale, region, compatibility and distribution-eligibility matrix |
| Support | Developer support and policy enforcement | App Store Connect support and review processes | Help center, support cases, policy appeals, incident communication and service metrics |

These are capability benchmarks, not an assertion of identical platform mechanics or availability.

## B. Consumer product requirements (expanded Phase 5 and Round 8)

- [ ] Mobile-first responsive marketplace navigation and coherent entry points to Home, Discover, Search, categories, charts, collections and editorial.
- [ ] Search autosuggest, typo handling, synonyms, locale-aware queries, filters, sorting, pagination, empty/loading/error states and search quality metrics.
- [ ] Category/subcategory taxonomy, stable landing pages, trending/new/popular/quality charts with documented calculation window, geography and definitions.
- [ ] Collections, curated pages, seasonal promotions, app events and editorial placement workflows.
- [ ] Rich app details: icon, title, publisher and verification scope, summary/full description, gallery/video, platform/device compatibility, version, update date, size if known, permissions/data disclosures, age/content rating, languages, region availability, release notes, support/privacy/website links and reporting.
- [ ] Similar-app discovery and metadata-based comparison without unsupported endorsements.
- [ ] Share/deep links, canonical localized URLs, SEO metadata, sitemap and structured metadata.
- [ ] User library: saved apps, publisher follows, recently viewed, download history, release history, update subscriptions, beta opt-in where supported, notification preferences and support.
- [ ] Distribution path and compatibility are clear before user action; no unsupported iOS sideload promise. Use official App Store/TestFlight or separately validated eligible distribution path.
- [ ] Android direct distribution only for approved, scanned and provenance-verified packages in supported/legal regions.
- [ ] Download authorization short-lived, logged, rate-limited, revocable and limited to approved artifacts. Expose integrity metadata, file size, version, compatibility and install guidance.
- [ ] Distinguish impression, click, authorization, download start, download completion and verified installation. Do not equate click/authorization with install.
- [ ] Retry/recovery for failed, expired or interrupted downloads, including resumable delivery where supported.
- [ ] Ratings/reviews with eligibility safeguards, version/platform/locale context where possible, sorting/filtering, helpful votes, publisher replies, abuse reports, moderation reason, appeals, anti-spam/anti-manipulation, edit policy and documented aggregation.
- [ ] Reviews and rankings must not be rewarded for positive sentiment, clicks, downloads or unverified installs.
- [ ] User safety: privacy/data disclosures, publisher verification scope, safety and IP reporting, account data export/deletion, retention disclosures and manageable notifications.
- [ ] Accessibility: semantics, keyboard/focus, screen reader, contrast, reduced motion, text scaling, responsive zoom and repeatable QA.

## C. Developer/publisher platform requirements (expanded Phase 2/3 and Rounds 4/6)

- [ ] Publisher onboarding, personal/business verification, re-verification, appeals and verification status expiry.
- [ ] Organizations, team membership, role-scoped permissions, invitations, removal, MFA/step-up for sensitive operations, ownership transfer and audit.
- [ ] Developer dashboard: apps, review status, action queue, incidents, support, analytics and release calendar.
- [ ] App registration and ownership proof; package/bundle identifier uniqueness and publisher authority.
- [ ] Draft listing, immutable localized revisions, preview, validation, required-field checks, media requirements and locale fallback.
- [ ] Submission declarations: policy, privacy/data, permissions, content rating, IP rights and third-party asset licensing.
- [ ] Developer workspace: submission snapshots, version metadata, status timeline, reviewer feedback, support and appeals.
- [ ] Artifact intake: resumable upload, private quarantine, checksum, size limits, MIME/magic-byte checks, archive traversal/zip-bomb defense, metadata extraction and malware scan.
- [ ] Artifact provenance: package identity, signing fingerprints, signer continuity, version constraints and validation evidence.
- [ ] Tracks: internal, closed beta and public beta as supported; tester groups/invites/feedback; explicit promotion gates.
- [ ] Release controls: immutable snapshots, rollout percentages, scheduling/managed publishing, pause, emergency halt, withdrawal, rollback and release notes.
- [ ] Developer analytics and exports: discovery, listing conversion, downloads and installs only where reliable, regional/device/locale views, update adoption and freshness/definitions.
- [ ] Versioned developer API/webhook extension point: scoped credentials, rate limits, signature verification, retries and idempotency; delivery may be deferred.

## D. Review, policy, trust, moderation and operational governance (expanded Phase 3/5/9)

- [ ] Separate state machines for publisher verification, listing review, artifact security and release approval.
- [ ] Explicit states, allowed transitions, expected-version checks, immutable evidence, reason codes and auditable decisions.
- [ ] Reviewer queue, assignment, SLA, conflict-of-interest, escalation and reviewer audit.
- [ ] Outcomes include approved, changes requested, rejected, suspended, withdrawn and appeal states.
- [ ] Policy catalog/versioning, developer-facing explanation, notice/grace where appropriate and consistent appeal process.
- [ ] Copyright/IP takedown, evidence, legal escalation and counter-notice/appeal where applicable; repeat-infringer governance.
- [ ] Moderation for reviews/media, spam, impersonation, malicious links and reports.
- [ ] Risk controls for malware, deceptive metadata, privacy violations, counterfeit/impersonation, unauthorized IP, manipulation and publisher abuse.
- [ ] Incident playbooks: malicious app/update, signing-key compromise, privacy/security breach, fraudulent publisher, emergency delisting, user notice and recovery.
- [ ] Two-person approval for sensitive security action, privileged access, exception, ownership transfer and takedown reversal.
- [ ] Admin roles separated across support, review, security, editorial, policy and system admin; least privilege.
- [ ] Append-only audit trail, export and sensitive-data minimization.
- [ ] Support/help center, ticket categories, safe attachments, case status, SLA/escalation and notification preferences.
- [ ] Operations dashboards: queue/SLA, scan failures, download errors, reports, incidents, rollout health, cache invalidation, event lag and integrity.
- [ ] Incident communication, runbooks, ownership and post-incident reviews.

## E. Discovery, editorial and ranking policy (expanded Phase 5/7)

- [ ] Separate explainable ranking systems for search, trending, category charts, editorial and recommendations.
- [ ] Search signals include relevance, taxonomy, compatibility, quality, freshness and legitimate engagement; reject fraudulent signals.
- [ ] Trending/chart formulas document window, region, category, deduplication and bot filtering.
- [ ] Editorial accountable owner, conflict disclosure, promotion labeling, scheduling and rollback; paid placement separated from organic ranking.
- [ ] Recommendation controls include diversity, novelty, safety, age/region constraints and hide/not-interested feedback.
- [ ] Ranking evaluation: relevance, diversity, exposure fairness, freshness, abuse resilience, latency, explainability and rollback.
- [ ] Start with PostgreSQL search and transparent ranking; defer dedicated search cluster until measured need.
- [ ] Editorial content workflows for guides, articles, collections, landing blocks, app spotlights and events; role separation from review/security approval.

## F. Platform architecture, data and safety requirements (expanded Phase 1/4)

- [ ] Dedicated marketplace runtime/environment; avoid uncontrolled changes to existing Globe Worker/account service.
- [ ] Canonical account identity and tenant isolation; do not create duplicate user identities.
- [ ] Domain/schema ownership for publishers, apps, listing revisions, media, submissions, reviews, artifacts, releases, tracks, download/install events, reports, collections, taxonomy, notifications, analytics, audit and support.
- [ ] Deny-by-default object authorization on every query/action; negative tenant-isolation tests.
- [ ] Stable IDs, idempotency, concurrency-safe transitions, transactional outbox and deduplicated versioned events.
- [ ] Public catalog projection separated from sensitive operational data; cache only public projections and invalidate on moderation, withdrawal, privacy and release transitions.
- [ ] R2 quarantine/approved artifact separation, private-by-default, distinct access policies and lifecycle.
- [ ] Signed download authorization, short expiry, revocation and CDN invalidation.
- [ ] OpenAPI, standard errors, request/correlation IDs, observability, metrics, tracing, alerts, rate limiting, abuse control and readiness.
- [ ] Migration ownership, staging rehearsal, rollback, backup/restore, retention and deletion policies.
- [ ] Feature flags/kill switches for download, ranking, submissions, reviews and rollout.
- [ ] Payload and Better Auth core must not be modified. CMS compatibility/schema isolation and migration ownership must be proven; editorial cannot bypass review/release controls.

## G. Analytics integrity, regional support and future commerce

- [ ] Versioned event schema and metric dictionary for impressions, queries, positions, detail views, conversion, submissions, review time, download authorization, download completion (only reliable evidence), verified install evidence, updates, review outcomes and operational health.
- [ ] Bot filtering, deduplication, privacy minimization, retention, access controls, aggregation thresholds, deletion propagation and consent/region rules.
- [ ] Dashboards declare metric formulas, timestamps, freshness, filters and export consistency.
- [ ] Crash/ANR/quality metrics only through supported integrations and consent; no fabricated telemetry.
- [ ] Locale-aware URLs, metadata, search, date/number formatting, deterministic fallback, translation review and region/platform availability matrix.
- [ ] Legal/policy requirements for regions, privacy, distribution rights, safety and support must be validated before claiming availability.
- [ ] V1 commerce remains disabled. Future commercial contracts must separately cover billing, seller-of-record, refunds, tax, payouts, sanctions, fraud, regional rules and platform eligibility.
- [ ] Sponsored placement clearly labeled; no independent marketplace token/reward ledger and no direct writes to BD/BG balances.
- [ ] BG rewards, paid checkout, advanced personalization and dedicated search cluster are not V1 completion requirements.

## H. Expanded quality gates and V1 acceptance

- [ ] Unit, integration, contract, migration, end-to-end, browser/mobile viewport, accessibility and localization tests.
- [ ] Tenant/object authorization negative tests and role matrix.
- [ ] Search relevance, ranking manipulation, pagination, cache/projection freshness tests.
- [ ] Upload fuzzing, archive traversal/zip-bomb, MIME mismatch, malicious content, scan timeout/failure, callback spoofing, signer change and quarantine-bypass tests.
- [ ] Signed URL expiry/revocation, download throttling, withdrawal and CDN invalidation tests.
- [ ] State-machine concurrency, idempotency, outbox replay, duplicate event, failure/recovery and rollback tests.
- [ ] Rollout pause/halt/rollback and incident drills.
- [ ] Privacy retention/deletion/export tests.
- [ ] Staging performance targets must be measured and agreed (p95, search, rendering, authorization, scan throughput, event lag); report measured results, not invented claims.
- [ ] CI gates: lint/format, typecheck, unit/integration, API/schema, migration, security/dependency and appropriate E2E.
- [ ] Production requires explicit approval; contracts, CI, Staging, Production, and legal/product acceptance are separate status claims.

### Consolidated mature V1 acceptance checklist
1. Consumers can discover, search, filter, compare, save/follow, review, report and safely access apps on supported platforms.
2. Public catalog is responsive, localized, accessible, search/discovery capable and SEO/share ready.
3. Publishers can verify, manage teams, listings, submissions, tracks, support and analytics.
4. Reviewers operate auditable queues with evidence, privilege separation, reasons and appeals.
5. Unscanned/unapproved packages cannot be exposed; artifact provenance and signer continuity are verified.
6. Releases support tracks, staged rollout, managed publishing, pause, rollback, withdrawal and emergency takedown.
7. Users have library/history, update discovery, notification controls and support.
8. Reviews are moderated, abuse resistant and transparently aggregated.
9. Search, ranking, editorial and paid-placement rules are documented and tested.
10. Tenant isolation, privacy, retention/deletion, localization, accessibility, analytics integrity, observability, backup/restore and incident drills pass.
11. Production deployment, monetization and rewards require separate explicit approval.

### Priority classification
- **P0 — V1 critical:** platform/tenant foundation; catalog/search/discovery; publisher onboarding/listing/submission; review lifecycle; quarantine/scan/provenance; secure distribution; release/update management; moderation/takedown/appeal; ratings/reviews/library; admin RBAC/audit; support/notifications; privacy/accessibility/localization; end-to-end/security/operational testing.
- **P1 — maturity upgrades:** editorial CMS/campaigns, controllable personalized recommendation, publisher analytics/export, search experiments, app events, expanded compatibility metadata, API/webhooks, status/incident communications, quality telemetry integration.
- **P2 — separate commercial scope:** transactions/subscriptions/payouts, ad network, BG incentives, advanced personalization, dedicated search cluster. Not V1 blockers.

