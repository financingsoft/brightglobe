# Globe Play V1 — Android Artifact Intake & Quarantine Contract

**Revision:** 1.0 · 2026-11-29  
**Authority:** `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` Revision 1.1  
**Status:** Round 6 implementation contract; scanner/provider selection remains an explicit dependency for Round 9.  
**Scope:** Android APK version metadata, resumable private R2 multipart intake, immutable upload provenance and quarantine lifecycle. No public download or approval is provided by this contract.

## 1. V1 boundary

- Globe-hosted binary intake in V1 is Android APK only. iOS uses official App Store/TestFlight distribution paths. Other desktop/web targets remain external-link metadata only until separately contracted.
- Developer uploads are private and quarantined. The bucket is not public and must not be bound to consumer/public Workers.
- An uploaded object is not an approved artifact, not a release, not a distribution source and not downloadable.
- Artifact malware scanning, package extraction, signer continuity, manual security approval and promotion to an approved bucket are separate gates. No scanner vendor is selected by this contract. Until a scanner adapter and Staging evidence exist, uploads remain `uploaded_quarantined` and cannot be approved or distributed.
- No public or signed download endpoint is implemented in this stage.

## 2. Data model

A developer creates an `app_versions` row for one Android app version, then creates an upload session. The session stores:
- opaque UUID upload ID and application-owned R2 object key;
- app/version/developer/tenant and uploader canonical identity;
- R2 multipart upload ID;
- original filename as display-only untrusted metadata;
- declared APK MIME, expected byte length and an optional publisher-claimed SHA-256;
- fixed part size, expected part count, expiry, status and completion metadata;
- immutable object-version identity and R2 ETag after completion.

The publisher-claimed SHA-256 is optional and is not a verified digest. It must never be used as provenance proof or approval evidence. The browser is not required to buffer a multi-gigabyte APK to calculate it. A trusted scanner/metadata processor must independently hash the completed object before an `app_artifacts` row is created.

## 3. Upload protocol

- Create version: authenticated owner/admin/release_manager only; Android platform; unique app/platform/version name and version code.
- Initiate upload: authenticated tenant member; server validates exact version/app/organization relationship and allowed role; fixed part size 8 MiB; maximum object size 2 GiB; maximum part count 256; 24-hour upload session expiry.
- Upload part: authenticated same uploader, same tenant and same session; part numbers are contiguous from 1; every non-final part is exactly 8 MiB; final part is the exact remaining byte count; each request is bounded and handled as a bounded part. The Worker persists the latest R2 ETag and exact byte length for each part under the upload session. Retrying a part number replaces only that part receipt while the session remains uploading.
- Complete: require exactly all expected parts, no duplicate/out-of-range part numbers, and a one-to-one match with server-recorded part numbers/ETags; client-supplied ETags are never authoritative. R2 validates the recorded ETags. Server HEADs the completed object and checks exact byte size and server-written custom metadata before changing DB state.
- Abort: only the uploader or authorized tenant admin may abort an active session; abort is idempotent.
- Retry: create and completion requests are idempotent at the session level. The developer portal resumes by skipping server-recorded completed parts and uploading only missing parts; re-uploading a part replaces its R2 ETag receipt. If R2 completion succeeded but the DB update failed, reconcile using server-generated object key and R2 metadata; never accept a different object or client-supplied key.
- Expired sessions are not resumable. Cleanup/abort of expired multipart uploads is an operational job; R2's own incomplete-upload expiry is a final safety net, not the application lifecycle.

## 4. Security invariants

- Server-generated object keys; no path, bucket, object key or R2 upload ID accepted from client as authority.
- Private R2 bucket; no public custom domain, no public Worker binding and no download URL.
- Authorization is rechecked for every part, complete and abort request. Tenant and uploader scope are checked against canonical identity and current membership.
- Role allowlist: owner, admin, release_manager. Analyst and support_readonly cannot upload or mutate version metadata.
- Content type is fixed to `application/vnd.android.package-archive`; file extension is normalized and display-only; declared MIME and filename do not prove file format.
- Size, part count, expiry, rate limit, origin/CSRF, no-store cache and request ID controls apply.
- Original object is immutable after completion. No overwrite/reuse of the object key. Session metadata and audit history are append-only except explicit lifecycle fields.
- No scanner callback, developer client or upload completion request may set scan/approval state or create an approved artifact.
- No credentials, raw upload bytes, presigned URLs or sensitive object metadata in logs.

## 5. Lifecycle

`uploading → uploaded_quarantined → (scanner intake in later stage) scanning → security_review → approved | rejected | quarantined`

For this Round 6 stage, only `uploading → uploaded_quarantined` and `uploading → aborted | expired | rejected` are executable. The later states remain owned by the scanner/security workflow. No shortcut transition is permitted.

## 6. API contract

- `POST /developers/{developerId}/apps/{appId}/versions` — create Android version metadata.
- `POST /developers/{developerId}/apps/{appId}/versions/{versionId}/artifact-uploads` — initiate multipart upload.
- `PUT /developers/{developerId}/apps/{appId}/versions/{versionId}/artifact-uploads/{uploadId}/parts/{partNumber}` — upload one bounded binary part.
- `POST /developers/{developerId}/apps/{appId}/versions/{versionId}/artifact-uploads/{uploadId}/complete` — complete and quarantine object.
- `POST /developers/{developerId}/apps/{appId}/versions/{versionId}/artifact-uploads/{uploadId}/abort` — abort.
- `GET /developers/{developerId}/apps/{appId}/versions/{versionId}/artifact-uploads/{uploadId}` — read session status.

All endpoints are private no-store. Responses never expose bucket credentials, raw object key or multipart upload ID.

## 7. Required tests and acceptance

- Authentication missing, suspended user, wrong tenant, wrong app/version, revoked membership and read-only role are denied.
- App/version relationship cannot be forged across organizations.
- Reject non-Android, invalid version, wrong MIME, malformed hash, zero/oversized files, invalid filename and excessive part count.
- Reject missing, duplicate, out-of-order, out-of-range and wrong-sized parts; enforce body bounds.
- Reject completion when R2 HEAD size or server metadata does not match the upload session.
- Completion retry after DB update failure reconciles the same immutable R2 object; it never accepts a replacement.
- Abort is idempotent; expired/aborted sessions cannot upload or complete.
- Uploaded object remains private and no artifact approval/distribution row is created.
- Database transaction rollback, immutable metadata, tenant isolation and least-privilege SQL role behavior are verified on disposable PostgreSQL.
- Worker dry-run build and TypeScript/unit tests pass. Staging R2/Neon validation is separate and requires explicit approval.

## 8. Not authorized / deferred

No scanner vendor selection, external scanner deployment, malware verdict callback, package extraction runtime, signing-certificate approval, object promotion, public bucket, download URL, CDN delivery, release publication, shared Neon migration, R2 resource creation, secrets, Worker deployment, DNS or Production operation is authorized by this contract.


## 12. Storage identity and package declaration alignment

- Every upload session must reference a durable `marketplace.storage_object_versions` row created in the same transaction. The row records the actual R2 bucket name, server-generated object key, expected size, MIME and lifecycle.
- The Developer Worker may create only `uploading` records under the `quarantine/` prefix and transition them to `quarantined`, `aborted`, `expired` or `rejected`. It cannot set a trusted SHA-256 or create an `approved` storage version.
- Upload session and storage-object state transitions occur in one database transaction and are guarded by PostgreSQL triggers. A session cannot become `uploaded_quarantined` unless its storage object row is already `quarantined` with the exact ETag/size and every part receipt exists.
- Android version metadata must declare a lowercase reverse-DNS `packageIdentifier` (Android applicationId). It is immutable across versions of the same app. iOS/web metadata is not globally prohibited; this Android upload route creates Android draft versions only.
- `storage_object_versions` is the canonical bucket/key registry. `app_artifacts.storage_object_version_id` must resolve to a verified approved storage version; do not store the only authoritative bucket/key mapping in an opaque JSON provenance field.
- `app_artifact_scan_runs` are immutable, idempotent scan evidence. A clean scan creates an artifact candidate with `scan_status=clean` and `approval_status=pending`; it never grants release approval or distribution authorization.
