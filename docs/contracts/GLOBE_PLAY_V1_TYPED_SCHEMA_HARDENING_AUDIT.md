# Typed Listing Schema hardening audit

This audit is based on the canonical schema file and test file in PR #90 and the service/database/routes snapshot inspected in the integration branch.

## Schema defects / design limitations to address before wiring
1. The current content-rating enum is generic and not equivalent to Apple age rating questionnaire or Google Play IARC rating. Store vendor-specific answers and derived display labels separately.
2. `rightsConfirmed: boolean` has no actor, time, policy revision or scope. Durable attestation needs evidence fields and explicit policy version; the UI must re-confirm on material rights changes.
3. Privacy disclosure has data categories/purpose flags, but no distinct sharing recipient classes, retention policy explanation, data processing location, account deletion path details, data types granularity, or country/platform-specific overrides. Scope these carefully to V1 and define a schema-version migration strategy.
4. `retentionDays: null` has undefined meaning (unknown vs indefinite vs not applicable). Document semantics and test them.
5. Empty regionAllowlist semantics are unspecified (global vs no regions); choose and enforce.
6. `minimumOsVersion` / `maximumOsVersion` comparison is not implemented. String equality is not ordering; platform-specific adapters must compare parsed versions and reject unsupported versions.
7. Compatibility schema permits device families for every platform without platform-family validation, permits maximum without minimum, and does not distinguish target-specific artifact requirements. Validate cross-field combinations.
8. Privacy and listing schema tests are only isolated Zod tests; no API/service/DB/snapshot roundtrip evidence yet.
9. Current DB schema lacks device-family field in target model (verify source before migration); storing it solely in JSON without versioned validation risks drift.
10. Canonical URL fields need URL host normalization, HTTPS policy, and service-boundary validation; request-level URL validation alone is insufficient.
11. Locale validator is BCP-47-like, not full BCP-47 canonicalization; normalization should be shared and deterministic.
12. Canonical schema has no screenshot/media slot definition; listing submission cannot be considered complete without per-platform media requirements and proof that media IDs belong to app/team and are scanned.

## Release gate
Before code integration: reconcile vendor rating, rights attestation persistence, privacy semantics, compatibility table representation and media-slot contract. Implement as one coherent PR with migrations, service/API/UI, snapshot version increment, round-trip and negative tests. Do not silently expand V1 into store submission, IAP or payments.
