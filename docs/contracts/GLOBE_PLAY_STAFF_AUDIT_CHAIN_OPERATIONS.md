# Globe Play Staff Audit Chain — Operations

**Status:** Implemented in code; key provisioning and Staging rehearsal are still required.  
**Scope:** Existing `public.staff_audit_events` table, BrightGlobe staff access governance, BG treasury recovery, Globe Play Staff Review support and restricted-evidence access.  
**Not a compliance or WORM certification.**

## 1. Integrity model

- The existing staff audit table remains the single audit log. No parallel audit database or Worker was added.
- New events receive a monotonically increasing `chain_sequence`, `previous_hash`, `event_hash`, and `key_id`.
- `event_hash` is HMAC-SHA-256 over stable canonical JSON containing the chain sequence, previous hash, key ID, and the complete minimal audit event.
- Canonical JSON sorts object keys recursively, preserves array order, serializes dates as ISO-8601, and rejects non-JSON values and non-finite numbers.
- A PostgreSQL transaction-scoped advisory lock serializes all chain writers across Worker isolates. The business mutation and audit append use the same database transaction.
- The current chain head is HMAC-verified before an append. A failed head verification aborts the business transaction.
- The existing append-only trigger continues to reject UPDATE/DELETE. A new insert guard rejects every new unchained staff audit row.
- Existing rows from before migration 0053 remain with null chain fields. They are retained, shown separately as `legacyUnchainedEvents`, and are never counted as cryptographically verified.

The chain detects modification, insertion, reordering, and broken links within the retained chained sequence. A database-only chain cannot independently detect deletion of its entire tail if an attacker can truncate the table. An external signed checkpoint or immutable off-database archive is still required for tail-truncation detection and stronger evidence retention. No WORM claim is made.

## 2. Worker key configuration

The keyring is held only in Cloudflare Worker secrets; never commit key material, place it in Wrangler vars, logs, PR comments, or database rows.

Both Workers that write `staff_audit_events` require the same keyring:
- Main BrightGlobe Worker: `globe` (`backend/wrangler.jsonc`)
- Globe Play Staff Review Worker: `globe-play-staff-review` (`backend/wrangler.staff-review.jsonc`)

Required values:
- `STAFF_AUDIT_HMAC_KEYS`: JSON object mapping key IDs to standard-base64 key material. Each decoded key must contain at least 32 random bytes.
- `STAFF_AUDIT_HMAC_ACTIVE_KEY_ID`: key ID used for new events.

Example shape only (not a usable secret):

```json
{
  "2026-12": "<base64-encoded-random-32-byte-key>",
  "2027-01": "<base64-encoded-random-32-byte-key>"
}
```

Generate keys outside the repository and secret manager, e.g. with an approved cryptographic random generator. Do not use the example values above.

Staging setup, after separately authorized migration application:
```sh
wrangler secret put STAFF_AUDIT_HMAC_KEYS --config backend/wrangler.jsonc --env staging
wrangler secret put STAFF_AUDIT_HMAC_ACTIVE_KEY_ID --config backend/wrangler.jsonc --env staging
wrangler secret put STAFF_AUDIT_HMAC_KEYS --config backend/wrangler.staff-review.jsonc --env staging
wrangler secret put STAFF_AUDIT_HMAC_ACTIVE_KEY_ID --config backend/wrangler.staff-review.jsonc --env staging
```

The commands prompt for values; do not put secrets in shell history or command arguments. Production secret provisioning and deployment require separate authorization.

If both settings are absent, audit-dependent privileged mutations and audit verification fail closed with `AUDIT_SIGNING_UNAVAILABLE`. A partial or malformed keyring fails Worker configuration. Ordinary non-audit routes are not silently given an unsigned audit fallback.

## 3. Key rotation

1. Generate a new independent random key with at least 256 bits of entropy.
2. Add the new key under a new key ID while retaining every prior key ID in `STAFF_AUDIT_HMAC_KEYS`.
3. Set `STAFF_AUDIT_HMAC_ACTIVE_KEY_ID` to the new ID in Staging.
4. Verify the chain. The verifier must continue validating old records using their recorded key IDs and new records using the active key.
5. Repeat the same secret update for the second Staging Worker, then run staff access, treasury recovery, support, and restricted-evidence access tests.
6. Production key rotation is a separately authorized operational change.
7. Retain old verification keys for at least the full retention period of every event signed by them. Never remove an old key while records still reference its key ID.
8. If a key is suspected compromised, preserve evidence, rotate to a new key, verify and export the affected sequence, and open a security incident. Rotation does not retroactively restore trust in events signed by a compromised key.

## 4. Verification API

- `POST /api/v1/staff/access/audit/verify` — requires `bg.staff.access.read`.
- `POST /api/v1/staff/play/audit/verify` — requires `globe.play.audit.read`.

The online verifier is bounded to 10,000 chained rows and returns HTTP 413 above that limit. A valid response includes the verified sequence and the count of legacy unchained rows excluded from verification. Integrity failure returns HTTP 409 with a non-sensitive failure code. Verification reads are themselves appended to the chain after successful verification.

Audit read endpoints also append a minimal audit-read event. Read events are returned only on subsequent reads.

## 5. Events covered by the chained writer

- Staff access proposal, approval, expiry, execution, principal provisioning, role assignment/revocation, suspension and activation.
- Treasury recovery proposal, approval, expiry and execution.
- Globe Play support messages/notes, case assignment, case status transitions, restricted queue visibility, and restricted support-case detail reads.
- Globe Play listing review claims, findings, change requests and independent decisions; listing appeal claims/findings/decisions; listing report claims/findings/dismissals/takedowns; review moderation claims/findings/decisions; review appeals; enforcement requests/decisions; and publisher-response decisions.
- Restricted listing appeal evidence metadata and restricted report evidence/copyright fields.
- Staff audit-chain verification and staff access/treasury audit reads.

Support-case domain events remain separately append-only and continue to carry case-level idempotency/version history.

## 6. Operational limits and follow-up

- Migration `0053_staff_audit_hmac_chain.sql` and its assertions are draft-only. They have not been applied to shared Neon.
- No Worker deployment or Production secret provisioning has been performed.
- A successful Staging migration, secret provisioning, append/verify rehearsal, key-rotation rehearsal, and authorization-negative tests are required before marking this control VERIFIED.
- External signed checkpoints or immutable off-database retention remain OPEN. The HMAC chain alone is not WORM and does not prevent privileged deletion of the entire tail.
- Incident-management mutations are now HMAC-chained by Round 10 PR #172 (merged 2026-12-11); distribution state transitions remain OPEN until the actual Round 9 release/distribution lifecycle is implemented and integrated with the shared writer.
- Audit rows contain minimal metadata only. Never add message bodies, raw APK/evidence, access tokens, identity documents, or unrestricted personal data to audit metadata.


## Incident-chain integration update — PR #172 (2026-12-11)

Incident create/update actions now append to this shared HMAC chain in the same database transaction as the incident mutation and incident event append. This code is merged in PR #172 (`98734ace5f49bcde388969b4031e72bb8392b792`) and passed exact-head CI, including PostgreSQL integration tests and Worker dry-runs. It remains **implemented but not Staging-verified** until the shared Neon migration is separately approved/applied, both Worker keyrings are provisioned in Staging, and append/verify/rotation plus authorization-negative rehearsals pass.

Distribution state transitions remain OPEN. Do not treat artifact upload/quarantine intake as distribution; integrate the shared writer when Round 9's actual release/distribution state machine exists. External signed checkpoints/off-database immutable retention also remain OPEN.
