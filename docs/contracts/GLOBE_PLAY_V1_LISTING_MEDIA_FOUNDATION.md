# Globe Play V1 — Listing media foundation implementation contract

## Objective
Deliver a dedicated, tenant-isolated Listing media object/version and upload evidence foundation for icons, screenshots, banners and videos. This subsystem is separate from Android APK artifact storage.

## Non-negotiable boundaries
- Never reuse `marketplace.storage_object_versions`: it is APK-only and constrained to Android package MIME/lifecycle.
- Never trust browser-declared MIME, size, digest, ETag, scan status or object key.
- Only server-issued object keys and upload sessions; verify completed R2 objects server-side.
- Quarantine first. Listing media cannot be attached as submission-ready until trusted server-side validation and scan evidence bind to exact bytes.
- Developer tenant ownership is checked on every operation. Client-provided developer IDs do not authorize access.
- Scanner identity and policy are separate from developer Worker credentials.
- Do not promote draft SQL or execute Neon migrations without explicit staging approval.
- Do not merge this PR unless explicitly requested.

## V1 supported media
- Types: icon, screenshot, banner, video.
- Accepted candidate MIME: image/jpeg, image/png, image/webp, image/avif, video/mp4, video/webm.
- Maximum object size in this draft: 500 MiB; product-specific slot count, image dimensions, aspect ratio, video duration and codec limits remain to be finalized against canonical listing requirements before enforcement.
- Intake reads a bounded 16-byte R2 range and compares supported magic signatures with the declared MIME; declared MIME is only an upload hint. This is a prefix sanity check, not full format decoding or content validation.

## Data model
- `listing_media_object_versions`: immutable tenant-owned R2 object identity, expected/observed bytes, detected MIME, digest and quarantine/clean/rejected lifecycle.
- `listing_media_upload_sessions` and `listing_media_upload_parts`: idempotent multipart intake with bounded part count, expiry and immutable part receipts.
- `app_listing_revision_media.object_version_id`: FK to the dedicated Listing media object-version table; trigger verifies same developer ownership.
- `listing_media_scan_evidence`: append-only scan receipt bound to the immutable object version (before it is attached to any Listing revision), carrying scanner identity/version, policy version, detected MIME and exact object digest. Submission validation joins this receipt through the Listing media row's object-version ID.
- This draft intentionally does not grant roles. The existing scanner/developer role names and R2 access policy must be confirmed before least-privilege grants are written.

## API and service work required
1. Create upload session: authorize active publisher role; derive developer from app membership; validate allowed MIME/size; generate random quarantine key; persist object version/session; return only signed multipart instructions.
2. Record part: validate session owner/status/expiry and part number; server-side receipt is immutable.
3. Complete upload: verify all parts, complete multipart, HEAD object, compare exact size/ETag; read a bounded 16-byte R2 range and reject unsupported/mismatched magic signatures; quarantine object and emit the explicitly allowlisted `listing_media.upload.quarantined.v1` outbox event. This event means quarantine only, never a clean scan verdict. It does not compute a trusted full-object digest or mark media clean.
4. Scanner (Round 9): independently authenticate; stream the exact quarantine object; perform full format decoding/validation and malware/content checks; compute SHA-256; persist an append-only scan receipt; transition object state only under scanner principal.
5. Attach media: verify same developer, clean object version, current non-expired evidence, media type/slot compatibility; create revision media row.
6. Mutate listing media: attach, replace, remove, reorder with revision ownership and stable ordering.
7. Readback: return complete media metadata/status to developer API without leaking bucket/key, signed URLs or scanner internals.
8. Submit: inside same transaction lock revisions and media rows; re-resolve current object and latest trusted scan receipt; require exact digest/object-version linkage, clean state, policy freshness and slot requirements; snapshot immutable evidence IDs/digests.
9. PC/mobile clients: identical DTO schema and behavior; upload progress, retry, cancel, replace, reorder and readiness feedback. The current repository has one responsive Next.js developer portal; PR #118/#119 add mocked Playwright E2E at desktop 1280px and mobile 390px for submission and Listing media upload. This does not claim a separate native mobile developer client.

## Required tests / exit gates
- Disposable PostgreSQL migration and constraint tests.
- Responsive browser E2E at desktop/mobile viewports for submission and Listing media upload, including pending quarantine and non-attachability.
- Tenant isolation and role authorization, guessed IDs, cross-developer attach attempts.
- R2 completion: missing parts, duplicate parts, expiry, wrong size/ETag, missing object, replay/idempotency.
- Scanner: spoofed MIME, corrupt image/video, unsupported codecs, malware/rejected/error/pending, stale evidence, changed object digest, scanner credential forgery.
- Composite FK prevents a scan receipt from being rebound to a different object version.
- Media attach/replace/remove/reorder and complete developer DTO readback.
- Submission rollback and concurrent submit; scan invalidation between upload and submission; immutable snapshot includes evidence identity.
- PC/mobile API contract and end-to-end parity.
- Drizzle schema parity, role grants and R2 lifecycle reviewed.
- Tests must be executed on exact commit SHA before claiming any gate passed.

## Status
The schema foundation is merged in PRs #108/#109. PR #112 is merged to `main` as `afead4f8331a16f5e9d91b8d4342ea58d14fd40a`; it adds the developer-side private multipart quarantine API (create, part upload, resume/status, history, complete and abort) plus a developer-portal upload/history/resume/abort UI. The API deliberately reports pending scan status and does not create scan evidence or promote media to public storage. The follow-on media-management implementation adds draft-revision list/attach/replace/remove/reorder operations and developer-portal controls. Attach/replace require a same-tenant object in clean state, MIME/slot compatibility and a current append-only clean evidence receipt matching the exact object digest; no client can self-assert a clean verdict. Submission continues to revalidate the latest unexpired clean scan receipt and snapshots immutable evidence identity/digests. Scanner role grants, a trusted scanner runtime/provider, server-side byte/MIME validation, malware/content policy, required slot counts/dimensions/duration, and PC/mobile end-to-end parity remain open. The external provider evaluation contract is APK-specific and does not approve a media scanner. No R2 provisioning, Neon migration, deployment or production action is included.


## Migration compatibility blocker
The existing `app_listing_revision_media` table may already contain rows. Adding a non-null semantic FK from its current `object_version_id` values to the new table will fail unless every existing reference is reconciled. Before any migration is promoted:
- inventory row counts and distinct object-version IDs in a disposable clone;
- identify whether those IDs refer to any existing authoritative object system;
- provide an explicit, auditable backfill or quarantine/cleanup plan for every existing row;
- prove no orphan rows remain before adding/enabling the FK;
- use a staged nullable-column / dual-write / validation / constraint-enforcement rollout if existing data cannot be safely backfilled atomically.
Never fabricate object records or mark historical media clean merely to satisfy the FK. If no recoverable source object exists, preserve the reference as unresolved and require re-upload/re-attestation under a reviewed data-repair plan.

## Lifecycle and tenant hardening addendum
Draft SQL 0029 adds the following defense-in-depth controls:
- Composite object-version/session foreign key binds developer organization and uploader identity; a session cannot claim another tenant's object.
- Listing media object keys remain under `quarantine/listing-media/<developer-id>/...`; clean status does not imply moving the object to a public/approved prefix.
- Object identity and provenance are immutable. The developer intake role may only create unverified objects and complete/abort/expire an upload; it cannot write digest, detected MIME or scan verification timestamps.
- The dedicated scanner role alone may transition quarantined objects to clean/rejected and append scan evidence; it cannot rewrite upload size or ETag.
- Upload session creation checks active, verified publisher status and active owner/admin/release_manager membership. Session identity is immutable and completion requires all exact-size part receipts.
- Part receipts are append-only, uploader-bound, require an active unexpired session and exact planned part size.
- Scan evidence is append-only and must match the exact immutable object version, verified digest, detected MIME, authenticated scanner database role and terminal object verdict. A finite `valid_until` is mandatory. Submission joins the media row to this receipt by object-version ID.
- The database refuses media attachment unless the object is clean, the current scan receipt is unexpired, and the detected MIME matches the requested media slot (video versus image).

These controls depend on the deployment role names `brightglobe_play_developer_app` and `brightglobe_play_scanner`, which are referenced in the existing APK intake draft. Actual role provisioning/grants and positive/negative permission tests remain a separate prerequisite. PostgreSQL owner/superuser bypass behavior is only for controlled migration/test operations, never application runtime.

## Drizzle parity update
`backend/src/db/marketplace-schema.ts` declares the Listing media object, upload session, upload part and scan evidence tables, including composite foreign keys and indexes. Backend CI passed the PostgreSQL draft migrations and service integration tests on PR #115; Developer Web CI and Contract Guard passed the responsive Playwright E2E on PR #118/#119. These are automated source-level results only; no Staging acceptance is claimed.

### Scan lifecycle clarification
A scan receipt belongs to the immutable object version, not to a Listing revision. This avoids a circular dependency in which a media row would have to exist before scanning, while attachment itself requires a clean scan. The upload pipeline scans and records a terminal clean/rejected receipt first; a clean object can then be attached to one or more draft revisions in the same developer tenant. The submission gate resolves the latest accepted receipt through `app_listing_revision_media.object_version_id`. Pending/error job attempts are operational scan-run telemetry, not terminal evidence receipts. Only clean/rejected terminal verdicts are stored in this evidence table.

## Ephemeral PostgreSQL validation added
The repository's Backend CI workflow applies draft SQL 0028, 0029 and 0031 after the existing marketplace source/submission/APK draft prerequisites, then runs catalog assertions and lifecycle behavior checks on its disposable PostgreSQL service. Migration 0031 explicitly adds `listing_media.upload.quarantined.v1` to the domain outbox allowlist while retaining all existing event types. The behavior scripts cover:
- Developer intake cannot mark an object clean; it can only move a completed upload into quarantine.
- Upload session completion requires a full set of exact-size part receipts.
- Scanner role can produce the terminal clean verdict and matching immutable scan receipt.
- Scan receipts reject mutation.
- Listing attachment requires a current clean scan and MIME-compatible media slot.
- The domain outbox accepts the exact Listing media quarantine event and rejects unregistered media event types.

This CI path is separate from the other backend validation workflow, whose migration step applies only formal migrations. The draft SQL validation must be observed green on the latest branch head before the SQL is considered rehearsed. No Neon/staging/production database is touched.