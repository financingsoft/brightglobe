# Globe Play V1 — Implementation Blueprint (pre-code integration)

This is a source-grounded engineering blueprint, not implemented code or CI evidence. Base the implementation on the existing route/service/schema sources and the unified cross-layer contract.

## Source files reviewed
- backend/src/marketplace/developer-app-routes.ts
- backend/src/services/marketplace-apps.ts
- backend/src/db/marketplace-schema.ts
- backend/src/marketplace/canonical-listing-schema.ts (typed schema on integration branch)

## Current defects to close
- Route schemas only accept basic localized listing fields; strict parsing rejects canonical rating/privacy/rights/compatibility additions.
- Service normalization persists privacyDisclosure as empty object and metadata checksum excludes canonical declarations.
- DB revision fields have nullable contentRating and JSON privacyDisclosure but no durable rights evidence, rating questionnaire data or disclosure versioning.
- Platform target currently lacks structured device families and version semantics; region allowlist is JSON and status constraints do not define semantics.
- Submission validator only checks name/description, unique locales and at least one platform; completeness and immutable canonical snapshots require verification.
- UI, public DTO, media intake and scanner completeness are not verified in this blueprint.

## Implementation sequencing and dependency ownership
1. Schema package: canonical schema, cross-field validation, platform-specific rating adapter, typed privacy declaration, compatibility validators, durable rights evidence shape. Strict unknown keys.
2. DB migration: add revision schema version, rating questionnaire records, privacy schema version, durable rights attestation table, compatibility normalized fields and device families. Do not populate evidence fields on legacy rows. Keep old drafts valid for reads but explicitly incomplete for submission.
3. API: add strict route schemas and field error mapping. Route and service share validation and normalized output. Idempotency replay digest binds request data.
4. Service: transactionally write revisions, compatibility, evidence, checksum and audit trail. Rights evidence tied to revision/policy version/actor/time/scope; require renewed confirmation on material changes.
5. Submission readiness: return deterministic blockers with field paths and remediation. Reject submissions transactionally when blockers exist. Snapshots capture normalized data plus schema versions and all media scan references.
6. UI: generated/shared types; form controls and validation; save/re-read roundtrip; blocker list; narrow-screen and desktop behavior.
7. Public API: separate projection and tests proving no private evidence or storage paths.
8. E2E and CI: integration tests against database, migration fixtures, auth matrix, snapshot tests, media fail-closed, mobile/desktop E2E and exact commit CI.

## API field map
| Canonical field | Route input | Revision storage | Snapshot | Public projection |
|---|---|---|---|---|
| locale/name/tagline/description | localized draft schema | existing columns | include | published allowlist |
| website/privacy/support URLs | HTTPS normalized | existing columns | include | published allowlist |
| platform rating questionnaire | schema extension | new structured/versioned storage | freeze | derived public age rating only |
| privacy disclosure | schema-versioned | jsonb plus version | freeze | approved declaration only |
| rights attestation | evidence object, not boolean | durable evidence table | evidence ID/hash | never expose evidence |
| platform/architecture/OS/device family | compatibility schema | target table + migration | freeze | only public compatibility |
| region policy | ISO alpha-2 and status semantics | normalized target fields | freeze | published availability only |
| media slot and scan evidence | server-owned media refs | revision media and scanner registry | freeze evidence | approved media only |

## Blocker behavior
The submission readiness service must produce stable codes and field paths, including missing locale, platform compatibility, rating questionnaire, privacy declaration, rights confirmation, required media, and clean scan evidence. Scanner errors or missing scanner deployment evidence fail closed.

## Test matrix / release gate
- DB migration and legacy draft fixture.
- Schema cross-field validation and strict unknown-key tests.
- API/service round-trip and normalization.
- Rights evidence persistence, scope, reconfirmation and audit.
- Rating adapter separation and completeness.
- Privacy contradictions, retention and version semantics.
- Compatibility version parser, range, family and platform constraints.
- Region semantics.
- media slot completeness and foreign-reference prevention.
- idempotency key request digest/replay and conflict.
- immutable snapshot checksum.
- tenant isolation/auth failures.
- public projection allowlist.
- PC/mobile UI E2E.
- Exact commit CI green, documented without claiming absent runs.

## Explicitly not authorized
No production DB migration, deployment, secrets, DNS, scanner production activation, app-store submission, payments, IAP, payout, free onchain transfer.
