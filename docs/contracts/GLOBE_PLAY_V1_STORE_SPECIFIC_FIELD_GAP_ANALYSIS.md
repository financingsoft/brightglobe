# Store-specific field gap analysis from source inspection

Inspected `backend/src/services/marketplace-apps.ts` and `backend/src/db/marketplace-schema.ts` on `feat/play-v1-artifact-intake`. This is a source inspection, not a full repository audit.

## Current generic input fields observed
- locale, name (160), tagline (240), description (20,000), websiteUrl, privacyPolicyUrl, supportUrl
- categories and platform targets
- App identity slug/appType/status
- Revision contentRating and privacyDisclosure JSONB

## Store-specific gaps / incorrect conflation
| Field | Apple App Store Connect | Google Play Console | Current generic field | Gap |
|---|---|---|---|---|
| Store display name | name, store-specific limit | title, store-specific limit | name max 160 | per-store policy enforcement absent in generic schema |
| Subtitle | store-specific | no equivalent exact field | tagline 240 | mapping and limit policy absent |
| Short description | no Google equivalent | short description | tagline currently reused | needs explicit Play short description field |
| Keywords | Apple-only | no equivalent | absent | Apple-only field not represented |
| Promotional text | Apple-only | no equivalent | absent | Apple-only field not represented |
| Full description | store field | store field | shared description | store-specific validation and projection missing |
| Marketing URL | Apple field | store setup / other configuration | websiteUrl | conflated mapping |
| Support URL | platform/store requirements differ | platform/store requirements differ | supportUrl | policy-specific mapping missing |
| Privacy policy URL | required/relevant | required/relevant and policy linkage | privacyPolicyUrl | completeness and validation rules not proven |
| Release notes | per version/store limits differ | per version/store limits differ | not present in localization input | version-localized notes absent in inspected input |
| Screenshot sets | platform/device/locale requirements | device/locale requirements | media relation exists, no placement map audited | explicit typed placements/constraints missing |
| Locale normalization | store-specific locale conventions | store-specific locale conventions | generic normalization | store adapter mapping missing |

## Contract decision: do not blindly map stores onto one field
Canonical content should have shared base fields and store/platform adapters with typed fields and policy limits. Avoid lossy mapping:
- `subtitle` is not synonymous with Play `shortDescription`.
- Apple `keywords` and `promotionalText` must not be discarded.
- Release notes must be version-scoped and locale-scoped, with platform/store-specific limits applied.
- store/platform locale mapping should use explicit adapter mappings, not string rewriting guesses.
- Asset slots must be typed by platform, store, locale, device class and media role.

## Required implementation order (cohesive stage)
1. Create canonical shared listing schema and store adapter schemas, with normalized locale IDs and typed optional store-only fields.
2. Add persistence migrations and compatibility mapping for existing fields; preserve existing data and don't silently drop `tagline` values.
3. Update API DTO, route validation, OpenAPI and server services.
4. Update developer UI to edit and preview shared plus store-specific fields, with per-field guidance/limits.
5. Update revision snapshots to include the normalized store/platform metadata, version release notes and asset placements.
6. Add validation, API round-trip, UI parity, projection privacy and migration regression tests.
7. CI must pass before non-draft status. No live migrations or deployment in this stage.

## References
Official store-specific field and metadata rules must be validated against Apple App Store Connect and Google Play documentation before implementation and CI acceptance. Do not assume exact current limits based solely on this audit table.
