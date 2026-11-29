# Globe Play V1 — Submission Transaction Gate (Source Gap and Integration Contract)

Status: Draft / implementation gate. No production migration or deployment authorization.

## Finding
The current `submitMarketplaceListing()` transaction (source inspected on `feat/play-v1-submission-readiness`) currently locks app/revisions and snapshots revision fields, categories, platform targets and media. It does not invoke the canonical listing schema or the standalone readiness evaluator. `privacyDisclosure` is stored as JSONB but new drafts initialize it as `{}`; `contentRating` is nullable; no durable rights attestation table/model is present in the inspected source. Platform-target persistence omits device families, and revision schema does not persist a rights confirmation field. Existing submission integration test demonstrates successful submission with these incomplete fields.

## Required safe gate behavior (must not be bypassed)
- Submission must fail closed until schema-backed rating, privacy disclosure, rights attestation, complete platform target data and media evidence are persisted.
- Do not treat a frontend Boolean, uploaded-media reference, client-supplied scan result or JSON field as evidence.
- Before changing draft statuses or inserting submission/outbox/audit records, load evidence within the same transaction and evaluate the canonical schema and readiness.
- Persist rights attestations as append-only records tied to revision, user, scope, timestamp and policy version. Re-attestation on revision changes must be explicit.
- Read scan evidence from trusted server-side scan/storage records; media slot completeness must be defined per platform and media requirements version.
- Platform compatibility persistence must include device families and region semantics; the currently existing target row only contains platform/architecture/OS bounds/status/region list and therefore is not yet sufficient to map the typed schema exactly.
- Submission snapshot schemaVersion must version these canonical fields; checksum includes every canonical persisted field and evidence IDs/digests, excluding mutable reviewer state.
- Transaction rollback must cover gate failure, snapshot creation, submission row, revision links/status transitions, audit and outbox.
- Idempotent replay of an already committed submission must be checked before gate evaluation, returning the original submission and checksum; replays must not create new attestations or audit events.

## Integration sequence (single cohesive stage)
1. Define durable rights attestation and media scan evidence read models; add non-production migration draft and Drizzle schema.
2. Expand platform-target schema/migration for device-family and normalized region meaning, reconcile existing architecture/region fields.
3. Build field roundtrip for rating/privacy/rights/platform compatibility/media requirements from developer API and PC/mobile UI.
4. Implement trusted-evidence readiness evaluation inside submit transaction, after idempotency replay lookup and before any state mutation.
5. Build canonical immutable snapshot + evidence manifest and checksum; then transactionally insert submission, link revisions, transition revision states, audit and outbox.
6. Add PostgreSQL integration cases for incomplete privacy, null rating, missing rights, expired/wrong-scope attestation, missing/failed scan, missing media slots, invalid compatibility, valid submission, rollback and idempotent replay.
7. Run migration assertions, unit/integration tests and CI; document evidence. No production migration/deployment in this PR.

## Known unresolved design decisions
- Content-rating questionnaire must be platform-specific and map to store rating systems; the current generic enum is not adequate for platform submission.
- Privacy declaration retention: clarify `null` meaning, revisioned policy semantics and locale-specific declaration.
- Device family and region allowlist: clarify empty vs null vs explicit unrestricted and region-limited semantics.
- Rights policy version, scope and evidence lifecycle, including authorization changes and expiry.
- Required media slot sets, accepted media dimensions/types and scan policy/version.
- Snapshot schema migration/versioning and public projection privacy allowlist.
