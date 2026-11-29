# Globe Play V1 — Apple / Google Play Field Parity Audit and Canonical Field Contract

**Audit stage:** Field parity baseline (large-stage audit deliverable)  
**Date:** 2026-11-29  
**Base:** `feat/play-v1-artifact-intake` (PR #86 merged to `main`; this audit retains its original source snapshot for traceability).  
**Status:** Contract proposal; source inventory audit is not yet end-to-end implementation acceptance.

## 1. Objective and method

Globe Play is not to copy Apple's or Google's proprietary UI. Its capability and field completeness should meet or exceed the user/developer workflows represented in App Store Connect and Play Console, while mapping platform-specific differences explicitly.

Every canonical field or field group must be traceable across: canonical owner/domain, database object, API request/response schema, PC UI, mobile UI, validation, permissions, public projection, localization, tests, and source evidence.

Evidence states: `verified_in_source`, `implemented_unverified`, `partially_implemented`, `missing`, `not_applicable_by_decision`, `deferred`. A field must not be labelled complete based only on contract presence.

## 2. Official reference sources

- Apple required/localizable/editable properties: https://developer.apple.com/help/app-store-connect/reference/app-information/required-localizable-and-editable-properties/
- Apple platform version metadata: https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/
- Apple screenshots/previews: https://developer.apple.com/help/app-store-connect/manage-app-information/upload-app-previews-and-screenshots/
- Apple screenshot specs: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/
- Apple app review guidelines: https://developer.apple.com/app-store/review/guidelines/
- Apple API metadata overview: https://developer.apple.com/documentation/appstoreconnectapi/app-metadata
- Google create/setup app: https://support.google.com/googleplay/android-developer/answer/9859152
- Google app dashboard and listing: https://support.google.com/googleplay/android-developer/answer/9859454
- Google release tracks: https://support.google.com/googleplay/android-developer/answer/9859348
- Google review declarations: https://support.google.com/googleplay/android-developer/answer/9859455
- Google Data safety: https://support.google.com/googleplay/android-developer/answer/10787469

These sources describe vendor-specific requirements; Globe Play's requiredness is a deliberate product/policy decision and must not be falsely represented as identical to vendor requirements.

## 3. Canonical field dictionary (audit baseline)

The matrix below is the complete audit coverage inventory for the field-parity stage. It is not a claim that each item already exists in schema or UI. Each group must be traced down to concrete property names and exact validation constraints in the subsequent implementation closeout.

| Group | Canonical fields / capabilities to audit | Required layers / acceptance |
|---|---|---|
| App identity | internal appId, slug, display name, package/bundle identifiers, SKU/reference, primary platform, app/game type, primary language, ownership | uniqueness and immutability where appropriate; DB/API/UI round-trip |
| Listing content | short tagline, full description, promotional text, what's-new, keywords/tags, category/subcategory, content rating, publisher display name | locale-aware revision and immutable submission snapshot |
| Localization | locale code, translation status, per-locale title/subtitle/description/keywords/promotional copy/What's New/media, fallback locale and fallback indication | supported locale policy, normalization, completeness validation |
| Store assets | icon, screenshot, preview/video, poster frame, device family/size, locale, sequence/order, dimensions, format, bytes, asset status and reuse/library relationship | MIME and magic-byte validation, size limits, device specs, placement and ordering |
| Publisher | legal/display name, organization/person type, verified identity, verification status/scope, public contact, support contact, website, address/region where legally needed, tax/legal fields private | sensitive/private fields never projected publicly; verification workflow |
| Team | member identity, role, invitation state, invited email, expiry, membership state, ownership transfer, access history | least privilege, tenant isolation, revocation and audit |
| Platform support | platform, target OS/minimum OS, architecture, device family, compatibility notes, install/launch requirements, distribution method | capability matrix, explicit platform availability |
| Version | version display number, monotonically increasing build/version code, release notes, minimum supported OS, compatibility, release track, lifecycle status, created/updated timestamps | platform/version identity rules; version history |
| Artifact | file format, size, server-side hash, publisher claimed hash, signing identity/certificate fingerprint, package metadata, upload-session/object-version IDs, provenance, scanner verdict/evidence, archive safety results | quarantine, independently computed hash, signer continuity, fail-closed scanning |
| Review | submission ID/snapshot, submitter, reviewer/assignment, timestamps, checklist, finding codes, severity, evidence, decisions, changes requested, rejection reason, appeal, conflict-of-interest | immutable evidence/audit and reviewer role separation |
| Policy declarations | data collected/shared, categories, purposes, retention, encryption, deletion, security practices, ads, purchases, account creation/deletion, permissions, sensitive access, age suitability/content descriptors | versioned declarations and policy validation |
| Privacy & legal | privacy policy URL, terms, copyright/content rights, licence, IP authorization/territory/term/renewal, legal hold, regional regulatory declarations | source of truth and private evidence; renewal/revocation |
| Distribution region | countries/regions, region eligibility, availability state, platform/region restrictions, start/end date, age/locale storefront differences | explicit region matrix and projection |
| Release | track, release name, included versions/artifacts, rollout percentage, cohort, schedule, timezone, release gate, pause/halt, resume, rollback, withdrawal, release notes | guarded transitions, audit, idempotency, event/outbox |
| Download | entitlement/eligibility, authorization state, signed link/session, expiry, checksum, range/resume, rate limits, revocation, abuse signals | private access, integrity and revocation tests |
| Consumer listing | published listing fields, media, publisher profile, compatibility, privacy summary, ratings/reviews, version history, available platforms/regions, report action | only approved projection; private fields excluded |
| Reviews | rating, review text, locale, version, verified/eligibility basis, edit history, publisher reply, helpful vote, report, moderation state, appeal | anti-abuse and moderation lifecycle |
| Discovery | search query, filters, category, tags, locale, platform, region, compatibility, sort, pagination, ranking, editorial collections/charts | query contract, cursor integrity, SEO and E2E |
| User library | saved apps, follows, update alerts, history, preferences, download status | auth, privacy, deletion/export |
| Analytics | event name/schema version, timestamp, app/version/region/locale, attribution boundaries, bots, metric definition, aggregation/export | privacy minimization and reconciled metrics |
| Notifications | preference, channel, locale, event, delivery state, retry, unsubscribe, transactional exceptions | consent, deduplication and retention |
| Support & operations | user/developer report, case, reason, severity, assignment, response, escalation, appeal, suspension, takedown, incident, break-glass audit | separated roles and audit evidence |
| Accessibility | keyboard, focus, screen reader, contrast, text scaling, reduced motion, validation error association | automated and manual checks |
| APIs | DTO, field types, enums, requiredness, error envelope, pagination, idempotency, concurrency, versioning | OpenAPI/validation parity tests |
| DB & migrations | tables, FKs, constraints, unique indexes, check constraints, transaction ownership, retention, deletion and rollback | draft migration assertion/behavior tests; no live apply without approval |

## 4. Apple/Google feature differences must be mapped, not flattened

- App identity: Apple app-level metadata and platform-version metadata are separate; Google's initial app setup captures name, package name, default language, app/game choice, free/paid and contact/declarations. Globe must model a shared app identity with platform-specific version/listing records and explicitly map divergence.
- Localization and media: locale and device-size scoped screenshots/previews require media placement records, not a single flat screenshot array. Assets should be reusable but placement (locale/device/version/order) remains separate.
- Review and policy: reviewer access instructions, declarations and submission notes are distinct fields and must not be mixed with public description.
- Release: testing tracks and production releases are separate from listing approval and artifact security approval.
- Privacy: Data Safety-like structured disclosures need versioned declaration data and public privacy summary projection; do not reduce them to one URL.
- Identity/signing: platform package identity and signing evidence are platform-specific and must be independently verified.

## 5. Cross-layer acceptance requirements

1. One canonical schema per domain, with generated or mechanically checked frontend DTOs and OpenAPI.
2. Field-level round-trip tests for create/edit/submit/read/public projection, including localization.
3. Requiredness is conditional and expressed as rules, not UI-only checks.
4. Every field has explicit source-of-truth, role permissions, privacy classification and retention.
5. Frontend PC and mobile interfaces implement the same capability, with responsive presentation allowed to differ.
6. Upload fields validate size, MIME/magic bytes, dimensions, codec/format, locale and target device family where applicable.
7. State machine controls are not editable as arbitrary fields; guarded transitions with audit are required.
8. Public projections exclude reviewer, identity, scanner, private legal and upload internals.
9. Error cases preserve 404/403/409/422/429/503 distinctions and correlation IDs.
10. CI and browser E2E evidence required; Staging verification is separately gated.

## 6. Existing evidence and gaps at this snapshot

- Public app detail and review read APIs exist, but public search, catalogue, category, publisher, collections, user library and review lifecycle are not proven complete in the audit.
- Developer organization/team and draft listing operations exist; developer DTOs are handwritten/generic and are not mechanically generated from the API schema.
- PR #84's immutable localized submission snapshot workflow is merged; its integration and full end-to-end acceptance still require the later-stage evidence listed in this audit.
- PR #86's private Android APK intake and quarantine foundation is merged; scanning, approval, distribution and download authorization remain subsequent work.
- Reviewer permission foundation is not equivalent to a complete review queue/decision service.
- Responsive styling is not evidence of PC/mobile feature parity.
- No Staging acceptance or launch readiness is asserted.

## 7. Stage completion gates

This audit baseline is only complete when the following follow-up implementation work, still treated as a cohesive large phase, closes all P0 field and workflow gaps and updates the traceability register with concrete source paths, endpoint names, schema columns, UI routes and reproducible tests. Missing items must be either implemented or explicitly deferred by product decision with rationale. The resulting PR must include an evidence report and a full test summary. No live Neon migration, cloud provisioning, deployment, DNS, signing or production operation is implied.
