# Globe Play V1 Canonical Listing Cross-Layer Gap Audit

**Status:** source snapshot audit; not an implementation acceptance.
**Base:** `feat/play-v1-canonical-listing-fields` (contract stack)
**Audit scope:** source paths available from PR #86 artifact-intake branch; exact runtime and CI state must be verified before acceptance.

## Verified source evidence

- `backend/src/marketplace/developer-app-routes.ts`: Zod route input shapes currently cover slug, appType, platforms, locale/name/tagline/description and website/privacy/support URLs. Create/update payloads are strict objects. Locale route path for PATCH is not independently normalized/validated at route boundary; service normalizes.
- `backend/src/services/marketplace-apps.ts`: create and update service normalizes locale, HTTPS URLs, slug and category/platform lists. Initial listing revisions set `privacyDisclosure: {}`; content rating is not supplied by these create/update input contracts. Draft update edits an existing locale draft and does not clone submitted revisions.
- App platform targets are created with architecture `universal`, availability `available`; create/update paths currently accept platform enum targets rather than rich platform-specific requirements.
- Listing submission snapshots include revision fields, categories, platform target rows and media references, but snapshot validation currently only verifies nonempty name/description, unique locales, at least one platform per locale and draft state. This is not full storefront completeness validation.
- `apps/developer-web/src/lib/api.ts`: fetch client handles response envelope, credentials and no-store; failures are surfaced as generic Error messages, not typed field-level errors.
- Existing route test file verifies auth, validation, locale update, idempotency and privacy cache headers, but the test file alone does not establish end-to-end field parity.

## Confirmed implementation gaps / blockers to close

1. **Canonical field registry / typed privacy declaration:** no verified shared schema source between DB, API DTO, OpenAPI and UI; privacyDisclosure is an untyped empty object at initial creation.
2. **Platform-specific field model:** target records currently receive default universal architecture and available status; store-grade OS/device/architecture compatibility and validation need implementation and tests.
3. **Content-rating and policy readiness:** create/update contracts do not accept content rating or typed privacy declaration; submission does not prove their completeness.
4. **Media and asset placement:** submission snapshots media references, but create/update route contracts do not expose media management; artifact intake is a separate quarantined flow and is not storefront media readiness.
5. **Submission completeness:** current submit checks are materially narrower than the implementation contract acceptance checklist.
6. **Field-level errors:** developer web API client currently throws generic errors; UI error mapping and per-field rendering require an explicit DTO contract and tests.
7. **PC/mobile parity and E2E:** route unit tests and API client source are not evidence of cross-device end-to-end parity.
8. **Public projection/privacy:** public DTO allowlist and leak tests were not verified in the source snapshot.
9. **Review, release and regional availability:** no complete source path was verified in this audit snapshot; do not claim these capabilities implemented.
10. **Artifact scanning:** PR #86 explicitly leaves objects quarantined pending a separate trusted scanner; scan, approval and distribution remain out of scope/incomplete.

## Required acceptance evidence for implementation

- Single canonical field registry/schema and schema version; generated or shared API/UI types.
- Database constraints/migration and explicit typed privacy declaration structure.
- Platform-specific compatibility validation with round-trip tests.
- Media upload/placement, storage provenance and access-control integration.
- Submission readiness validation that blocks incomplete privacy, rating, assets, platform compatibility and rights fields.
- Structured API errors and field-level web UI feedback.
- Public projection allowlist with privacy leakage tests.
- Developer web E2E across desktop and mobile viewport profiles.
- Tenant isolation, authorization negatives, concurrency, idempotency, immutability and audit/outbox tests.
- CI on the exact implementation commit; separate Staging acceptance before any live operation.

## Safety and release boundaries

This audit creates no schema changes, migrations, cloud bindings, scanner deployment, signing, distribution, shared/prod database change, DNS, secrets, release, payment, payout or chain-transfer activity. No PR merge is performed.
