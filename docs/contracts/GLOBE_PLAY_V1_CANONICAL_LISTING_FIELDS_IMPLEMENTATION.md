# Globe Play V1 canonical listing fields — implementation contract

## Objective
Implement a canonical, typed listing metadata contract across persistence, server validation, API DTO/OpenAPI, desktop and mobile-capable developer UI, and public projection. Do not claim parity until evidence is produced. This work is stacked on PR #87 audit branch and is not mainline or deployed.

## Canonical model boundaries
1. **App identity (stable app-level fields)**: app UUID, developer tenant, slug, app type, lifecycle status, created/updated timestamps and aggregate version. Slug mutation must obey publication-lock policy and conflict/reservation handling.
2. **Platform identity**: one identity record per platform, not a mixed nullable bag. Android application/package identifier; Apple bundle identifier; web origin/domain; desktop package identifier. Each has platform-specific validation and immutable/locked behavior after first accepted artifact/release. Only Android is currently permitted in V1 upload scope.
3. **Localized listing revision**: locale, display name, short description/tagline, full description, support contact/URL, marketing URL, privacy policy URL, localization completeness state, revision/version and checksum. Locale values must be canonical BCP-47-like normalized, duplicate locale prohibited. Explicit fallback policy is documented and testable.
4. **Listing assets**: asset object record (private storage key, verified MIME, dimensions, size, digest, lifecycle, scan evidence) separate from placement (app, locale, platform, asset role, device/slot specification, ordering). Never expose quarantine asset URLs publicly.
5. **Policy declarations**: schema-versioned typed declarations. Data categories, collection purpose, sharing, retention, deletion, security practices and third-party SDKs are normalized and validated. Unknown keys are rejected; policy revisions and submission snapshot are immutable.
6. **Store categories and compatibility**: category taxonomy separate from localized category labels; platform compatibility requirements stored as typed fields and validated against artifact inspection.
7. **Version / artifact / release**: version record, verified artifact metadata, scan verdict, staff approval, release track and rollout remain separate aggregates and state machines. Submission or upload completion must not infer approval or distribution.
8. **Region availability**: explicit region/platform/track availability entity, policy checks, staged activation and audit. Pricing, payments and IAP remain out of scope unless a separate signed contract changes scope.

## Field ownership and parity rules
- DB columns or normalized tables are the source of truth; avoid client-maintained divergent schema.
- Server schemas are strict and reject unknown keys, validate cross-field conditions and normalize strings/URLs/locales.
- API DTO and OpenAPI schema must reflect server validation. CI should mechanically test contract drift.
- UI fields must be driven by shared generated types/validation or an equivalent single-source contract. Desktop and mobile form controls, validation messages, edit/read previews and error states must match capability.
- Public projection is a separate allowlist; internal organization identifiers, submission snapshots, private URLs, staff notes, audit/scanner details and upload keys must never leak.
- Each write has authorization scoped to organization/app and action; sensitive changes require re-auth/verification policy. Every mutation uses concurrency/idempotency where appropriate and audit/outbox.
- Accessibility: label, keyboard/focus, error association, status announcement, mobile viewport and localization tests.

## V1 required fields and conditional validation
- identity: slug, appType, supported platform(s)
- localized metadata: locale, name, tagline/short description, full description, support URL/contact, privacy policy URL, marketing URL, category
- assets: app icon and screenshots per supported platform/locale/required slot; asset sizes and formats validated; submission blocked until requirements met
- policy: content-rating questionnaire and derived rating; privacy declaration; age-related policies; rights/ownership declaration; developer contact/support
- platform metadata: package/bundle identity and minimum supported OS/device/architecture, validated against verified artifact; only platform workflows within V1 implementation scope enabled
- version: version name/code, release notes, compatibility, artifact association, scan and review status
- review: submission immutable snapshot, submitter, timestamp, status, reviewer assignment, findings, evidence, decision, appeal/resubmit history
- release: region availability, track, staged rollout, pause/rollback controls, release audit
- completion requirements must be derived by platform-specific requirements rules, not hardcoded as identical Apple and Google field sets.

## Acceptance criteria (all required)
- Migration/schema tests and rollback safety.
- Server schema unit tests: normal, boundary, invalid locale, invalid URL, duplicate locale/category, unknown key, cross-field conditions.
- DB/API/client round-trip for every canonical field (create, edit, read, snapshot, projection).
- PC and mobile E2E against shared field matrix.
- Authorization negative tests across tenant, role, app, reviewer, scanner.
- Snapshot immutability and idempotent submissions under concurrency.
- Public projection leak tests and cache/privacy tests.
- Asset upload/placement, MIME/dimension/size/digest/scan fail-closed tests.
- Platform-specific completion and localization fallback tests.
- CI exact commit pass before PR marked ready; no deployment/staging acceptance without separate authorization.

## Explicit exclusions
No live cloud deployment, Neon migration against shared/production, DNS, secrets, bucket creation, scanner deployment, signing, store submission, payments, IAP, payouts, or free on-chain transfer. Existing provider core libraries must not be modified.
