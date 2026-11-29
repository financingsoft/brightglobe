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
