# Play V1 Cross-Layer Canonical Listing Integration Contract

This document consolidates PRs #87–#92 into a single implementation and release gate. It is not evidence that integration is implemented.

## Canonical boundary
The listing revision is the immutable localized-content source. Platform compatibility belongs to revision-scoped platform targets. Submission snapshots must freeze the exact listing revisions, compatibility targets, categories, and media references. Public projection DTOs must be independently allowlisted.

## Proposed revision fields and behavior
- Listing revision: name (1–160), tagline (0–240), description (1–20,000), locale normalized, HTTPS-only website/privacy/support URLs, rating questionnaire reference/derived rating, typed privacy disclosure with version, durable rights attestation.
- Rights evidence: policy version, confirmation actor, confirmed timestamp, app/revision scope, rights categories (content, brand, trademarks, screenshots, distribution), invalidation/reconfirmation on relevant content or ownership changes. Do not persist only a Boolean.
- Ratings: platform-specific questionnaire records (Google Play/IARC and Apple questionnaire separately) plus internal derived age labels; avoid false equivalence between vendor systems.
- Privacy: schema version, collection category and granular type, purposes, linked-to-user, sharing indicator/recipient class, optionality, retention semantics, deletion path, encryption declarations. Explicitly define null retention as unknown/not specified, never indefinite. A no-data claim must be explicit and exclusive of collection entries.
- Regions: empty allowlist means unrestricted global availability only when availability status says available; otherwise the target is unavailable. Region values uppercase ISO alpha-2. Regions must not imply geo-enforcement is implemented.
- Compatibility: platform adapter validates version syntax and ordering; maximum requires minimum; target-specific device-family combinations validated; unsupported fields reject. Device family persisted as normalized structured value, not unvalidated JSON.
- Media: revision-scoped slot inventory with required slot, locale, platform, dimensions/aspect/size constraints, ownership association, private intake status, checksum, scanner evidence. No submission until every applicable slot is satisfied and clean scan evidence exists. Scanner unavailability fails closed.

## API and error contract
- Request/response types derive from a shared schema or contract package, not hand-maintained divergent copies.
- Routes return stable structured errors: code, message, field path, optional remediation. Never return internal keys, SQL, scanner details or private object URLs.
- Create/update service performs same validation as route and HTTPS/locale normalization, even when called directly.
- Read-back projection returns complete canonical fields only to authorized developer members.
- submission endpoint rejects client-supplied snapshot/reviewer fields and derives snapshot transactionally.
- Idempotency key scoped to actor/app/operation; replay must match payload digest or conflict.
- Snapshot is immutable and checksum includes schema version, normalized listing, ratings/privacy/rights, compatibility, category IDs and media references.

## Database/migrations
- Migrations are additive and backwards-compatible first: add versioned JSON or normalized tables with strict constraints, backfill only explicit safe defaults, never fabricate rating or rights evidence.
- Persist schema-version fields; indexes and checks; tenant/application foreign keys; integrity constraints.
- Existing revisions with empty privacy disclosure or null rating are incomplete, not silently compliant. They remain drafts and must complete fields before submission.
- Migration tests use representative legacy rows and prove rollback/forward safety as applicable.
- Avoid modifying Payload or Better Auth core.

## Full implementation stage sequence (one coherent delivery)
1. Schema and contract types, adapters and cross-field validation.
2. Additive DB migration plus backfill strategy and migration tests.
3. Route input/error envelope and service normalization/validation.
4. Revision read/write round-trip and durable attestation.
5. Platform compatibility read/write.
6. Media-slot/scan-evidence completeness integration.
7. Submission snapshot versioning/checksum and immutable snapshot enforcement.
8. Developer UI integration across mobile-width and desktop layouts.
9. Public projection allowlist and privacy leakage tests.
10. Auth/tenant negatives, rate limiting, idempotency, concurrency, accessibility, PC/mobile E2E and integration tests.
11. Run full CI on exact commit; review dependency PR chain and remove accidental audit-branch code duplication.

## Mandatory acceptance tests
- API create/read/update round-trip all canonical fields.
- Existing incomplete draft remains draft and cannot submit until remediation.
- Locale normalization and duplicate locale behavior.
- HTTPS URL normalization/rejection including credentials and malformed host.
- Rating questionnaires differ by platform; derived display never pretends equivalence.
- Rights evidence audited, scoped and invalidated on material change.
- Privacy contradiction, retention semantics, unknown schema, max-size and optionality tests.
- Platform-specific OS parsing/order, maximum/minimum relationship, architecture/device family rules.
- Empty region allowlist semantic test; invalid region rejected.
- media slot missing/foreign-app object/unscanned/failing scanner rejection.
- snapshot payload digest/idempotent replay conflict and immutable historical snapshot.
- tenant isolation and auth negative matrix.
- public DTO does not expose quarantine/storage paths, internal review, actor evidence or scanner internals.
- PC and narrow/mobile UI have same canonical fields and save/read behavior.
- CI green on exact commit. No CI claim without recorded runs.

## Scope boundaries
No store submission, payments, IAP, payout, free transfer, live deployment, production DB migration, secrets/DNS/bindings or scanner production activation in this stage. Those require separate authorization.
