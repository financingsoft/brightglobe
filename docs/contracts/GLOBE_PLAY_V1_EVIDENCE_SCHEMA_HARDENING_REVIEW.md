# Globe Play V1 — Evidence persistence schema hardening review

## Scope and evidence
Review of the draft evidence schema in PR #99 against the observed marketplace source schema, draft listing-submission migration and readiness validator. Design review only: no migration was executed, no source implementation or test execution is claimed.

## Blockers in draft 0027
1. **Polymorphic evidence membership lacks referential integrity.** `evidence_id` has no FK to either evidence table and cannot enforce evidence existence or revision membership. Prefer typed link tables or trigger enforcement; transaction must verify ownership and digest.
2. **Media scan misbinding risk.** `revision_media_id` and `object_version_id` are both recorded but their equality to the media row's actual objectVersionId is not enforced.
3. **Object lifecycle not bound.** No FK to storage object version, object digest or lifecycle state. A clean scan receipt must bind exact immutable object bytes/digest.
4. **Scanner identity and replay policy underspecified.** Approved scanner policy/version, receipt uniqueness, re-scan rules and validity/expiry policy must be explicit; clean status alone is not authoritative.
5. **Rights scope opaque.** JSON object check is insufficient. Require versioned scope schema and explicit rights claims, relevant territory/term where appropriate, revision/locale binding, policy text version/hash and immutable record. Revocation must preserve historical evidence.
6. **Attestation actor authorization missing.** Actor FK alone does not establish active authorized publisher membership at attestation time. Capture provenance and audit; server derives actor.
7. **Device-family array weak.** Empty arrays, duplicates and arbitrary strings allowed. Prefer normalized values or robust constraints; platform-specific cross-field rules must be authoritative.
8. **Digest semantics ambiguous.** Define canonical hash format, receipt payload/version, object-byte digest and attestation-text hash. Snapshot must bind receipt IDs and digests immutably.
9. **Indexes/retention not reviewed.** Plan lookup indexes and privacy/retention policy for evidence.
10. **Drizzle, grants and tests absent.** Draft SQL lacks Drizzle parity, privilege assertions, migration assertions and behavioral tests.

## Integration contract — fail closed
- Load localized revisions, targets, categories and media in the submit transaction with suitable locks.
- Validate server-loaded canonical schema; ensure persistent fields round-trip and required data isn't client-only.
- Resolve rights evidence server-side: scope, locale/revision, policy version/hash, actor provenance, non-revoked; reject missing or mismatched.
- Resolve scan receipts for each required slot; prove exact media-row/object-version/digest linkage; require clean result under approved scanner policy and valid freshness.
- Validate platform compatibility, device families, region policy and platform-specific OS version ordering.
- Build immutable snapshot including evidence receipt references/digests in same transaction; insert envelope/membership, transition revisions, audit and outbox; rollback on any blocker.
- Idempotent replay must not bypass authorization or expose tenant details.
- Stable error codes/field paths; no raw SQL or sensitive receipt payload in DTOs.
- Developer role cannot author scan verdicts, approve artifacts, review submissions or bypass evidence checks. Scanner/reviewer principals are separate and least-privilege.
- Test races, replay, revoked attestations, misbound object versions, stale/non-clean/error/pending scans, missing slots, platform incompatibility, tenant boundaries, rollback, immutable snapshots, DTO privacy and PC/mobile parity.

## Exit gates
- Reconciled schema and Drizzle model.
- Cross-record integrity enforced at DB or authoritative transaction level.
- Disposable PostgreSQL migration/behavior tests pass on exact SHA.
- Submission API/service integration and stable error DTOs complete.
- Developer PC/mobile evidence capture and readiness feedback UI; client is not authority.
- Scanner/reviewer role flows separately audited.
- PC/mobile end-to-end and security tests evidenced.

## Current status
PR #99 schema-only draft; #95/#96 validators are not transaction-integrated; #97/#98 contracts describe gaps. No merge, DB migration, staging or production action performed.


## Source trace completed — Listing media versus APK artifact intake

The source trace was performed against the existing artifact-intake implementation on `feat/play-v1-artifact-intake` and the Listing service/schema on `feat/play-v1-submission-readiness`.

### Authoritative Listing media model observed
- `backend/src/db/marketplace-schema.ts`: `app_listing_revision_media` stores `id`, `revision_id`, `media_type`, `object_version_id`, `alt_text`, `sort_order`, and `created_at`.
- `object_version_id` is currently a UUID column **without a foreign key** to a durable generic media-object/version table.
- The allowed Listing media types are `icon`, `screenshot`, `video`, and `banner`.
- No generic Listing media upload-session/object-version/scanner subsystem was found in the traced source paths. This is an implementation gap, not evidence that the APK object table is intended to serve Listing media.

### APK-only intake model observed
- `backend/drizzle-drafts/0026_marketplace_artifact_upload_sessions.sql` constrains `storage_object_versions.content_type` to `application/vnd.android.package-archive`, limits object keys to quarantine/approved prefixes, and sets APK-oriented size and lifecycle rules.
- `backend/src/db/marketplace-schema.ts` mirrors that APK-only content-type constraint and links APK upload sessions, scan runs and artifacts to this table.
- `backend/src/marketplace/developer-artifact-routes.ts` exposes Android version/APK multipart upload routes. It checks exact part receipts, completes the R2 multipart upload, performs a server-side HEAD and metadata/size comparison, then records the completed object as quarantined with scan/approval pending and distribution ineligible.
- `backend/src/services/marketplace-artifacts.ts` owns tenant-scoped upload-session persistence, idempotency, upload-part receipts and lifecycle transitions. The current intake flow is a useful behavioral reference, but its APK schema and route contract are not generic media infrastructure.

### Required architecture correction
1. Do not add a foreign key from Listing media `object_version_id` to APK `storage_object_versions`; that table's content-type and lifecycle constraints make the relationship invalid for icons/screenshots/videos.
2. Introduce a distinct, generic, immutable media-object/version model (or identify and formally designate an existing authoritative generic media subsystem if one is added elsewhere). It must bind provider, bucket, immutable key/version, detected MIME, byte size, digest, upload state, quarantine state and ownership/provenance.
3. Model scan evidence against that generic media object/version and the exact Listing media row. Enforce the relationship with composite foreign keys/typed link tables or an equivalent database-enforced design; do not retain polymorphic unverified UUID links.
4. Reuse the proven APK intake patterns only where they are truly cross-cutting: authenticated tenant-scoped upload sessions, idempotency, server-verified R2 metadata, exact byte digest, immutable receipts, fail-closed transitions, least-privilege scanner identity and audit/outbox.
5. Define image/video-specific validation and scanning policies separately (format decoding, dimensions/duration, malware/content moderation, transcoding/derivatives, freshness/re-scan). An APK scanner verdict cannot authorize Listing media.
6. Only after the generic media object contract and Drizzle/SQL schema are reconciled should PR #99 be redesigned and submission readiness be wired to the transaction.

### Current verified boundary
The code trace confirms the APK upload intake path and its quarantined completion behavior. It does **not** establish a generic Listing media uploader, generic R2 object-version table, or a trusted Listing media scan pipeline. No DB migration, R2 operation, deployment or test execution was performed as part of this review.


## Additional Listing media round-trip gap found

A second source pass over `backend/src/services/marketplace-apps.ts` and `backend/src/marketplace/developer-app-routes.ts` found that the current media model is not end-to-end integrated:
- `submitMarketplaceListing()` reads `app_listing_revision_media` and includes `mediaType`, `objectVersionId`, `altText` and `sortOrder` in the immutable submission snapshot.
- `getMarketplaceApp()` currently reads category and platform rows but does not read or return `app_listing_revision_media`; the developer app read DTO therefore does not round-trip media.
- `updateMarketplaceAppDraft()` accepts localization, categories, platforms and slug; it has no media mutation input or media persistence path.
- `developer-app-routes.ts` exposes create/update localization operations but no Listing media upload/attach/remove/reorder routes. The separate `developer-artifact-routes.ts` handles Android APK version artifacts only, not Listing media.
- Consequently, the database has a media-reference table and submission snapshot support, but the inspected developer API/service does not provide a complete media authoring/readback workflow. The current source trace does not prove that PC/mobile frontends can create, edit, or round-trip these media fields.

This is a release-blocking cross-layer gap for a store listing workflow. The generic media object/version subsystem must be delivered together with tenant-authorized media upload/attach/replace/remove/reorder operations, complete developer DTO readback, immutable submission snapshot linkage, and PC/mobile parity tests. The submit path must reject media references whose object/version, scan receipt, MIME/type, slot policy, revision and tenant ownership do not match.
