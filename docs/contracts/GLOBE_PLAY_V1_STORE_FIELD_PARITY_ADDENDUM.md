# Globe Play Marketplace — canonical store-field parity addendum (2026-11-29)

The source inspection found that the generic listing model currently accepts locale/name/tagline/description/website/privacy/support URLs, with generic limits, while Apple and Google store metadata are not equivalent. The detailed mapping and gaps are recorded in `docs/contracts/GLOBE_PLAY_V1_STORE_SPECIFIC_FIELD_GAP_ANALYSIS.md`.

The implementation contract must preserve store-specific fields rather than flattening:
- Apple-specific subtitle, keywords, promotional text and marketing metadata.
- Google Play short description, separate from Apple subtitle.
- Version-scoped and locale-scoped release notes.
- Store/platform/device/locale-specific media slots.
- Store-specific locale mapping and validation.
- Separate adapter validation limits; current generic `tagline`/description bounds cannot be treated as store acceptance limits.

This is not a claim of implementation or current limits verification. Before coding exact limits, re-validate official Apple and Google docs. This addendum requires preserving current generic field data during migrations and prohibits silent data loss.
