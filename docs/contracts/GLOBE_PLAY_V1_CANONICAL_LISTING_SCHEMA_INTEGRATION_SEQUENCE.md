# Play V1 canonical listing schema integration — implementation sequence and gates

Status: implementation dependency contract. No integration claimed yet.

## Existing code evidence (from PR #86 source snapshot)
- DB listing revision already contains nullable contentRating and JSONB privacyDisclosure with empty-object default.
- Developer routes currently accept name/tagline/description/website/privacy/support URLs; create localizations and update listing do not accept rating, privacy disclosure, rights attestation or full platform target objects.
- Service normalization and checksum cover listing text and current category/platform selections, but typed privacy and content-rating persistence are not wired through.
- Submission snapshot includes contentRating/privacyDisclosure columns, but current completeness validation only checks name/description, locale uniqueness, and presence of platforms.
- Platform-target table currently stores architecture, OS versions, availability and region fields; update API takes platform enum list and resets compatibility fields to universal/available defaults.
- Current getApp detail projection does not return content rating/privacy declaration or full compatibility target fields.

## Implementation tasks in one integration stage
1. Extend create/update request schemas with required/optional canonical rating, typed privacy schema, and rights attestation. Reject unknown keys and return field errors.
2. Extend AppLocalizationInput and normalization with typed privacy, rating and rights attestation. Ensure URLs remain HTTPS-only at service boundary.
3. Persist privacy declaration and rating on revisions; add migration for rights attestation if the field must be durable. Prefer an explicit rights-attestation record/field with timestamp, actor and policy-version; do not infer from a boolean alone.
4. Return all canonical fields in authorized developer detail reads, including platform compatibility records, but exclude internal storage keys, staff/review data and private identifiers.
5. Replace platform-only update with explicit compatibility inputs (platform, architecture, min/max OS, device families if DB model supports them, availability, region). Add migration/schema only after model constraints and cross-platform rules reviewed.
6. Update metadata checksum to cover canonical privacy, rating, rights and compatibility inputs consistently.
7. Submission readiness service validates all required fields and policy constraints before snapshot; snapshots immutable and versioned.
8. UI integration: typed field components, field-error envelope, localized forms, accessible labels/errors, desktop/mobile parity, save/read round-trip.
9. Tests: service normalization, DB integration, submission completeness failures, authorization negatives, snapshot immutability, public DTO leak tests, PC/mobile E2E and exact commit CI.
10. CI acceptance and review; no production migrations/deployment without separate authorization.

## Blocking design questions to resolve from code before migration
- Content-rating taxonomy must be platform-aware. The current generic enum is only a provisional internal enum; do not claim Apple/Google rating equivalence.
- Rights confirmation needs policy/version, actor, timestamp and durable evidence; a boolean alone is insufficient.
- Device families and compatibility dimensions must be reconciled with actual platform target table before adding duplicate data.
- Privacy declaration must distinguish collection, sharing, retention, purposes and optional data; platform-specific disclosures may not be interchangeable.
- Required media slots depend on platform/locale and cannot be validated without asset-slot requirements and media association model.

## Acceptance gate
No implementation is accepted until every canonical field round-trips from UI -> API -> DB -> read API -> snapshot and test evidence covers negative validation, authorization, tenant isolation and immutable submissions. Draft PR and source review do not imply staging/live readiness.
