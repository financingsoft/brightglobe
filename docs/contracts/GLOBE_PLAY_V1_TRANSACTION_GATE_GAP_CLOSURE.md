# Globe Play V1 — Transaction Gate Integration Gap Closure

Status: implementation gate / engineering contract. No production migrations or deployments authorized.

## Verified current behavior
- `submitMarketplaceListing()` uses a transaction, locks the developer/app/revisions, checks idempotency, draft status, duplicate locale, name/description, and presence of platform rows, then creates a checksum-backed snapshot, submission/revision records, audit event, and outbox event.
- The snapshot includes listing revision data, category IDs, platform compatibility rows, and media references.
- Platform target DB rows currently persist platform, architecture, min/max OS version, availability status and region allowlist. They do **not** persist device-family selections in the inspected schema.
- Revision DB rows persist contentRating and privacyDisclosure JSONB, but durable rights attestation records are not represented in the inspected tables.
- Media revision rows persist type/object-version/alt text/order. The inspected submission path selects these references but no trusted scan-state join was visible in the submission function excerpt.
- The submission function currently checks platform presence and basic name/description, not the comprehensive readiness evaluator from PR #96.

## Required integration before the gate can be considered complete
1. **Trusted evidence retrieval:** load authorization attestations, media-object metadata, scanner receipts and moderation status using revision-scoped server queries inside the transaction; do not accept evidence flags from the client.
2. **Schema and persistence:** reconcile canonical schema fields with DB storage, particularly deviceFamilies, privacy declaration, rating questionnaire per platform/store, regions, media slot requirements and rights evidence. Explicit migrations, constraints, indexes, rollback and compatibility plan are required.
3. **Readiness enforcement:** call the readiness evaluator inside the same transaction, after loading authoritative records and before creating submission/snapshot records. Reject with structured field-path errors.
4. **Per-locale/per-platform completeness:** evaluate each submitted locale and each platform target against its platform-specific requirements. Do not treat a single locale's evidence as covering other locales.
5. **Media policy:** derive required slots from platform/app type/store contract; validate object-version linkage, slot uniqueness, ownership, media dimensions/format where applicable, and scanner evidence freshness/status. Fail closed when scan state is absent, expired, errored, or non-clean.
6. **Rights attestation:** persist actor, timestamp, attestation text/policy version, scope (app/revision/locale), and immutable linkage. Ensure app-wide rights flags cannot silently cover newly added locales/revisions.
7. **Snapshot integrity:** snapshot all authoritative canonical fields, platform-specific questionnaires, compatibility/device family, regions, rights receipt identifiers/checksums and media scan evidence identifiers/checksums. Preserve deterministic serialization and checksum.
8. **Concurrency:** lock/update relevant revision and evidence records or use version checks to prevent evidence/listing changes racing with submission. Preserve idempotency and transaction rollback.
9. **Errors/API:** map readiness blockers to stable API codes and paths, retain no-store responses, avoid leaking private scanner or object-storage data.
10. **Tests:** unit and DB-backed transaction tests for missing/untrusted evidence, revoked/expired rights, per-locale gaps, media scan status and freshness, duplicate slots, incompatible OS/family/regions, idempotent replay, concurrent submissions, snapshot determinism, rollback, and API error shape. Test CI must run these, not merely compile test files.

## Observed implementation mismatches to resolve
- Canonical compatibility schema expects device families, but inspected DB table lacks device-family storage.
- PR #95 compatibility validation is a pure module; current submit path does not invoke it.
- PR #96 readiness evaluator is a pure module and accepts evidence-presence booleans; it is not yet transaction-integrated and its tests have not been executed.
- Rights attestation persistence and authoritative scan evidence query are not yet established by the inspected sources.
- The canonical listing schema and DB/revision persistence are not yet proven field-parity complete; do not claim parity until migration, service round-trip, UI and integration tests verify it.

## Acceptance criteria
- The same DB transaction performs authoritative evidence retrieval, readiness evaluation, immutable snapshot creation, submission records, revision status transitions, audit event and outbox event.
- All blockers fail closed and produce stable structured field paths.
- DB-backed tests and required CI checks pass.
- Frontend and backend contract parity is demonstrated by tests and actual field round-trip.
- No production migration/deployment/scanner activation occurs in this PR.
