# Globe Play V1 — Android Artifact Scanning & Trust Contract

**Revision:** 1.0 proposal · 2026-11-29  
**Authority:** `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` Revision 1.1  
**Depends on:** `GLOBE_PLAY_ARTIFACT_INTAKE_CONTRACT.md`, `PLAY_RELEASE_LIFECYCLE_CONTRACT.md`, `PLAY_ADMIN_OPERATIONS_CONTRACT.md`  
**Status:** Architecture decision for implementation; production activation is blocked on Cloudflare Containers scheduling-policy stability and Staging security acceptance.

## 1. Goal and trust boundary

Convert a completed private APK upload into a verified, immutable artifact candidate without conflating:
- upload completion;
- malware scan verdict;
- APK package/signature validation;
- staff artifact approval;
- release approval;
- public distribution authorization.

A successful upload is only `uploaded_quarantined`. It is never a clean scan, artifact approval, release approval or download entitlement.

## 2. Scanner technology decision

V1 scanner baseline:
- **ClamAV 1.5.x** using the official Debian-based ClamAV container image, with FreshClam signature updates.
- **Android SDK Build Tools** `apksigner` for APK signing verification and certificate fingerprint extraction.
- **Android SDK Build Tools** `aapt` for package identifier, version code, version name and manifest metadata extraction.
- A bounded ZIP structure validator that rejects unsafe paths, duplicate entries, encrypted archives, malformed central directories, excessive entry counts, excessive uncompressed size and extreme compression ratios.
- SHA-256 computed by the scanner while streaming the object. Publisher-provided digest remains untrusted and is compared only as a claim.

ClamAV is a signature-based malware layer, not a guarantee that an APK is safe. It is combined with archive validation, Android package metadata validation, signature verification, signer continuity, manual security review and release controls. Do not describe a clean verdict as a guarantee of safety.

## 3. Cloudflare event and execution architecture

1. R2 quarantine bucket receives a completed multipart object under the server-generated `quarantine/` prefix.
2. R2 `object-create` event notification sends a compact event to a dedicated Cloudflare Queue. R2 documents that `object-create` includes `CompleteMultipartUpload`.
3. A dedicated Artifact Scanner Worker consumes the queue message. It validates bucket, prefix, key, size and ETag, then resolves the matching upload session from Neon. It never trusts a queue message as the authoritative object identity.
4. If the R2 event arrives before the upload-session transaction commits, the consumer delays/retries; it does not acknowledge an unknown session.
5. The Worker obtains the R2 object using the server-recorded key and streams it to a private Durable Object Container process. The Container has no public ingress and receives no database credential.
6. The scanner Container writes the bounded stream to ephemeral disk, computes SHA-256, runs ZIP structure validation, ClamAV, `apksigner` and `aapt`, then returns a bounded structured result.
7. The Scanner Worker validates the result against the exact upload session and app-version declarations, records an immutable scan run, and performs the approved/quarantine storage transition transactionally.
8. A clean result copies the object to a separate private approved-artifact R2 bucket. Only after the copy is verified by HEAD, ETag and byte size does the Worker create the approved storage-object version and artifact row.
9. A malicious or suspicious result never copies the object to the approved bucket. It remains quarantined for the configured evidence-retention period and is not downloadable.
10. Queue redelivery is expected. Scan-run uniqueness and upload-session state make processing idempotent. Transient failures retry with bounded delay; exhausted messages go to a dead-letter queue and raise an alert.

### Worker and bucket separation

| Principal | Quarantine bucket | Approved-artifact bucket | Database authority |
|---|---|---|---|
| Developer Worker | Create multipart / write only through its binding | No binding | Draft versions and upload-session/part lifecycle only |
| Artifact Scanner Worker | Read and delete after retention policy | Write and verify copies | Scan runs, storage-object versions, artifact candidate creation |
| Staff Review Worker | Restricted evidence reads only when authorized | Read metadata only | Review findings/decisions; no package mutation |
| Distribution Worker | No binding | Read-only | Authorized distribution source and download authorization |
| Public Consumer | No direct bucket binding | No direct bucket binding | Public metadata only; download goes through authorized delivery path |

Quarantine and approved artifacts must be different private buckets, not merely prefixes in one bucket. No public bucket, R2 custom domain or anonymous object URL is permitted.

## 4. Container runtime and production gate

The implementation target is the Cloudflare Durable Object Container API, not the deprecated `@cloudflare/containers` Container class.

- Initial instance target: `standard-3` (2 vCPU, 8 GiB memory, 16 GB disk) for up to 2 GiB APKs and ClamAV's memory requirements.
- `enableInternet` remains false. Any signature database update traffic must pass through an explicit HTTPS egress interceptor with an allowlist limited to ClamAV database hosts. No general Internet egress.
- The image uses a pinned ClamAV release and a controlled Android Build Tools version. Image and signature-database versions are stored with every scan result.
- The scanner fails closed when signatures are stale beyond the configured freshness window, the Container is unhealthy, a scan times out, or package/signature extraction is incomplete.
- Queue batch size and concurrency start at 1 per scanner shard. Scale only after measured CPU, memory, scan duration, queue backlog and cost evidence.

**Platform risk:** Cloudflare's current `durable_object` Container scheduling policy is documented as public beta. Production activation is blocked until that policy is GA or the platform owner explicitly approves the beta dependency after Staging soak, recovery testing and cost review. Do not silently switch to the deprecated default scheduling policy.

## 5. Resource and parser limits

V1 hard limits:
- APK compressed size: 1 byte–2 GiB.
- ClamAV `MaxFileSize`: 2 GiB; `StreamMaxLength`: 2 GiB.
- ClamAV `MaxScanSize`: 4 GiB; recursion depth: 16; maximum scanned files: 10,000; scan time: 10 minutes.
- ZIP entries: maximum 10,000.
- Total declared uncompressed size: maximum 4 GiB.
- Compression ratio: maximum 200:1 per entry and in aggregate.
- Reject absolute paths, parent traversal, backslashes, duplicate normalized paths, symlinks, encrypted entries, malformed ZIP structures and unsupported multi-dex/manifest layouts.
- Scanner process timeout and temporary-disk cleanup are mandatory. No APK code is executed.

These are conservative V1 guardrails and must be validated against legitimate large Android packages during Staging. Any limit increase requires a contract revision and abuse-test evidence.

## 6. Package identity and signing policy

The developer must declare `packageIdentifier` when creating Android version metadata. Scanner-extracted values must match:
- package identifier;
- version code;
- version name;
- expected Android platform.

The scanner runs `apksigner verify` and stores the signer certificate SHA-256 fingerprint. V1 accepts a single signing identity. The first approved release establishes the publisher/app signer fingerprint. Later releases must match the latest approved signer. A changed signer is `suspicious` and held for explicit security review; automatic key rotation is not supported in V1. Do not treat a valid APK signature as proof that the publisher is authorized to change signing identity.

## 7. Data model and state transitions

Add the following durable records in a draft migration:

### `marketplace.storage_object_versions`

- ID, storage provider, bucket name, object key, object ETag, size bytes, SHA-256, content type, status and timestamps.
- Unique bucket/object key.
- Status: `uploading`, `quarantined`, `approved`, `rejected`, `aborted`, `expired`, `deleted`.
- Object identity is immutable. Only explicit storage lifecycle transitions may update status and verified object metadata.
- Upload session references its quarantine storage-object version. A clean scan creates a separate approved storage-object version in the approved bucket; it never mutates the quarantine object into a public object.

### `marketplace.app_artifact_scan_runs`

- Upload session, app version, quarantine storage-object version, object ETag, scanner engine/version, signature database version, SHA-256, verdict, package/version metadata, signer fingerprint, bounded findings JSON, duration, start/completion timestamps and error code.
- Verdict: `clean`, `suspicious`, `malicious`, `error`.
- Immutable append-only result rows; unique idempotency boundary on upload session + object ETag + scanner version + signature database version.

### Existing `marketplace.app_artifacts`

- Add `upload_session_id` with a unique constraint for idempotent artifact creation.
- Link `storage_object_version_id` to the approved storage-object version for clean candidates; use a NOT VALID FK first if legacy rows require a backfill.
- Clean scanner result creates an artifact candidate with `scan_status=clean` and `approval_status=pending`.
- Suspicious/malicious results remain in scan-run/evidence records and never become a distributable artifact.
- Artifact approval remains a separate Staff Review operation.

### `marketplace.app_versions`

- Add required Android `package_identifier` declaration for the Android version-creation route. Do not globally prohibit iOS/web metadata; this Android intake route alone creates Android draft versions.
- Keep version lifecycle independent from scan verdict and release approval.

## 8. Failure and retry rules

- R2 event arrives before DB commit: retry with short delay.
- Missing/mismatched object, ETag, size or custom metadata: quarantine/reject and record evidence; never approve.
- ClamAV detects malware: verdict malicious, immutable evidence, no approved copy.
- APK signature invalid, package mismatch, version mismatch, signer change or unsafe archive: verdict suspicious or malicious according to the finding policy; no approved copy.
- Signature database stale, scanner unavailable, timeout, R2 transient failure or DB transaction failure: verdict error/retry; keep object quarantined.
- Queue retry exhaustion: dead-letter queue, alert, operator replay after fixing the cause. No automatic clean fallback.
- Duplicate queue delivery or repeated completion: idempotent scan-run and artifact uniqueness; no duplicate artifact rows or approved object copies.

## 9. Retention and operations

- Incomplete multipart sessions: abort after 7 days through a controlled cleanup job.
- Quarantine objects: retain at least 30 days for scan failures and security evidence; malicious/suspicious evidence retention follows the approved security/legal policy.
- After a clean approved copy is verified and retention expires, delete the quarantine copy with an immutable audit event.
- Approved objects remain private and immutable; deletion/revocation is an explicit security operation.
- Alert on queue backlog age, dead-letter count, stale signature DB, scanner errors, scan duration p95, object copy mismatch, container restarts and repeated signer/package mismatches.
- Provide manual replay, quarantine inspection and evidence export under Staff RBAC and audited step-up.

## 10. Acceptance gates

- PostgreSQL migration and assertions pass on disposable PostgreSQL 16; no shared Neon migration.
- EICAR positive test is detected; known-clean signed APK passes.
- Invalid signature, wrong package ID, wrong version code/name, changed signer, ZIP traversal, duplicate paths, symlink, encrypted ZIP, zip bomb, oversized APK, malformed archive and ClamAV timeout all fail closed.
- Queue duplicate, out-of-order, early event, retry, DLQ and manual replay tests pass.
- R2 quarantine-to-approved copy verifies object size, ETag, SHA-256 and metadata; approved bucket remains private.
- Scanner DB role cannot modify listing revisions, staff decisions, release approvals or distribution policy.
- Developer DB role cannot read approved bucket or create `app_artifacts`.
- Distribution Worker cannot read quarantine objects.
- No download becomes available from a clean scan alone; release approval and distribution authorization remain separate.
- Container beta risk, Staging soak, cost review, security review and recovery drill are explicitly accepted before production activation.

## 11. External platform references

- Cloudflare R2 Event Notifications: https://developers.cloudflare.com/r2/buckets/event-notifications/
- Cloudflare Queues JavaScript APIs: https://developers.cloudflare.com/queues/configuration/javascript-apis/
- Cloudflare Durable Object Container API: https://developers.cloudflare.com/containers/api/durable-object-container/
- Cloudflare Container limits and instance types: https://developers.cloudflare.com/containers/platform/limits/
- Cloudflare Container pricing: https://developers.cloudflare.com/containers/platform/pricing/
- Official ClamAV Debian image: https://hub.docker.com/r/clamav/clamav-debian
- Android APK signature verification: https://developer.android.com/tools/apksigner
