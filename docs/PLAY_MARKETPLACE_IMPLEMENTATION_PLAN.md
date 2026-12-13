# Globe Play Marketplace — Implementation Plan

**Status:** Consolidated authoritative implementation contract · Revision 1.1 contract-closeout proposal (effective after review and merge)  
**Revision:** 1.1 · 2026-11-29  
**Parent contracts:** Product, Data, Domain Architecture, Developer Platform, Release Lifecycle, Security & Trust, Discovery, Analytics, Admin Operations and Commerce Extension contracts.

## Guiding rule

V1 must deliver a trustworthy, complete marketplace operating loop, not a thin catalogue. Build as a modular monolith with explicit domain boundaries and a single dedicated `globe-play` Worker. Use isolated feature branches and Staging-only validation. Do not modify the existing `globe` Production Worker, run Production migrations, deploy Production, create a BG Mainnet mint or issue real BG.

## Phase 0 — Contract and repository fit

- [x] Initial product, data and architecture contracts created in PR #12.
- [x] Existing plan and mature-marketplace benchmark upgrade consolidated in Revision 1.0 (this branch; not yet merged).
- [ ] Reconcile every proposed table and FK with the actual Staging canonical identity schema.
- [ ] Review existing PRs, CI and branch protection before implementation.
- [ ] Approve product, security, data and release contracts.
- [ ] Resolve Payload runtime/schema-isolation spike and complete the commercial provider selection for Worker-managed APK scanning under `docs/contracts/GLOBE_PLAY_EXTERNAL_APK_SCAN_PROVIDER_CONTRACT.md`; do not provision a separate VPS or self-hosted scanner.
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
- [ ] Implement a provider-neutral registry and policy-driven orchestration for one primary plus up to two supplementary commercial scanning APIs; keep the adapter model extensible beyond the initial three-provider rollout.
- [ ] Build OPSWAT MetaDefender Cloud as the first primary multi-engine adapter candidate; add VirusTotal Private API/Private Scanning only as supplementary threat-intelligence/private analysis (never count it as partner multi-antivirus coverage); qualify Ostorlab as an optional third mobile-app-security provider only after documented commercial API and APK support are verified.
- [ ] Keep Koodous and public/free community tiers excluded from confidential commercial APK processing unless explicit sample-sharing consent and legal approval establish otherwise.
- [ ] Implement capability-aware provider selection, versioned Standard/Enhanced/Maximum policies, per-provider health/kill switch, cost ceilings, quota/rate limits, idempotent async jobs, normalized evidence and immutable provider provenance.
- [ ] Use mocked/sanitized provider fixtures for CI; no real APK uploads, live billable scans, vendor purchases or production secrets before separate commercial, security and privacy approval.
- [ ] Dispatch `artifact.upload.quarantined.v1` from the existing `globe-play-private` Worker using bounded scheduled outbox leasing; do not add a Queue, Durable Object or Worker, and never consume unrelated projection/listing/media events.
- [ ] Integrate asynchronous malware scanning through provider adapters in the existing Globe Play Worker; use private R2 object streaming or provider-supported short-lived private URL ingestion, never public quarantine URLs.
- [ ] Authenticate and verify provider callbacks/polling results against provider identity, exact R2 object version, SHA-256, scan-run nonce and idempotency key.
- [ ] Verify package identifiers, publisher authority and signing-certificate continuity.
- [ ] Implement separate security approval, artifact promotion and withdrawal.
- [ ] Implement short-lived signed download authorization only for approved artifacts.
- [ ] Implement emergency takedown, cache invalidation and incident response.
- [ ] Implement the Google Play cross-store sync connector per `docs/contracts/GLOBE_PLAY_GOOGLE_PLAY_CROSS_STORE_SYNC_AND_DELIVERY_CONTRACT.md`: publisher-authorized app binding, track/release selection, Generated APKs import, provenance and idempotent sync; reuse the existing artifact quarantine, scanner, approval and release pipeline.
- [ ] Preserve Google-generated APK signatures and split targeting metadata; support atomic PackageInstaller split sessions and explicitly reject cross-store updates with incompatible signing identity/lineage.
- [ ] Add Globe-owned R2/CDN asset-pack delivery for compatible apps; do not claim Play Asset Delivery fast-follow/on-demand works outside Play without the Globe client adapter.
- [ ] Keep initial delivery on exact signed APKs; add verified file/chunk delta reconstruction only after baseline bandwidth/device-cost evidence.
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
- [ ] Add Google Play source-sync status, imported release history, Globe publication status and user-facing update notifications; distinguish release detected, artifact approved, update available, download completed and installation confirmed.
- [ ] Implement SEO, sitemap, localized URLs, structured metadata and share/deep links.

**Round 10 implementation evidence (partial; Phase 6 remains OPEN):**
- PR #170 merged: private bounded analytics ingestion, privacy-minimized event schema, UUID deduplication, server-assigned identity/receipt time and client-event trust boundary.
- PR #171 merged: private notification inbox, optional email preferences, durable Resend delivery state/retries/dead-lettering, and requester-visible support-response notifications.
- Remaining Phase 6 work: trusted server-side producers for downloads/verified installs/releases and account/security/policy/app-update notifications; advanced bot/fraud detection beyond the basic Round 10 User-Agent heuristic, retention activation, metric reconciliation/aggregates, staff analytics role grants; app/H5 notification UI; Staging email-send rehearsal.
- PR #177 merged (commit `e77a40eef5556f990a030443ea609b6dac8ca8ab`; exact head `89b49ee0a991f37aaeefe6525e640f08c031d392`): existing `/me/sessions/:sessionId` and `/me/sessions/revoke-others` actions write mandatory canonical-user security inbox notifications in the same transaction as session deletion. Backend CI, Globe Play Contract Guard, and Validate BrightGlobe backend all passed on the exact head. This closes only user-initiated session-revocation notification coverage; other Better Auth lifecycle notifications remain OPEN and Better Auth core is unchanged. Staging verification remains pending; notification dispatch remains disabled by default. Notification dispatch remains disabled by default. Neither PR applied shared Neon migrations or deployed Production.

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

**Status:** Authoritative delivery sequence in this contract. The 12-round sequence governs execution; Phase 0–9 and Revision 1.0 capability matrices remain requirement catalogs, not a competing schedule. Work remains phase-sized; do not split a round into artificial micro-PRs.

| Round | Name | Scope and exit gate |
|---|---|---|
| 1 | Project audit | Repository, contracts, runtime, CI, data and deployment evidence recorded. No implementation. |
| 2 | Product and technical architecture | Product/domain boundaries, runtime topology, identity semantics, data ownership, V1 distribution and detailed contracts reconciled. Exit: all eight detailed contracts agree and contract guard passes. |
| 3 | Technical foundation | Read-only inventory of Neon branches/schema/roles, Cloudflare Workers/bindings, R2, Queues, gateway, environments and observability; then approved additive design and isolated local PostgreSQL rehearsal. Exit: physical canonical FK verified, role matrix tested, migration and rollback plan reviewed. Staging provisioning/migration is a separate explicit approval. |
| 4 | User and developer system | Canonical identity integration, developer organizations, memberships, invitations, verification, owner transfer and tenant isolation. Exit: authorization and cross-tenant negative tests pass. |
| 5 | Marketplace core | Public catalogue, categories, search, collections, app detail and locale-aware projection-backed pages. Exit: SEO, cache and projection correctness verified. |
| 6 | Developer publishing | Developer workspace, immutable localized listing revisions, submissions, version metadata and private artifact intake. Exit: snapshot immutability and upload quarantine tests pass. |
| 7 | Review and moderation | Publisher/app verification, review decisions, reports, copyright/takedown, appeals and release approval. Exit: state-machine and privilege-separation tests pass. |
| 8 | User interactions | First-party reviews/ratings, publisher responses, bookmarks, follows, reports and user library; arbitrary comments/threaded discussion explicitly deferred from V1. Exit: abuse, privacy, moderation, aggregation, projection and API/UI E2E gates pass. |
| 9 | Distribution | Verified Android APK provenance, Worker-managed external API scanning (no separate VPS/self-hosted scanner), signer continuity, authorization, CDN delivery, update metadata and withdrawal. iOS uses official App Store/TestFlight paths. Exit: provider/legal/price review, multi-engine result reconciliation, exact-object evidence, fail-closed behavior and end-to-end release/takedown/recovery evidence. |
| 10 | Security and operations | Threat controls, privileged operations, audit, support, analytics, alerting, incident and recovery runbooks. Exit: operational drills and least-privilege evidence. |

**Round 10 execution baseline:** [Security and Operations Execution Contract](contracts/GLOBE_PLAY_ROUND_10_SECURITY_OPERATIONS_EXECUTION_CONTRACT.md). Owner authorization permits conservative V1 defaults to be resolved in the implementation PR. Staff identity continues to reuse canonical BrightGlobe staff principals/RBAC and dual-control access governance. New support/audit/analytics/incident capabilities must be least-privilege, and no staff role assignments are created by migrations. Round 10 work must not apply migrations to shared Neon, deploy Production, or enable billable scanner providers.
| 11 | Full integration testing | End-to-end, tenant isolation, security, performance, compatibility, migration, cache, failure/recovery and accessibility tests. Exit: all critical defects resolved or explicitly accepted. |
| 12 | Deployment and V1 closure | Production readiness and deployment only under separate explicit approval. Exit: monitored release, backup/recovery verification and signed V1 acceptance. |

### Round 6 execution record — developer listing submission

Developer listing submission and private Android APK quarantine intake are merged on `main`: submission PR #84 (`1e55d5923c1301f708546b4fe2dd1fdd58d564c3`) and artifact-intake PR #105 (`061e5faac9c8ef208478a5565301f207c7efd857`). PR #105 adds resumable private R2 multipart upload, upload history/resume/abort, quarantine persistence and upload-only validation. Its completion state is not scan approval, security approval or release authorization.

Round 6 is not fully closed. Listing media schema foundation is merged; PR #112 (`afead4f8331a16f5e9d91b8d4342ea58d14fd40a`) provides private quarantine upload APIs and developer-portal upload/history/resume/abort UI. PR #113 (`5747f1489515d4d86c1dd214aaee8dc87acb90d6`) adds tenant-scoped draft-revision media list/attach/replace/remove/reorder APIs and matching portal controls. Attach and replace are fail-closed: the object must be clean, same-tenant, MIME-compatible and bound to a current clean scan-evidence receipt for the exact SHA-256. Upload history reports attachability from trusted evidence rather than client claims; developer APIs do not create scan evidence. At upload completion, the Worker reads a bounded 16-byte R2 range and checks the file signature against the declared MIME; this is an intake prefilter, not a full decoder, content validator, SHA-256 calculation or clean scan verdict. PR #114 (`ecb200071ff6d0eeabcf41661639b58db1733f12`) completes the developer portal submission action and fixes the strict PATCH contract for privacy, rights and platform compatibility fields. PR #115 (`89dafbc1bf712610c952cbf4b79be7dd92378419`) adds PostgreSQL integration coverage for Listing media intake and a draft-only outbox allowlist migration; the migration retains existing APK quarantine events and adds `listing_media.upload.quarantined.v1`. PR #118 (`d0e4ee0e204b5654f7a03dead50bcd1f00fefa48`) adds desktop/mobile browser E2E for the listing submission action; PR #119 (`8c9d649085796c0bc8ab79ecd4f5bd14aa669fc7`) adds desktop/mobile browser E2E for Listing media upload and verifies quarantine remains pending and non-attachable. The repository has one responsive Next.js developer portal; these tests verify that same browser client at 1280px and 390px, not a separate native mobile developer app. Exact-head Backend CI, Developer Web CI, backend validation and Marketplace Contract Guard passed for the relevant merged PRs. These are merged-source/automated-test results, not Staging acceptance. Full format decoding, streaming SHA-256 and trusted scanner/provider evidence remain open (scanner verdicts belong to Round 9); required media-slot counts/dimensions/duration policy and remaining Stage 6 Staging acceptance evidence also remain open. Do not invent slot requirements before the product/security policy is approved. Scanner provider orchestration and malware verdicts belong to Round 9 under `docs/contracts/GLOBE_PLAY_EXTERNAL_APK_SCAN_PROVIDER_CONTRACT.md`; they must not be falsely marked complete in Round 6. Round 7 reviewer queues, findings, decisions, changes-requested revision creation, appeals and staff review Worker/DB-role isolation remain separate and incomplete. Do not mark Globe Play V1 launch-ready.

### Cross-round gates
- Round 3 may inspect infrastructure read-only before approval, but no cloud resource creation, secrets, DNS, public R2 exposure, Staging migration or Production action is inferred from this plan.
- No PR is merged without explicit user authorization. Never merge another engineer's PR.
- APK scanning is an external-provider integration executed by the existing Globe Play Worker; no independent VPS, public R2 bucket or self-hosted scanning service is part of the approved V1 topology.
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

---

# Revision 1.1 — Contract reconciliation and execution closeout

**Purpose:** Remove conflicting status language, make the 12-round sequence authoritative, define the evidence required to call a round complete, and record the actual repository state as of 2026-11-29. This amendment does not claim unimplemented capabilities are delivered. It becomes authoritative after review and merge.

## 1. Document authority and conflict resolution

1. This implementation plan is the single master authority for Globe Play V1 scope, exclusions, round sequence, acceptance gates and release authorization.
2. The detailed contracts (Product, Data, Domain Architecture, Developer Platform, Release Lifecycle, Security & Trust, Discovery, Analytics, Admin Operations, Commerce Extension and mature marketplace benchmark) specify domain requirements. They may add detail but cannot silently weaken or redefine the master plan.
3. The traceability register records implementation evidence and status; it does not change scope or waive acceptance criteria.
4. OpenAPI, schemas, migrations, code and UI are implementation artifacts. A field appearing in one layer is not evidence of end-to-end capability.
5. If two documents conflict, this master plan wins for scope and sequencing. The conflict must be recorded and corrected in the subordinate contract before the affected implementation round is accepted.
6. A checkbox may be marked complete only with a linked source commit/PR, passing relevant tests, and (where required) reproducible Staging evidence. A merged document or passing typecheck alone is not runtime acceptance.

## 2. Reconciled round sequence and gates

| Round | Authoritative scope | Required exit evidence | Current status at this snapshot |
|---|---|---|---|
| 1 — Project audit | Repository, contracts, runtime, CI, data and deployment evidence | Dated audit, source references, limitations and no unsupported completion claims | Source audit and traceability artifacts exist; audit must be refreshed as implementation evolves |
| 2 — Product and technical architecture | Product/domain boundaries, runtime topology, identity, data ownership, distribution policy and detailed contracts | Contract conflict register closed; contract guard passes; architecture decisions approved | Partially complete; Revision 1.1 is proposed closeout, not yet merged |
| 3 — Technical foundation | Read-only inventory, canonical FK verification, roles, local PostgreSQL rehearsal, migration/rollback design | Disposable PostgreSQL tests and reviewed migration/rollback plan; Staging action separately approved | Not accepted; do not infer Staging provisioning or migration |
| 4 — User and developer system | Canonical identity, developer organizations, memberships, invitations, verification, ownership and tenant isolation | Positive/negative authorization tests and Staging evidence where required | Partial implementation; source/CI evidence must be mapped per capability |
| 5 — Marketplace core | Public catalogue, search, categories, collections, detail pages and projections | API/UI round-trip, SEO, locale, cache and projection tests | Partial; do not call marketplace core complete |
| 6 — Developer publishing | Developer workspace, immutable localized revisions, submission, declarations/version metadata, APK intake and Listing media intake/management | Submission snapshot immutability; tenant-scoped upload/quarantine lifecycle; provenance and failure-path tests; full format/digest/scanner boundary; approved media-slot policy; responsive desktop/mobile browser parity; Staging acceptance | PRs #84, #105, #112–#115, #118 and #119 are merged; PostgreSQL integration and responsive desktop/mobile E2E tests pass. Responsive browser parity is verified for submission and media upload. Round 6 remains NOT complete pending full format decoding/streaming digest and trusted scanner evidence, approved media-slot policy and Staging acceptance; no native mobile developer app is claimed |
| 7 — Review and moderation | Publisher/app verification, review queues/decisions, reports, copyright/takedown, appeals and release approval | Independent staff authorization/runtime, state-machine, conflict-of-interest, step-up, append-only audit and privilege-separation tests | Not implemented end-to-end. RBAC permission catalog/role seeds merged in PR #83; reviewer workflow remains open |
| 8 — User interactions | First-party reviews/ratings, publisher responses, bookmarks, follows, reports and user library; arbitrary comments/threaded discussion explicitly deferred from V1 | Review lifecycle, abuse, privacy, staff moderation, rating aggregation, projection/cache and API/UI E2E gates | Review/response source, private API, moderation console, public projection and automated PostgreSQL/API/browser E2E/concurrency foundations are implemented in merged PRs #153–#159; PR #160 closes remaining publisher-response concurrency and staff-console E2E acceptance. Runtime Staging/cache/relay, actual DB-role grants, migration application, legal/privacy retention and final V1 acceptance remain separate open gates; not launch-ready |
| 9 — Distribution | Verified Android APK provenance, scanning, signer continuity, authorization, CDN delivery, update metadata and withdrawal; iOS official store/TestFlight | End-to-end release, download, revocation, takedown and recovery evidence | Not accepted |
| 10 — Security and operations | Threat controls, privileged operations, audit, support, analytics, alerts, incident and recovery runbooks | Least-privilege evidence, operational drills, alert and recovery verification | Not accepted |
| 11 — Full integration testing | E2E, tenancy, security, performance, compatibility, migrations, cache, failure/recovery and accessibility | Critical defects resolved or explicitly accepted; reproducible test report | Not started/accepted |
| 12 — Deployment and V1 closure | Production readiness and deployment under separate approval | Monitored release, backup/recovery proof and signed product/security/legal V1 acceptance | Not authorized; no production actions implied |

## 3. Round 6 / Round 7 boundary

- Round 6 contains developer listing submission with immutable localized snapshots, private APK intake/quarantine, and Listing media intake plus draft-revision media management. PRs #84, #105, #112–#115, #118 and #119 implement these source/API/UI foundations and automated tests. Responsive browser E2E covers submission and media upload at desktop/mobile widths; this does not claim a separate native mobile developer app. The 16-byte MIME signature check is only an intake prefilter; full decoding, streaming digest and trusted scan evidence are not complete. Round 6 remains open until trusted validation/scanning boundary, product-approved media-slot policy and Staging acceptance are evidenced.
- Round 7 consumes immutable submissions from Round 6 and implements reviewer operations. Review routes must run in a separate Staff Review Worker with a distinct database credential and least-privilege role. The Developer Worker must not receive staff decision privileges.
- Round 7 does not absorb artifact scanning, release orchestration or distribution. Those remain separately tracked in Rounds 6/9, with listing, artifact, release and distribution states remaining independent.
- A listing approval is not package/security approval, release approval, or permission to distribute.
- Changes requested must preserve the submitted snapshot and review history. Developer remediation creates a new revision and a new submission; it never edits a submitted revision.

## 4. Evidence and status vocabulary

Use the traceability register status vocabulary consistently:
- `not_audited`: no sufficient current source inspection.
- `implementation_missing`: required path not found in inspected scope.
- `partially_implemented`: some layers exist but workflow/acceptance is incomplete.
- `implemented_unverified`: runtime code appears wired but no passing relevant test evidence.
- `automated_tests_passed`: relevant tests passed on the cited exact commit/PR head; does not mean merged, deployed or Staging accepted.
- `staging_verified`: named Staging environment, commit, test run and reproducible evidence exist.
- `accepted`: accountable product/security/operations owners accepted the evidence.
- `deferred_by_scope`: explicitly excluded by this master contract.

Every traceability record must include current source paths, API/route, schema, authorization, cache/event behavior, tests, exact evidence commit, open blockers, target round and whether the evidence is branch-only, merged, or Staging. Do not reuse a stale snapshot commit as if it were current evidence.

## 5. Cross-contract invariants

- One Globe project, one canonical account identity; no parallel staff or developer identity system.
- Do not modify Payload core or Better Auth core; use the approved integration boundary.
- Keep public approved projections separate from private drafts, submissions, reviewer evidence, quarantined artifacts and identity data.
- Keep listing revision, app version, artifact scan, release and distribution source state machines separate.
- All sensitive transitions are authenticated, authorized, object-scoped, idempotent where retryable, concurrency-safe and audited.
- Use transactional outbox for source mutation events; prove atomicity in PostgreSQL integration tests.
- Reviewer, security approver, release approver and submitter separation must be enforced server-side and tested negatively.
- Private endpoints use no-store caching, request IDs, rate limits, CSRF/origin controls and safe error envelopes.
- No migration against shared Neon, Staging/Production deployment, secrets, DNS, R2 exposure, Worker binding or external side effect without explicit approval.
- No PR is merged without explicit user authorization; never merge another engineer's PR.
- Code/CI, Staging verification, Production deployment, and product/legal/security acceptance are distinct statuses.

## 6. V1 scope and exclusions confirmation

V1 requires a trustworthy discovery-to-publishing-to-review-to-safe-distribution loop, including moderation, appeals, audit, privacy, accessibility, localization, analytics integrity, operations and recovery. Paid checkout, subscriptions, seller payouts, marketplace-owned BD/BG ledger, BG rewards, unrestricted on-chain transfers, advanced personalization and a dedicated search cluster remain excluded unless separately contracted and approved. iOS distribution remains App Store/TestFlight by default; direct Android distribution is limited to supported and legally eligible regions and verified packages.

## 7. Current closeout decision

At this revision, the contracts are reconciled as a proposed authoritative baseline, not evidence that all rounds are implemented. PR #84 is open and unmerged. Its reported CI pass applies to its exact head only. PR #83's staff RBAC foundation is merged, but no complete staff review workflow is evidenced. Artifact intake, reviewer runtime, release/distribution and the remaining catalogue/user interaction surfaces are still open. No Staging or Production acceptance is claimed.


## Round 10 implementation progress (2026-12-11)

PR #172 (`round-10/incident-recovery-ops`) adds the first incident-command and recovery operations tranche on the existing Staff Review Worker: staff-only health/list/detail/create/update APIs; read/manage capability gates; action-bound step-up for mutations; HMAC staff-audit append in the same transaction; append-only incident event trigger; optimistic concurrency and idempotency fingerprint checks; forward-only lifecycle; active commander validation; health aggregation for incident severity, support backlog and overdue SLA cases, notification dead letters and expired leases; OpenAPI and route-policy entries; lifecycle tests; and incident/backup-restore runbooks with ten scenario playbooks.

**Status: IN_PROGRESS / CI PENDING / NOT MERGED.** The branch has not been Staging-verified. Neon PITR/retention, R2 protection, escalation roster, external alert thresholds, measured restore RPO/RTO, Staging restore/tabletop rehearsal, distribution HMAC audit integration, and authorization/idempotency integration coverage remain OPEN or BLOCKED. Proposed Neon planning objectives (RPO ≤15 minutes, RTO ≤4 hours) are unapproved and unverified, not service guarantees. SQL remains draft-only; no shared Neon migration or deployment is authorized.

## Round 9 implementation progress (2026-12-10)

PR #163 implements the first code foundation for Phase 4: draft schema reconciliation and provider-job/evidence/cost/health tables (0041–0047), provider registry and capability policies, OPSWAT scheduled dispatch/polling, and fixture-tested VirusTotal Private and Ostorlab adapters. The scheduled Worker path currently activates OPSWAT only; VirusTotal Private and Ostorlab are contextual-only adapters and their scheduled job integration remains open.

Still open before Round 9 can close: qualify at least a second independent commercial multi-engine malware provider; wire all enabled providers through durable submission/polling and policy aggregation; extract and reconcile APK manifest package/version metadata (implemented through OPSWAT APK-manifest lookup), and implement signing-certificate extraction/continuity; complete separate security approval and quarantine promotion; implement signed downloads, release tracks, CDN/update metadata, takedown, withdrawal and rollback; and complete full lifecycle/E2E verification. APKs above the 32 MiB Worker-safe limit remain in manual review.

All new SQL remains draft-only. No shared Neon migration, production secret, paid vendor activation, real APK submission or production deployment is authorized by this implementation PR.

## Round 10 evidence update — PR #172 merged (2026-12-11)

PR #172 was squash-merged to `main` as `98734ace5f49bcde388969b4031e72bb8392b792` from exact head `b323ae200911d810f4500c72416363c61096eb81`. All six required exact-head checks passed, including backend PostgreSQL integration/migration validation, API/OpenAPI and route-policy checks, three Worker dry-runs, and developer/staff web build plus browser tests.

The incident-command and operational-health implementation is now **MERGED / AUTOMATED_TESTS_PASSED**. It is not Staging-verified or production-ready. Shared Neon migration, Worker deployment, HMAC key provisioning, R2/backup protection verification and operational drills were not performed.

Round 10 remains **IN_PROGRESS / NOT ACCEPTED**. Remaining gates include distribution state-transition HMAC audit integration (dependent on the actual Round 9 distribution lifecycle, which is not yet accepted), audit key provisioning and Staging append/verify/rotation rehearsal, external signed checkpoints or immutable off-database retention, Neon PITR/retention and R2 protection evidence, verified escalation roster/alert thresholds, approved and measured recovery objectives, Staging restore/tabletop rehearsal, staff analytics read/export role assignment, and analytics retention activation. Keep each owner-dependent item OPEN/BLOCKED; do not infer acceptance from the merge.


## Round 10 notification producer progress — 2026-12-11 (PR #176 merged)

The existing notification service has domain producers for requester-visible support responses, final listing-review decisions, final listing-appeal decisions, and listing changes-requested outcomes. PR #176 was squash-merged to `main` as `ffb7cbae975067c40f1e157878a1f9d4afd786d0` from exact head `eb5a275a6ef0ca9f260f61a2252e415062eb0ba3`. All three required exact-head checks passed: Backend CI, Globe Play Contract Guard, and Validate BrightGlobe backend.

The listing changes-requested producer writes a safe server-authored optional review notification to the canonical submitter in the same transaction as the review state, event and HMAC audit append, with a stable per-submission idempotency key. It does not disclose staff notes or private evidence. No schema change, new Worker, queue, dependency or provider activation was introduced.

This is partial notification coverage, not a complete notification catalog. Account/security, policy and app-update producers remain OPEN. No Staging send rehearsal or provider delivery acceptance is claimed; notification dispatch remains disabled until separately approved.

## Round 10 session-security notification hardening — PR #178 merged (2026-12-11)

PR #178 was squash-merged to `main` as `7cc131e14274fe37cdc19c61e6a7b317a2161de8` from exact head `c707469677cc87a4fe1e52d83b46473885795872`. The three required exact-head checks passed: Backend CI, Validate BrightGlobe backend, and Globe Play Contract Guard.

The existing session-revocation notification producer now uses a shared pure idempotency-key helper that sorts the revoked session-ID set and hashes its JSON representation with SHA-256. Tests cover order stability, distinct-set separation, opaque keys that do not expose session IDs, and rejection of empty/invalid input. The route continues to write the mandatory canonical-user inbox notice in the same transaction as the existing session deletion; this is not a Better Auth core change and does not add schema, Worker, queue, provider, or staff HMAC audit behavior.

Status: **MERGED / AUTOMATED_TESTS_PASSED / STAGING_NOT_VERIFIED**. This closes only the implementation/test hardening for user-initiated revocation of other sessions. Password reset/change, email/phone change, two-factor lifecycle, suspicious-login events, policy-version notifications, and app-update notifications remain OPEN pending real event sources and approved integration boundaries. Notification dispatch remains disabled pending a separately approved Staging send rehearsal. Round 10 remains **IN_PROGRESS / NOT ACCEPTED**; operational key provisioning, external audit checkpoints, Neon/R2 recovery evidence, escalation/alert ownership, approved RPO/RTO, and Staging recovery drills remain unresolved.

## Round 10 publisher-response notification — PR #179 merged (2026-12-11)

PR #179 ([publisher-response notifications](https://github.com/financingsoft/brightglobe/pull/179)) was squash-merged to `main` as `ed730839513e3ec90839f22397a6d68acc4ef53e` from exact head `b46da1f901bd5cb01eda36ac608d2fe8264c9ed5`. Backend CI, Validate BrightGlobe backend and Globe Play Contract Guard all passed on that exact head. Backend validation included TypeScript strict typecheck, PostgreSQL integration tests, migration validation, OpenAPI validation and three Worker dry-runs.

When staff moderation approves a publisher-response revision, the canonical author of the published review receives an optional `review.publisher_response.published` inbox notification in the same PostgreSQL transaction as response publication, review projection update and HMAC audit append. The notification is server-authored and does not expose the publisher's response body or internal moderation notes. The idempotency key is scoped to the response and approved revision, so concurrent/replayed approvals produce one notice while a later newly approved revision can produce one new notice. Rejected edits do not notify.

Status: **MERGED / AUTOMATED_TESTS_PASSED / STAGING_NOT_VERIFIED**. No schema, migration, Worker, Queue, vendor or provider change was introduced. Email remains opt-in and dispatch remains disabled pending the separately approved Staging rehearsal.

## Round 10 private notification inbox UI — PR #180 merged (2026-12-11)

PR #180 ([private notification inbox UI](https://github.com/financingsoft/brightglobe/pull/180)) was squash-merged to `main` as `ad43cf2ecf540b7d1fcb1aa7798458626975dfd2` from exact head `30811f0437b1becdcdcfffd512d095a281f38f6c`. All five exact-head checks passed: Backend CI, Marketplace Contracts and Route Policies, Globe Play Developer Portal, Globe Play Public Read API, and Globe Play Staff Review Console. Validation included locale catalog checks, Globe Play Web TypeScript and build, public API typecheck/tests/Worker dry-run, backend TypeScript/PostgreSQL integration tests and three Worker dry-runs, plus developer portal and staff-console browser checks.

The localized `/[locale]/notifications` account page supports `en` and `zh-CN`, uses the existing Better Auth session and authenticated `playUserApi`, displays the current canonical user's inbox/unread count, marks owned notifications read, and manages optional email preferences. The page is dynamic/noindex and private no-store. Account identity is rechecked after mutations so stale responses cannot update a newly selected account's UI state. Required account/security notices are clearly non-disableable. The route is registered in `docs/PLAY_ROUTE_POLICY_MANIFEST.json` as authenticated, private-no-store and noindex.

Status: **MERGED / AUTOMATED_TESTS_PASSED / STAGING_NOT_VERIFIED**. No backend schema, migration, Worker, Queue or provider change was introduced. Email dispatch remains disabled pending the separately approved Staging send rehearsal.

## Round 10 Neon recovery metadata observation — 2026-12-11

Read-only inspection of the connected Neon account found one project (`plain-queen-39689119`) on the Free plan with `history_retention_seconds=21600` (6 hours, the Free-plan maximum). Its `production` root/default branch and `staging` child branch were both archived and `protected=false` at observation time. Official Neon docs state that idle branches auto-archive and auto-unarchive on first access; archive is not deletion. Branch protection is a paid-plan feature. The project-to-repository environment binding is inferred from branch names and remains pending owner confirmation.

Evidence was recorded in `docs/runbooks/GLOBE_PLAY_ROUND_10_BACKUP_RESTORE.md` (commit `657f2e16e6d2d49e899adee577d0569bb507080f`) and the Round 10 execution contract (commit `31ea002e267e5ddfc475241899c3f5d5dd599104`). No branch was queried or awakened, no restore was run, no project setting/plan/branch protection was changed, and no R2 operation was performed.

Status: **PITR_HISTORY_WINDOW_METADATA_VERIFIED / RPO_RTO_NOT_DEMONSTRATED / BRANCH_PROTECTION_BLOCKED_BY_FREE_PLAN / STAGING_RESTORE_REHEARSAL_BLOCKED**. Six hours of history is not proof of a 15-minute RPO or 4-hour RTO. R2 protection remains unverified. Owner confirmation of project binding and any plan/cost decision are required before operational changes.

## Round 10 Cloudflare R2 and Worker resource observation — 2026-12-11

Read-only Cloudflare inventory found four R2 buckets in the connected account (`fanshut`, `globe`, `luckread-w01-assets-placeholder`, `openthem`). None of the four Globe Play artifact bucket names declared in `backend/wrangler.marketplace.jsonc` exists. The existing `globe` bucket is bound to `static.openthem.com`, has no bucket-lock rules, and has only multipart-abort and `tombstone/` purge lifecycle rules; it must not be repurposed for Globe Play artifacts. The `globe-play`, `globe-play-staging`, `globe-play-private`, and `globe-play-private-staging` Worker scripts are tagged `provisioned-not-activated`; each has one upload-triggered percentage deployment record, but the top-level deployment ID is empty, no route is configured, and script settings return no bindings.

Evidence recorded in `docs/runbooks/GLOBE_PLAY_ROUND_10_BACKUP_RESTORE.md` (commit `ecd5666d7859b37a48555b06ccc7ead33d94d9c1`) and Round 10 execution contract (commit `86ad1ef1cf28c3ea5439820932fc8a5079808891`). No buckets, lock/lifecycle settings, Worker bindings, scripts or deployments were created or changed.

Status: **GLOBE_PLAY_R2_ARTIFACT_STORAGE_NOT_PROVISIONED / WORKERS_NOT_ACTIVATED / STAGING_RESTORE_REHEARSAL_BLOCKED**. Environment/resource mapping and owner-approved provisioning/activation plan required before any write. Existing `globe` bucket is explicitly excluded as a substitute.

## Round 10 Cloudflare alerting and escalation evidence — 2026-12-11

Read-only Cloudflare account inspection found two enabled default alert policies only (image-resizing notification and billing-budget alert), no webhook destinations, no PagerDuty service, and no alert history. The generic default email destination is not a verified Globe Play on-call roster. No application-specific Worker error, R2 storage/quarantine, Neon recovery or incident-severity thresholds are configured. Evidence recorded in the backup/restore runbook (commit `d434e23106ea0d40abe08b36d5b294946094ccfa`) and Round 10 execution contract (commit `7dfee6cb69b0f31e2cfcb43b1068253d7dcbdea3`).

Status: **INCIDENT_ESCALATION_ROSTER_OPEN / ALERT_THRESHOLDS_OPEN / TEST_DELIVERY_NOT_PERFORMED**. Owner decision required for on-call contacts, severity thresholds, acknowledgement/quiet-hours expectations and delivery channels. No alert policy, destination or test notification was created or changed.

## Round 10 notification page localization correction — PR #181 merged (2026-12-11)

PR #181 ([notification metadata localization](https://github.com/financingsoft/brightglobe/pull/181)) was squash-merged as `eb38a7b39170926468ae15b5b5b0fad9937d8340` from exact head `2b5dbd73141b50a4c76126a61ebee28f1a2c4a97`. All five exact-head checks passed: Backend CI, Globe Play Staff Review Console, Globe Play Developer Portal, Globe Play Public Read API, and Marketplace Contracts and Route Policies.

The notification page eyebrow, title and description now come from the `notifications` locale namespace, and `generateMetadata` produces the localized title while preserving `noindex`. The route policy manifest note was updated in the same PR. Status: **MERGED / AUTOMATED_TESTS_PASSED / STAGING_NOT_VERIFIED**.

## Round 9 release lifecycle remains unintegrated — Round 10 dependency record (2026-12-11)

Source audit confirms current `main` lacks the release lifecycle service, artifact promotion service, public distribution Worker/config and release migration draft. The old `round-9-artifact-security-release` branch contains these implementation files but is 73 commits ahead / 35 behind `main` and has no open PR. It is retained as a mature-code reuse candidate only; it is not accepted, tested against current `main`, or integrated. Its configured R2 buckets are also absent from the connected Cloudflare account, and the corresponding Workers are provisioned-not-activated without bindings.

Do not infer app publication from app-version creation, upload or quarantine, and do not connect app-update notifications until a rebaselined release/distribution state machine is merged and verified. Preserve the branch for source-level reuse; do not wholesale merge or reimplement without evaluating its code. Status: **ROUND_9_RELEASE_DISTRIBUTION_OPEN_NOT_ACCEPTED / APP_UPDATE_NOTIFICATION_BLOCKED**.

## Round 10 acceptance status and owner gates — 2026-12-11

**Overall: IN_PROGRESS / NOT ACCEPTED.** Merged implementation PRs and exact-head CI are complete for the code currently on main; Staging and Production are not accepted. The Round 10 execution contract now contains the detailed owner-role/next-action register.

Implemented and CI-verified on main: staff RBAC/four-eyes and step-up controls; HMAC audit chain and incident command API; support case lifecycle/SLA; privacy-minimized analytics ingestion; notification reliability and the currently supported domain producers; localized private notification inbox UI; route/OpenAPI/contract guards and relevant backend, PostgreSQL, Worker dry-run and E2E checks.

Remaining BLOCKED: account lifecycle notifications beyond explicit session revocation; policy-change and app-update notification producers; Round 9 release/distribution lifecycle integration; external signed audit checkpoints; Neon restore rehearsal and approved RPO/RTO; missing Globe Play R2 artifact buckets/Worker bindings; incident on-call roster and alert thresholds; formal named staff privilege approvals; and controlled Staging notification dispatch rehearsal. Individual accountable owners still need assignment. Do not mark Round 10 CLOSED/ACCEPTED until the detailed register's next actions are completed and evidenced.

## Round 9 release rebaseline — Round 10 dependency update (2026-12-11)

The historical `round-9-artifact-security-release` branch is 73 commits ahead / 42 behind current main. It is retained as a source-reuse candidate only; its old `0048` migration conflicts with the current mainline sequence and must not be wholesale merged. Current main has newer APK scan/security drafts `0041–0050`.

This rebaseline branch repairs malformed `0049_marketplace_artifact_security_release_gate.sql`, adds signer continuity and post-promotion original-quarantine-object assertions, and extends Backend CI to execute `0041–0050` in order against disposable PostgreSQL. This remains draft validation only and does not run a shared Neon migration.

**New hard blocker:** the current APK poller explicitly says no production-grade APK signature verifier is approved and records `signer_fingerprint_not_verified`. Therefore a valid-looking 64-character fingerprint cannot satisfy the release signer gate. No hosted release may be approved, activated or downloaded until a real verifier binds signature evidence to the exact APK hash and original quarantine object version. The historical release code also needs shared HMAC audit-chain integration, aggregate-version concurrency, scheduled/halted transitions, beta tester entitlements, app/publisher publication-state enforcement and actual R2 custom-metadata verification before it can be safely ported.

Status: **ROUND_9_RELEASE_NOT_ACCEPTED / APP_UPDATE_NOTIFICATION_BLOCKED**. App-update notification recipients must come from an explicit product-approved subscription model; bookmarks/follows are not assumed to be update subscriptions. No shared Neon migration, Staging/Production Worker activation or R2 provisioning is authorized.


Mature-code reuse candidate identified for the missing signer verifier: [`avast/apkverifier`](https://github.com/avast/apkverifier), Go implementation with v1/v2 and source support for v3/v3.1, downgrade protection and signing lineage. LGPL-3.0; seekable-reader/`apkparser` dependency. Not integrated or approved: must pass license, Android conformance, hostile APK, Go/WASM, Worker memory/CPU and bundle-size feasibility checks before adoption. Do not build a parallel verifier until this source-level evaluation is complete. The release gate remains closed meanwhile.

Cloudflare runtime feasibility note: Workers supports precompiled Wasm; no Wasm threads; WASI remains experimental; per-isolate memory is 128 MB (shared JS/Wasm) and uncompressed bundle size is capped at 64 MiB. A seekable R2 range-reader could avoid whole-APK buffering for `avast/apkverifier`, but this is only a hypothesis until CPU, range-subrequest, memory, bundle-size and malicious-archive tests prove feasibility. No new Worker/VPS is authorized.


## Round 10 APK security gate repair — PR #182 merged (2026-12-11)

PR #182 ([repair APK security gate and validate scan drafts](https://github.com/financingsoft/brightglobe/pull/182)) was squash-merged as `fc1a6733f77c8ffe9e0ce8ff244a39a8f4a2635a` from exact head `992490561a7154d872f4dbee4211db240e655486`. All three exact-head checks passed: Backend CI, Validate BrightGlobe backend, and Validate Marketplace Contracts and Route Policies. Backend CI executed APK scan/security drafts `0041–0050` sequentially on ephemeral PostgreSQL, including the repaired `0049` migration and assertions, backend unit/PostgreSQL tests, OpenAPI validation, and Worker dry-runs.

The `0049` signer-continuity verifier now accepts an unchanged valid signer, requires proof-of-rotation and lineage when the signer changes, and fails closed on malformed previous fingerprints. Publication/security regression checks resolve the original quarantine object version from `approvedStoragePromotion.sourceStorageObjectVersionId` after promotion. This does not make the drafts production migrations and does not approve a signer-verifier runtime.

Status: **MERGED / EXACT_HEAD_CI_PASSED / DRAFT_SQL_EPHEMERAL_PG_PASSED / NO_SHARED_NEON_MIGRATION**. Globe-hosted APK release remains blocked pending production-grade signer verification and the remaining release lifecycle security gaps.


Signer verification evidence contract is now explicit: the structured verifier proof must bind verified status, verifier version, signature scheme, signer fingerprint, exact APK SHA-256, original quarantine object version, evidence digest and verified timestamp. Artifact, scan-run and provenance signer fingerprints must match. A signer change is accepted only with validated rotation proof/lineage including the prior approved signer. Continuity is based on the latest prior artifact that is both approved and clean, not rejected/pending uploads. Fingerprint shape alone cannot produce a clean scan result.


Current accepted APK signature schemes are v1/v2/v3/v3.1 only. v4 remains blocked until a verifier can validate the separate `.idsig` evidence and bind it to the exact APK.


## Round 10 signer provenance fail-closed hardening — PR #183 merged (2026-12-11)

PR #183 ([fail closed without bound APK signer evidence](https://github.com/financingsoft/brightglobe/pull/183)) was squash-merged as `e0ab7f80f9dc4045bf3614ff66a12e1b07c33cde` from exact head `64c34166672ea51c355520c15a0fb0d63e598358`. All five exact-head checks passed: Backend CI, Validate BrightGlobe backend, Globe Play Contract Guard, Globe Play Staff Review Console, and Globe Play Developer Portal.

The scan poller no longer treats a fingerprint-shaped string as verified signer identity. A clean verdict now requires structured evidence bound to the exact APK SHA-256, original quarantine object version, artifact signer fingerprint and scan-run signer fingerprint, with verifier version, supported scheme, evidence digest and timestamp. Signer rotation is checked against the latest prior artifact that is both approved and clean, and must include the prior signer in a validated lineage. PostgreSQL 0049 gate/reconciliation/revocation logic enforces the same provenance binding, including after approved-storage promotion. Only APK schemes v1/v2/v3/v3.1 are accepted; v4 remains blocked pending .idsig verification support.

Status: **MERGED / EXACT_HEAD_CI_PASSED / FAIL_CLOSED_PATH_VERIFIED**. This is evidence validation hardening only; no production-grade APK signature verifier has yet been integrated, and hosted APK release remains blocked.



## APK signer verifier source audit and next POC — 2026-12-11

The private scanner buffers each APK into a JavaScript ArrayBuffer (32 MiB cap). Any verifier must avoid another full-file copy where possible and demonstrate headroom under Cloudflare's 128 MB isolate-memory and 64 MiB uncompressed-bundle limits.

Source review does not approve apksig-go for production: its v2 public-key mismatch check compares the certificate key to itself; v3 lineage decode errors are ignored and the latest lineage signer is not bound to the active signer; v4 does not recompute the APK Merkle root; no committed APK fixture corpus is present for optional cross-validation; and ZIP entry allocations are not strictly bounded. droidsaw-apk is a BSD-3-Clause research candidate with fuzz/Kani coverage but has broad YARA-X dependencies, whole-APK memory use, RSA-only v1 and no demonstrated Worker Wasm build.

Avast apkverifier is the primary POC candidate because of its mature Android apksig test corpus and v1/v2/v3/v3.1 + rotation support. It is LGPL-3.0 and source review found a v3 max-SDK comparison typo that must be patched and regression-tested. Next: isolated Go/Wasm POC using a bounded JS-backed ReadSeeker, official Android fixture matrix, malformed ZIP tests, and measured CPU/memory/bundle size. Legal review is required before shipping. No new Worker or production activation. v4 remains blocked until .idsig and APK Merkle-root verification are both implemented.


## Round 10 isolated APK verifier Wasm POC — 2026-12-12

A non-runtime Go/js-wasm experiment now exists at `backend/tools/apk-verifier-poc/` with a dedicated CI workflow. It pins Avast apkverifier, applies the exact v3 max-SDK source correction in a temporary checkout, runs the upstream Android apksig fixture suite, builds the verifier as js/wasm and smoke-tests a known v3 rotation fixture from Node using a bounded JS-backed ReadSeeker. This does not integrate the verifier into the backend Worker and cannot produce marketplace signer evidence. Cloudflare workerd, complete Worker bundle size, CPU, peak isolate memory, concurrency, malformed ZIP limits and LGPL legal approval remain open gates. v4 remains blocked pending `.idsig` and APK Merkle-root verification.


### PR #184 isolated verifier POC verification evidence — 2026-12-12

PR #184 was squash-merged as `7bb3883949547a9fe136a44cc74cba3fbe050579` from exact head `b2c61ea49095b1ac6959d1ed9349419382313571`. All four exact-head checks passed: isolated Go/Wasm verifier POC, Backend CI, Validate BrightGlobe backend, and Globe Play Contract Guard. The POC ran the upstream Avast test suite against Android apksig fixtures, compiled the Go js/wasm verifier, and passed the Node v3 rotation fixture smoke test. Raw POC artifact sizes: Wasm 6,937,619 bytes; Go JS runtime 16,992 bytes; combined 6,954,611 bytes (~6.63 MiB). This is not the complete Worker bundle size. Native verifier tests and PostgreSQL integration tests passed; Worker dry-runs passed. No schema migration, R2 operation, credential activation, Staging deployment or Production deployment occurred.

**Remaining acceptance gates:** Cloudflare workerd runtime execution, complete Worker bundle size, real CPU duration, isolate peak memory including JS + Wasm allocations, bounded concurrency/load, malformed ZIP resource ceilings and LGPL-3.0 legal approval. The POC remains outside the backend runtime. No signer evidence from this experiment is accepted in marketplace data, and hosted APK release remains blocked.


## Round 10 local workerd verifier runtime experiment — PR #185 scope

The follow-on POC adds a local-only Wrangler/workerd fixture under `backend/tools/apk-verifier-poc/worker/`. CI will bundle the Go/js-wasm verifier with the Go runtime, start local workerd bound to 127.0.0.1, run two concurrent v3 rotation fixture requests, and verify a generated 16 MiB v1-signed APK. It records Worker startup and synchronous verification duration, Wasm linear-memory allocation and complete Wrangler dry-run bundle size. The Wasm memory value excludes JavaScript heap, request ArrayBuffers and isolate overhead; local workerd timing is not a production Cloudflare CPU measurement. No Worker deployment, production integration, API/schema change, provider activation or shared resource mutation is in scope.


### PR #185 local Cloudflare workerd verifier evidence — 2026-12-12

PR #185 was squash-merged as `3ba48cd092a1937e0195ebd7bfc8a06c83df94e4` from exact head `656d3199d83b5f107821f9fab7f4e9fc67db1fec`. All four exact-head checks passed: isolated Go/Wasm verifier POC, Backend CI, Validate BrightGlobe backend and Globe Play Contract Guard. Wrangler local workerd successfully initialized the Go/Wasm runtime and verified two concurrent Android apksig v3 rotation fixtures plus a generated 16 MiB v1-signed APK. Observed local values: Wasm startup 20 ms; large v1 verification 159 ms; Wasm linear memory 8,388,608 bytes; full Wrangler dry-run Worker bundle 7,005,605 bytes (~6.68 MiB). The v3 overlapping-client-request smoke passed; because verification is synchronous in one isolate, it is not parallel CPU or sustained-concurrency evidence. These are local workerd observations only: Wasm linear memory excludes JS heap, request buffers and runtime overhead, and local timing is not a Cloudflare production CPU/SLO result. No deployment or production integration occurred.

**Remaining acceptance gates:** total isolate-memory measurement, sustained load and concurrent large-APK behavior, ZIP expanded-size/decompression-bomb resource ceilings, CPU-limit testing on hosted Cloudflare, reproducible/pinned fixture generation, and LGPL-3.0 legal approval. The verifier remains isolated from marketplace scan evidence; APK release remains blocked.


### Round 10 — APK ZIP metadata resource preflight (POC-only; validation pending)

The next isolated verifier stage adds a bounded EOCD/ZIP64 entry-count scan and Go standard-library central-directory checks before Avast verification. Provisional POC-only limits are 10,000 entries, 64 MiB declared expanded size per entry and 128 MiB total; encrypted and multi-disk ZIPs are rejected. Test fixtures cover 10,001 entries and a metadata-only archive declaring over 128 MiB expanded content. These are not approved Marketplace policy limits and do not prove runtime decompression-bomb safety. Wait for exact-head CI before recording this stage as verified. Production integration, signer evidence and APK release remain blocked.


### PR #189 — APK ZIP metadata preflight verification

PR #189 was squash-merged as b71037ad06da483d672ae171239bbc2cbc6ebb16 from exact head 79c2437ca64e0149173c1d627f03197f0f880946. All four exact-head checks passed. The Go/Wasm wrapper now scans ZIP EOCD/ZIP64 entry counts before central-directory allocation and applies POC-only limits (10,000 entries, 64 MiB per entry, 128 MiB total declared expansion), rejecting encrypted and multi-disk archives. Local workerd rejected a 10,001-entry ZIP and a tiny archive falsely declaring more than 128 MiB expanded data before signature verification. Existing valid APK, malformed request, chunked over-limit and recovery tests passed. Actual compressed expansion/decompression-bomb behavior, ZIP64 edge cases, parser differential fuzzing, hosted total isolate memory/CPU and LGPL-3.0 legal approval remain open. These values are not approved product policy.


### PR #192 — actual compressed APK expansion evidence

PR #192 was squash-merged as 81ca3e3e54c748047d8e3e0a48edcaa162302eac from exact head 46b84a26e4ef3df4fafdde08cc0400dc10ba0460. All four exact-head checks passed. Local workerd verified a valid v1-signed APK with one 64 MiB expanded payload compressed to 68,268 bytes in 431 ms; Wasm linear memory was 8 MiB. A signed APK containing two 64 MiB compressed entries was rejected by the 128 MiB total expanded-size POC ceiling before signature verification. The 10,001-entry, declared per-entry size, malformed-input and streaming-overlimit fixtures remain green. This is bounded fixture evidence only, not comprehensive ZIP bomb coverage or hosted Cloudflare resource acceptance. ZIP64 edge cases, parser differential fuzzing, total isolate memory, hosted CPU and LGPL-3.0 legal approval remain open; POC limits are not approved product policy.


### PR #193 — ZIP64 compatibility evidence

PR #193 was squash-merged as 8eb9241e1fca9d0827f87156ffcd78d9e0c07338 from exact head ddb7e0f0d5798ff521b89a60548f8c8677c7b50e. All four exact-head checks passed. A valid v1-signed APK converted to ZIP64 end-of-central-directory format passed local workerd verification (144 ms observed); a ZIP64 archive declaring 10,001 entries was rejected before signature verification. This is bounded compatibility evidence only. Malformed ZIP64 offsets/comments, parser differential fuzzing, total isolate memory, hosted CPU and LGPL-3.0 legal approval remain open.


### PR #196 — native ZIP parser tests and fuzz evidence

PR #196 was squash-merged as b0ca704c9ecd09303e7ea941ed7e53731827e25a from exact head 007df9f8806aad98fca7f7b99f19208b734d9018. All four exact-head checks passed. ZIP metadata preflight was extracted into shared Go code with native tests for classic ZIP, ZIP64, trailing data and multi-disk rejection. The CI fuzz smoke ran for 3 seconds, executed 137,694 cases and found 9 new interesting inputs without a crash. This is a bounded smoke campaign, not exhaustive or differential fuzzing. Total isolate memory, hosted CPU and LGPL-3.0 legal approval remain outstanding.


### PR #199 — independent JDK ZIP parser cross-check

PR #199 was merged as 60e782acb5542b7b3b8070316263aed1940e3aad from exact head f557cef0c0a33e7a180d44a851b4349033547650. All four exact-head checks passed. JDK 21 ZipFile cross-checked classic ZIP, valid ZIP64, compressed 64 MiB, expanded-size, entry-count, invalid ZIP64 offset and total expanded-size fixtures. A known parser divergence is recorded: JDK ZipFile accepts the crafted multi-disk ZIP64 fixture while the Go preflight rejects it; the stricter Go rejection remains enforced by local workerd. This is bounded differential smoke evidence, not proof of Android apksig equivalence or exhaustive ZIP security. Hosted resource limits and LGPL-3.0 legal approval remain open.


### Round 10 analytics minimum-cohort hardening — implementation in progress

A follow-up to PR #201 applies a minimum cohort of five distinct signed-in canonical users to each developer analytics event total and UTC daily bucket. Buckets below the threshold are represented as `null`, distinct from an actual zero; anonymous-only events do not meet the threshold. Duplicate query parameters are rejected. This is a conservative privacy floor, not a complete defense against differencing across overlapping filters. Exact-head CI and review are required before this tranche is considered merged. No schema migration, Worker topology change, Staging deployment or Production action is included.


## Round 10 trusted analytics domain producers — implementation branch

The existing private client ingestion API remains limited to observable UI events. The existing bookmark, developer-follow, first-party review-submission and listing-report transactions now write their corresponding analytics event in the same PostgreSQL transaction. This ensures the business action and its metric either commit together or both roll back. Concurrent duplicate bookmark/follow attempts and idempotent report replays produce exactly one event. Event payloads contain only the event type, canonical actor reference, app reference where relevant and neutral metadata; no review/report text, copyright claimant details, evidence or session identifiers are copied into analytics.

PostgreSQL integration assertions cover the trusted event rows and idempotency behavior. Download authorization/start/completion, verified-install evidence and release-published producers remain OPEN because the accepted distribution/release workflow is not yet integrated. No new Worker, Queue, database, dependency or migration was added.


## Round 10 developer analytics dashboard — implementation branch

Added the private developer-console analytics page at `/organizations/{developerId}/analytics`. It consumes the existing tenant-scoped aggregate API, provides UTC date filtering (1–90 inclusive days), an optional app filter, eight aggregate metric cards and daily activity rows. The UI distinguishes suppressed values from zero, explains bot filtering and the download-vs-install distinction, and is responsive on desktop/mobile. Access remains server-enforced for active owner/admin/analyst memberships; the route is private, dynamic and noindex. The route policy manifest is updated. Aggregate-only CSV export is implemented client-side from the same role-authorized response, preserving SUPPRESSED/NOT_INSTRUMENTED states, formula-escaping text cells and excluding user/session identifiers. Staff-wide platform dashboard and CSV export are implemented behind `globe.play.analytics.read` and `globe.play.analytics.export`; draft 0043 registers both permissions without role assignments, so access remains BLOCKED pending staff-access governance. Download authorization/start/completion and verified-install cards explicitly show not instrumented until trusted server-side producers exist, rather than displaying false zero values. Those producers remain OPEN.


## Round 10 analytics raw-event retention — implementation branch

Added a 90-day online raw-event retention policy measured from server receipt time, with a daily 03:00 UTC trigger using the existing private Worker schedule. Cleanup is ordered by received_at and bounded to 10 batches × 1,000 rows per run; a backlog indicator is logged. Added the received_at index to the draft-only 0043 schema and SQL assertions, plus unit and PostgreSQL integration tests.

Safety gate: `ANALYTICS_RETENTION_ENABLED` is false in both base and Staging Wrangler config. The draft 0043 migration still has no worker DELETE grant. Do not enable the feature until the exact least-privilege retention permission and Staging migration/rehearsal are approved. This policy does not cover Neon PITR/backups or external archives, and no production data has been deleted.


## Round 10 staff-wide platform analytics

Added a permission-gated staff dashboard using the existing Staff Review Worker and console. The backend returns only global totals and UTC daily aggregates across all apps/tenants; bot and suspected automation traffic is excluded, cohorts below five distinct signed-in users are suppressed, and download/install/release metrics are explicitly unavailable until trusted producers exist. Dashboard reads require `globe.play.analytics.read`; CSV export requires both `globe.play.analytics.read` and `globe.play.analytics.export`. Both responses are private no-store and contain no raw events, user IDs, session IDs or tenant/app breakdown.

The capabilities endpoint returns only the current active staff principal's read/export booleans. Draft 0043 registers the two permission keys without granting either to a role. The console hides the tab and export control when the corresponding permission is absent. Actual staff access remains blocked until access-governance approval and a named least-privilege assignment.

## Round 10 analytics and access-audit evidence update — 2026-12-12

- PR #201 merged (66bacf9782688c2ff076764e35d16bfd5891a938): tenant-scoped developer analytics aggregate API with active owner/admin/analyst membership checks, strict UTC range/app ownership validation, private no-store responses, and bot/suspected traffic exclusion. No raw events or user/session identifiers are returned.
- PR #202 merged (0357eaaab111f99f0ded067f5f54cfd4b33d31b9): distinct canonical-user minimum cohort threshold of five for totals and UTC daily buckets; suppressed values are null, distinct from zero. This is not a complete differencing-attack defense.
- PR #207 merged (46de814afa8219ab172d9391f5e603ba7a771ae0): staff-wide aggregate dashboard and CSV export, separately gated by analytics read/export capabilities. Trusted download, verified-install and release metrics remain explicitly not instrumented; no staff role grants were created.
- PR #208 merged (3bf8f6e8583378e2bea2564f287bff6b9e8020b3): successful staff analytics reads and exports append HMAC-chain audit events in the same database transaction as the aggregate query. The endpoints fail closed when audit signing is unavailable. Audit metadata is limited to staff principal, action, UTC date range, aggregate scope and CSV format; no analytics rows, canonical user IDs or session IDs are stored.
- PR #208 exact-head Backend CI, Validate BrightGlobe backend and Contract Guard all passed. The post-merge main push Backend CI, backend validation and Contract Guard also all passed.

These merges establish automated implementation evidence only. Staff read/export permissions remain unassigned pending dual-control access governance; audit key provisioning/rotation and Staging rehearsal, external signed checkpoints, analytics retention activation, trusted event producers, and differencing-attack governance remain OPEN/BLOCKED. No shared Neon migration, production deployment, R2 provisioning or provider activation was performed. Phase 6 and Round 10 remain OPEN / NOT ACCEPTED.

## Round 10 incident authorization and idempotency test evidence — 2026-12-12

- PR #209 merged (feec699582d65fde43cdf21b8f152e0462b7ad22): added PostgreSQL integration coverage for incident creation/update replay, idempotency-key payload conflicts, optimistic version conflicts, forward-only lifecycle enforcement, and HMAC audit event uniqueness.
- Added negative route tests proving unauthenticated callers cannot access operations health, incident list/detail, create or update endpoints.
- Exact-head Backend CI, Validate BrightGlobe backend and Contract Guard passed; all three post-merge main push checks also passed.

This is automated authorization/workflow evidence, not a live staff-access grant, HMAC key provisioning exercise, Staging incident drill, or production recovery acceptance. Incident commander roster, alert thresholds, restore RPO/RTO and Staging recovery rehearsal remain OPEN/BLOCKED. Round 10 remains IN_PROGRESS / NOT ACCEPTED.


## Round 10 staff analytics principal-level query throttling

The staff-wide analytics read and CSV export endpoints now reuse the existing Staff Review Worker rate-limit binding with a second key scoped to the canonical staff principal, in addition to the existing IP-level request limit. Both aggregate reads and CSV exports fail closed with 503 when this rate-limit dependency is unavailable and return 429 when the principal quota is exceeded. Integration coverage exercises both paths. This is defense-in-depth only, not complete protection against differencing across overlapping date filters or multiple authorized principals; minimum-cohort suppression and access-governance controls remain in force.

## Round 10 incident RBAC and Step-up route-gate evidence — 2026-12-12

- PR #212 merged (2d36c40e4db74f26a7b7589428e487342ce2b0de), replacing PR #211 after PR #210 advanced main. The PostgreSQL integration fixture now creates canonical staff principals, a role, the registered incident.manage permission and an active assignment.
- Route integration assertions verify that an active staff principal without incident.manage receives STAFF_PERMISSION_REQUIRED, while a principal with incident.manage but no fresh session-bound second-factor grant receives STAFF_STEP_UP_REQUIRED.
- Exact-head Backend CI, Validate BrightGlobe backend and Contract Guard passed; all three post-merge main push checks passed.

This covers the missing-permission and missing-step-up denial paths. It does not demonstrate a successful live TOTP enrollment/challenge, valid grant consumption/replay rejection, production staff provisioning or Staging operational exercise. Round 10 remains IN_PROGRESS / NOT ACCEPTED.


## Round 10 incident route step-up single-use verification

Extended the merged #212 PostgreSQL incident integration fixture to cover invalid, wrong-session and wrong-operation grants, a valid incident-manage grant, and consumed-token replay denial. The test uses a separate canonical staff principal and asserts one incident plus one HMAC audit event from the single successful route request. PR #214 was squash-merged to main as `20dfed4cea015b20cb5e6f4991cc8b80d98a93cb`; exact-head Backend CI, Validate BrightGlobe backend and Contract Guard all passed, and all three post-merge main push checks passed. No shared Neon migration, real staff assignment, Better Auth core change or deployment occurred.
