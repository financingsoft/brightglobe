# Globe Play Mature Marketplace Contract — Cross-platform Benchmark Upgrade

**Status:** Supporting benchmark reference; consolidated delivery requirements are in the primary implementation plan.  
**Revision:** 1.0 · 2026-11-29  
**Repository:** financingsoft/brightglobe  
**Relationship:** The authoritative merged implementation contract and delivery checklist is `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` (Revision 1.1 contract-closeout proposal). This document is retained as the supporting benchmark/reference, not a competing plan. This reference alone does not authorize implementation or deployment.

## 1. Product objective and benchmark

Globe Play must deliver a credible, global, multi-platform application marketplace experience—not merely a catalogue or APK download site. Benchmark Google Play and Apple App Store on discoverability, trust, publishing, quality, release management, user library, support, privacy, and ecosystem operations.

This contract adapts mature practices; it does not copy platform-specific or proprietary mechanisms. It respects distribution restrictions and the legal/regional availability of each platform.

## 2. Cross-benchmark findings

| Capability | Google Play benchmark | Apple App Store benchmark | Globe Play requirement |
|---|---|---|---|
| Discovery surfaces | Search, categories, recommendations, charts, editorial surfaces | Today, Apps, Games, Search, editorial and event surfaces | Home, Discover, Search, Categories, Rankings, Editorial, Events, personalized surfaces |
| Product detail | Listing, media, ratings, compatibility, data disclosures | Product page, editorial presentation, ratings/reviews, privacy details | Comprehensive localized detail page, trustworthy metadata, clear device/platform/region availability |
| Quality & review | Policy review, testing tracks, pre-launch quality reports | Expert review, safety and privacy review, TestFlight for beta | Human review with evidence, automated checks, policy decision, appeal and test tracks |
| Publisher lifecycle | Developer account, team permissions, app/release management | App Store Connect roles, app submission, metadata/release | Verified publisher/org, roles, invitations, ownership changes, audit, onboarding |
| Release control | Internal/closed/open/production testing, staged rollout, managed publishing | TestFlight, release control, phased release where supported | Preview/test/beta/production tracks, staged rollout, scheduled/managed publish, pause/halt/rollback |
| App safety | Play Protect ecosystem, policy controls, signing and testing | Malware checks, privacy/security and review controls | Quarantine, scanner, provenance, signer continuity, risk review, safe download, incident/takedown |
| Reviews | Ratings, reviews, developer responses, moderation | Ratings/reviews, responses, report concerns | Verified-context reviews, abuse detection, moderation, publisher response, appeal |
| User retention | Updates, library, subscriptions and notifications | Updates, purchased/downloaded history and discovery | Library, saved/followed apps, version/update history, notification controls, device management |
| Monetization | Play Billing and developer commercial tools, subject to policies | Store commerce and in-app purchase policy | V1 no checkout; design clean future boundaries, do not misrepresent availability |
| Developer analytics | Acquisition, installs, performance, quality and release metrics | App analytics and product performance reporting | Privacy-conscious analytics, definitions, funnels, cohorting, export and data freshness |
| Editorial & events | Featured collections and promotion surfaces | Editorial, in-app events and curated surfaces | Human editorial program, themed collections, event listings, transparent promotional labeling |
| Localization/region | Country availability, listing experiments, device targeting | Storefront localization and regional availability | Region-aware catalog, localized metadata, price/availability placeholders only when supported, compliance disclosures |
| Accessibility | Platform accessibility expectations and tooling | Accessibility information and guidance | Accessibility metadata, keyboard/screen-reader/contrast/large-text QA and searchable attributes |
| Support & governance | Console support and policy appeals | App Store Connect/support and review appeals | User help center, publisher support, complaint/reporting, policy appeals, case SLA and audit |

## 3. Consumer experience — mandatory capabilities

### 3.1 Marketplace navigation and surfaces
- Mobile-first responsive web experience with coherent app-market navigation and search entry point.
- Home surface with curated collections, new releases, trending/quality charts, categories, editorial and event placements.
- Search with autosuggest, spelling correction, synonym/token support, localized query handling, filters, sort, pagination and clear empty/error states.
- Categories and subcategories with stable taxonomy and landing pages.
- Charts/rankings with explicit chart definitions (downloads/engagement/editorial/quality), region and time period; no fabricated metrics.
- Collections, seasonal campaigns and editor-curated pages.
- New, updated, popular, trending, indie, accessibility, privacy-focused and region-specific collections where data and editorial evidence support them.
- App detail page: icon, title, publisher, verified status, summary, full description, gallery, preview video, platform/device compatibility, version, last updated, size (when known), permissions/data/privacy disclosures, content rating, supported languages, region availability, release notes, support links, website, license/terms and report links.
- Similar apps and alternatives; comparison must use objective metadata and not imply endorsements.
- Deep links, shareable canonical URLs, SEO metadata, sitemap and schema markup.

### 3.2 Installation / access semantics
- Platform-specific distribution rules and device compatibility must be visible before user action.
- Android APK downloads only for approved, scanned, provenance-verified artifacts and legally supported regions.
- No unsupported iOS sideload claims: iOS access should direct to official App Store/TestFlight or explicitly approved eligible alternative distribution paths, with region-specific eligibility.
- Download authorization must be short-lived, revocable, logged, rate-limited and tied to approved artifacts.
- Download flow includes integrity metadata, file size, version, architecture/device compatibility, clear install instructions, and warnings where applicable.
- Distinguish click, download authorization, download started, download completed (if reliably measured), installation, and verified installation. Never label a click as an install.
- Update discovery: version changelog, latest stable, beta opt-in, update notification preferences and security-critical update notices.
- App library: saved/followed apps, update subscriptions, recently viewed, download history, device/platform-specific access and uninstall/retention controls.
- Download failure recovery, expired links, resumable delivery where feasible, CDN errors, retry guidance and support links.

### 3.3 Ratings, reviews, and community trust
- Rating and review eligibility rules, including rate limits and account-age/engagement safeguards as appropriate.
- Reviews linked to version/platform/locale where feasible; label verified usage only when evidence exists.
- Review sorting and filtering (recent, helpful, critical, version, locale), review summaries only when generated transparently and quality controlled.
- Helpful votes, developer replies, report abuse, spam/fraud detection, moderation queues, removal reasons and appeals.
- Review manipulation prevention: detect coordinated abuse, incentivized review violations, duplicate content, suspicious bursts and publisher self-review.
- Review history/edit policy and rating aggregation algorithm documented and versioned.
- Never reward users for positive ratings, reviews, click-throughs, installs or sentiment.

### 3.4 User-facing safety and privacy
- Content/app rating, privacy labels/data practices and permissions disclosure.
- Clear publisher identity, verification badge scope and status, support and privacy contact.
- Security report and copyright report paths; report categories, status and expected next steps.
- Privacy controls, consent management where needed, account deletion, data export and retention disclosure.
- User notifications are opt-in/manageable by category, frequency and channel.
- Accessibility: semantic landmarks, keyboard operation, focus order, screen reader, contrast, reduced motion, responsive zoom and test checklist.

## 4. Publisher / developer platform — mandatory capabilities

- Publisher onboarding, identity and business verification workflows, risk review, re-verification, verified status expiry and appeals.
- Organization/team management, role permissions, invitations, seat removal, MFA/step-up for sensitive actions, audit logs and ownership transfer.
- Developer workspace/dashboard with apps, review status, action-required queue, incidents, support, analytics and release calendar.
- App registration and ownership validation; package/bundle identifier uniqueness and ownership proof.
- App listing drafts, immutable localized revisions, preview, validation warnings, required-field checks, media asset specifications and save/publish status.
- Support for multilingual metadata, screenshots and content variants; locale fallback rules.
- Submission checklist, policy declaration, privacy declaration, permissions/data-use declaration, content rating questionnaire, intellectual-property rights and third-party asset licensing evidence.
- Artifact upload: resumable upload, private quarantine, checksum, file size limits, archive traversal/zip-bomb protection, MIME/magic validation, metadata extraction and virus/malware scanning.
- Artifact provenance: package identity, signing key/certificate fingerprints, signer continuity, version code/versioning constraints, manifest metadata and reproducible record of validation.
- Release channels/tracks: internal, closed beta, public beta where appropriate, production; tester groups/invite links; feedback; promote between tracks with explicit gates.
- Release management: immutable release snapshots, staged rollout percentages, schedule/managed publishing, rollout pause, emergency halt, withdrawal, rollback and release notes.
- Review response, support contact, appeals, review evidence and status timeline.
- Developer analytics and export: discovery, page conversion, download events, verified installs only when reliable, region/device/locale breakdowns, retention and update adoption where data permits.
- App listing experiments (future gated capability): sample-size/experiment policy, consent/analytics constraints, rollback and audit.
- Developer API/webhook: versioned schema, scoped tokens, rate limits, signature verification, retries, idempotency and documentation. API capability can be deferred but contract extension points required.

## 5. Review, policy, trust and safety operations

- Separate review processes for publisher identity, listing/content, artifact security and release eligibility.
- Independent state machines with explicit transition rules, immutable evidence and reason codes.
- Reviewer queue prioritization, assignment, SLA tracking, conflict-of-interest controls, reviewer notes, escalation and audit.
- Clear decision outcomes: approved, changes requested, rejected, suspended, withdrawn, appeal pending, appeal resolved.
- Policy catalog/versioning, developer-facing policy explanations, grace period/notice where appropriate, enforcement consistency and appeals.
- Copyright/IP notice and takedown process, counter-notice/appeal where legally appropriate, repeat infringer policy, evidence retention.
- User safety/content moderation for review text/media, reports, spam, malicious links and impersonation.
- Risk controls: fraud, malware, impersonation, deceptive metadata, harmful content, privacy violations, counterfeit apps, unauthorized IP, review manipulation and publisher abuse.
- Incident playbooks for malware, compromised signing keys, malicious updates, data leaks, fraudulent publisher, emergency delisting, user notification and recovery.
- Two-person approval for sensitive security, privileged access, artifact release exceptions, account ownership transfer, takedown reversals and emergency policy override.
- Admin RBAC separated across support, reviewer, security, editorial, finance (future), policy and system administrator; avoid blanket admin access.
- Audit events append-only, queryable and exportable; sensitive data minimization.

## 6. Discovery and ranking policy

- Define separate, explainable ranking systems for search relevance, trending, category charts, editorial and personalized recommendation.
- Search ranking signals may include textual relevance, category, compatibility, quality, freshness and legitimate engagement; prohibit purchased/fraudulent signals.
- Trending charts use documented windows, deduplication, bot filtering, region and category normalization.
- Editorial content requires editorial accountability and conflict-of-interest disclosures; paid placements visibly labeled and separated from organic results.
- Recommendation controls: user feedback (hide/not interested), diversity, novelty, relevance, safety and age/region constraints; no dark patterns.
- Ranking evaluation: offline quality metrics, diversity, exposure fairness, abuse resistance, freshness, latency, explainability, rollback and audit.
- Search and ranking must not expose private publisher/user data.
- Launch with simple, measurable ranking (Postgres search + transparent rules) rather than premature dedicated search infrastructure; design upgrade path.

## 7. Platform, data and architecture requirements

- Dedicated marketplace service/runtime and isolated environment; do not casually mutate existing Globe Worker or canonical account service.
- Preserve canonical identity integration and strict tenant isolation. Use canonical account identity; do not create duplicate marketplace accounts.
- Explicit domain ownership and schemas: publishers, apps, listing revisions, media, submissions, reviews, artifacts, releases, tracks, installs/download events, reviews/ratings, reports, collections, taxonomy, notifications, analytics, audit and support.
- Tenant-scoped authorization on every object, action and data query; deny-by-default and negative tests.
- Stable IDs, idempotency, concurrency-safe state transitions, transactional outbox, deduplication and versioned events.
- Separate public catalog projections from sensitive operational tables; cache public data only; invalidate caches on moderation, withdrawal, privacy and release state changes.
- R2 quarantine and approved-artifact stores separated by policy, access control and lifecycle. Private by default; never expose unscanned files.
- Signed download URLs short expiry, revocation/withdrawal propagation and CDN cache invalidation.
- API contracts (OpenAPI), standard errors, correlation IDs, observability, metrics, tracing, alerts, rate limits, abuse controls and readiness checks.
- Database migration ownership, staged migration rehearsal, rollback strategy, backup/restore, retention and deletion policies.
- Feature flags and kill switches for download distribution, ranking, review intake, submissions and rollout.
- Do not use Payload core or Better Auth core modifications; if CMS integration is required, keep Payload schema/runtime ownership isolated and validate adapter/runtime compatibility. CMS/editorial data must not bypass app review or release approval.

## 8. Monetization and commercial scope

V1 does not require app checkout, subscriptions, developer payout, ad network, commerce or BD reward activation. However, contracts must preserve clean future extension boundaries:
- Store commerce, billing, refund, subscription, seller-of-record, tax, payout, fraud, sanctions and regional legal requirements require a separately approved contract and readiness gate.
- Sponsored placement must be labeled, separated from organic ranking and auditable.
- No marketplace-owned token/reward ledger; no direct writes to BD/BG ledger or balances.
- External ratings, reviews, installs, sentiment, redirects and download clicks cannot be reward-eligible.
- Monetization capability and region/platform eligibility must be explicit rather than assumed.

## 9. Editorial, content and promotional tools

- Editorial CMS or compatible content management for articles, guides, app spotlights, collection pages, events, banners and localized campaign content.
- Editorial drafting, review, scheduling, publishing, version history, rollback and role separation.
- Publisher promotions and paid placements must be clearly marked, time-limited, approved and measured with disclosure.
- App events support title, localized description, date/time/region, media, links, eligibility and expired-event handling.
- Editorial placement must not grant security/review approval.

## 10. Notification, support and operations

- Notifications for review status, requested changes, release, security incidents, updates, publisher verification, account security and support cases.
- User preference center, unsubscribe controls, push/email/web channels and delivery status.
- Help center, searchable FAQs, contact/support tickets, triage categories, attachments safely handled, status timeline, SLA, escalation and feedback.
- Operations dashboards: queue depth, review SLA, scanner failures, download errors, abuse reports, incidents, rollout health, cache invalidation, event lag and data integrity.
- Incident communications, service status page (future or launch scope), runbooks, on-call/ownership and post-incident review.

## 11. Analytics and metric integrity

Define a metric dictionary and event schemas before implementation:
- Discovery: impressions, search queries, search-result position, click/detail views, collection engagement.
- Publisher: listing conversion, submission time, review turnaround, release adoption.
- Distribution: download authorization, download started/completed (only reliable evidence), verified install evidence (source/limitations documented), update adoption.
- Quality: crash/ANR data only from consented, supported telemetry integrations; do not fabricate or imply telemetry access.
- Reviews: volume, rating distribution, response rate, abuse/moderation outcomes.
- Operational metrics: latency, error rates, queue lag, scanner availability, release failure, takedown propagation and cache consistency.
- Privacy: minimization, aggregation thresholds, retention, access restrictions, deletion propagation and consent/region rules.
- Dashboard metric definitions, timestamps, data freshness, filters and export consistency must be testable.

## 12. Localization, regional and platform coverage

- Global-ready architecture with locale-aware URLs, metadata, search, dates, number formats and fallback behavior.
- Region/platform distribution matrix and policy restrictions; publisher declares availability and marketplace validates supported delivery path.
- Device/OS/architecture compatibility metadata; explain incompatible or unavailable app states.
- Localization workflow and quality review; untranslated content must be clearly indicated and fallback deterministic.
- Accessibility and safety disclosures localized; legal/privacy documents appropriate to region.
- Do not claim global availability until distribution rights, legal requirements, delivery and support for the region are verified.

## 13. Required testing and release gates

- Unit, integration, contract, migration, end-to-end, browser/mobile viewport, accessibility and localization tests.
- Cross-tenant and object-authorization negative tests.
- Search/ranking relevance, bot/manipulation, pagination, cache and stale-projection tests.
- Upload fuzzing, archive traversal/zip-bomb, MIME mismatch, malicious payload, scanner timeout/failure, callback spoofing, signer change and quarantine bypass tests.
- Signed URL expiry, revocation, download throttling, withdrawal and CDN cache invalidation tests.
- State-machine concurrency, idempotency, outbox replay, duplicate events, failure/recovery and rollback tests.
- Release rollout pause/halt/rollback and incident drill.
- Privacy retention/deletion and export tests.
- Performance targets must be explicitly measured in staging and agreed before production (p95 latency, search response, page rendering, download authorization, scanner throughput, event lag); no fabricated targets or claims.
- CI gate: formatting/lint, typecheck, unit/integration, API schema, migration validation, security/dependency scan and E2E gate as appropriate.
- Production launch requires explicit user approval; contract, CI success, staging validation, production deployment and legal acceptance are reported separately.

## 14. Delivery sequence and exit criteria amendment

Keep existing plan's cohesive Rounds 1–12. Expand scope and acceptance criteria; do not break into artificially small tasks.

- Rounds 1–3: audit, architecture/contract reconciliation, isolated foundation.
- Round 4: publisher/identity/tenant system.
- Round 5: public marketplace, search, discovery, categories, detail, editorial projections.
- Round 6: publisher listing and submission, media/artifact intake.
- Round 7: review, moderation, safety, policy and appeal.
- Round 8: user library, reviews, ratings, reports, interactions.
- Round 9: secure distribution, release channels, staged rollout, updates, rollback and takedown.
- Round 10: operations, support, analytics, notification, incident and privilege governance.
- Round 11: integrated product, security, accessibility, performance, localization and recovery testing.
- Round 12: release readiness, separately approved deployment and V1 acceptance.

### Mature V1 acceptance checklist
1. Consumers can discover, search, filter, compare, save/follow, review, report and access apps through supported distribution paths.
2. Public catalog has responsive mobile/desktop UX, SEO, localization, accessibility and coherent navigation.
3. Publisher onboarding, verification, team roles, listing revisions, submissions, release tracks, support and analytics work end-to-end.
4. Reviewers operate auditable queues and decisions with privilege separation, reason codes and appeals.
5. Package security and provenance prevent unscanned/unapproved artifact exposure.
6. Releases support test tracks, staged rollout, managed publishing, pause, rollback, withdrawal and emergency takedown.
7. Users have update discovery, history/library, notification preferences and support.
8. Reviews are version-aware where possible, moderated, anti-manipulated and transparently aggregated.
9. Search, ranking, editorial and promotional placement policies are documented and tested.
10. Tenant isolation, privacy, retention/deletion, localization, accessibility, analytics integrity, observability, backup/restore and incident drills pass.
11. No production deployment or monetization/reward activation without separate explicit approval.

## 15. Capability gap priority

**P0 — must be built before marketplace V1 is considered mature:** platform/tenant foundation; public catalogue and search/discovery; publisher onboarding and listing workflow; submission/review lifecycle; quarantine/scanning/provenance; secure approved distribution; release/update management; moderation/takedown/appeals; user ratings/reviews/library; admin RBAC/audit; support/notifications; privacy/accessibility/localization; end-to-end, security and operational testing.

**P1 — high-value maturity:** editorial CMS and campaign workflow; personalized recommendations with controls; publisher analytics and exports; search experiments; app events; expanded compatibility metadata; developer API/webhooks; status/incident communication; quality telemetry integration.

**P2 — separate commercial extension:** paid app transactions, subscriptions, payout/merchant system, advertising network, BG incentives, advanced personalization and dedicated search cluster. These are not V1 completion requirements.

## 16. Benchmark source notes

The benchmark should be periodically refreshed against official documentation, not assumed to be frozen:
- Google Play release/testing, staged rollout and pre-launch quality reports.
- Apple App Store ratings/reviews, App Review Guidelines, editorial/discovery and privacy requirements.
- Specific feature and policy details change over time and must be verified at implementation and launch.


## Contract precedence clarification — Revision 1.1

This benchmark is a supporting capability reference only. The master implementation plan Revision 1.1 governs round order, scope, evidence status, exclusions and release gates. A benchmark row is a target capability, not a claim that the feature exists or a separate authorization to implement/deploy it. Any implementation status must be reflected in the traceability register with exact commit and test/Staging evidence.
