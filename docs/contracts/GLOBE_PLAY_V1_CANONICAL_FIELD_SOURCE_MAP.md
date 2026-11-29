# Globe Play Canonical Field Mapping and Gap Evidence (snapshot)

This source map supplements the Apple/Google field inventory and master contract. Status is based on inspected source files on `feat/play-v1-artifact-intake` (PR #86 head `6838fc5d7de58323279a3d4e4cead1b65b47cd6f`) and is not based on deployed or merged code.

## Verified source objects (partial inspection)

| Field/domain | Source mapping observed | Status | Gap / next acceptance |
|---|---|---|---|
| App type | `marketplace.apps.app_type`, app/game check | implemented_unverified | platform-specific identity fields, publisher projection, draft CRUD E2E |
| App status | `apps.status` draft/published/suspended/archived | partially_implemented | approval/release and publication state are not represented by one state; state machine tests |
| Slug | `apps.slug`, unique; locked when published | implemented_unverified | reservation/availability, collision UX, locale-aware slug decision and consumer SEO |
| Listing revision locale | `app_listing_revisions.content_locale` and uniqueness by app/locale/revision | implemented_unverified | per-locale field matrix, fallback behavior, localized media placement |
| Listing name | `app_listing_revisions.name` max 160 | implemented_unverified | source reference/decision; platform locale constraints and consumer projections |
| Tagline | `app_listing_revisions.tagline` max 240 | implemented_unverified | short-description policy, locale limits and validation tests |
| Description | `app_listing_revisions.description` text | implemented_unverified | formatting/length policy, preview, sanitization |
| Website/privacy/support | `website_url`, `privacy_policy_url`, `support_url` | partially_implemented | URI validation, HTTPS policy, per-platform/per-locale mapping and policy checks |
| Content rating | `content_rating` string | partially_implemented | controlled rating questionnaire / mapped rating systems, validation, age-gate projection |
| Privacy disclosure | JSONB `privacy_disclosure` | partially_implemented | canonical typed schema, categories/purposes/retention/region, Data Safety-like completeness, immutable versioned evidence |
| Category | revision category relation exists (schema source) | partially_implemented | localized category catalog, allowed category policy, category selection UI and validation |
| Submission | revisions and submission API (PR #84 merged to main; end-to-end acceptance remains outstanding) | implemented_unverified (branch only) | snapshot immutability, retries, membership, concurrency and E2E acceptance |
| Android version | `app_versions.platform/version_name/package_identifier/version_code/release_notes/status` | partially_implemented | minimum OS, device support, architecture, compatibility, build metadata, notes localization, version detail UI and validation |
| Android package identity | packageIdentifier validation/uniqueness constraints proposed in PR #86 | implemented_unverified | extract and verify package from APK; never trust developer-provided identity; compare against app/version |
| Upload session | multipart session + parts, idempotency, expiry, quarantine key, uploader | implemented_unverified | complete runtime E2E, concurrent part/retry/failure/cleanup |
| Object registry | R2 bucket/key, size, type, ETag/hash, lifecycle | implemented_unverified | scanner independently computes hash, archive inspection and lifecycle evidence |
| Artifact scan | scan evidence tables proposed; intake completion not scan approval | missing for complete V1 workflow | scanner service isolated permissions, SBOM/manifest/package/signer/permissions checks, immutable evidence, retries and fail-closed |
| Publisher verification | developers verification status column | partially_implemented | verification evidence workflow, staff queue, scoped claims and expiration |
| Team permissions | membership roles, invitation and owner structures | partially_implemented | full permission matrix across every app field/action, UI visibility and negative authorization |
| Media | no fully mapped localization/device-size asset-placement field map verified in inspected snippets | not_audited | image/video asset catalog and placement records with locale/device size/order/validation |
| Release track / rollout | no complete end-to-end release orchestration source evidence found in inspected snippet | not_audited | release/track/cohort schedule, staged rollout, pause/resume/rollback and audit |
| Region availability | no canonical verified field set found in inspected source snippet | not_audited | per-app/platform/version/storefront availability and restriction workflow |
| Public discovery | audit says public search/catalogue/category/collection coverage incomplete | partially_implemented | search/filter/sort/cursor/locale/region/category/collection contract, E2E |
| Ratings/reviews | source schema includes reviews but full lifecycle not verified | partially_implemented | eligibility, moderation, reply, abuse, report and appeals |
| Consumer library | not verified in inspected source | not_audited | saved apps/follow/update notifications, privacy and deletion |
| Analytics | not verified | not_audited | event contract, metric definitions, bot/privacy/attribution boundaries and reconciled dashboards |
| Support/appeals | not verified end-to-end | not_audited | reports/cases/appeals, workflow and evidence |
| PC/mobile parity | portal contains developer organization and Android intake surfaces; no complete feature parity test evidence | not_audited | responsive and mobile capability audit, routes and E2E matrix |

## Hard design gaps to contract before implementation

1. App identity must be split from per-platform identity and release metadata; platform-dependent package/bundle IDs cannot be treated as nullable generic text indefinitely.
2. Listing metadata must be typed and normalized; JSONB privacy disclosure must have a canonical schema and validation rather than ad-hoc keys.
3. Asset uploads need asset entities and localized/device-specific placements. A file object is not a listing placement.
4. Review, scan, release and distribution are independent state machines and evidence objects; no one approval status should imply another.
5. Region availability, pre-order/price/subscription/IAP are explicit V1 exclusions unless separately scoped. Free/paid toggles must not imply a transaction implementation.
6. Developer permissions should be field/action based and tenant scoped; account/team role names alone are insufficient evidence.
7. PC and mobile surfaces should share canonical schemas and generated validators/API types, not duplicate handwritten DTO definitions.
8. Every state-changing workflow must have idempotency, concurrency control, audit/outbox, and tested negative authorization paths where applicable.

## Required evidence for the next implementation closeout

- Source mapping of each required property to exact table column and endpoint DTO.
- Generated validation/types or CI parity checks between API schemas and client DTOs.
- UI create/edit/review/read round-trip tests on desktop and narrow mobile viewport.
- Localized completeness/fallback tests.
- Privacy projection tests (private review/developer/scanner evidence never leaks).
- Artifact metadata extracted from archive and reconciled with declared app/version identity.
- Tests for rejection, resubmission, withdrawal, rollback, release pause, region changes and deletion/retention where applicable.
- Exact CI commit evidence; no claim of Staging acceptance until explicit authorized deployment and verification.
