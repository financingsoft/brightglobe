# Globe Play — Public Read API Contract

**Status:** Draft implementation contract · Public read Worker scaffold implemented; projection publisher and Staging proof pending  
**Applies to:** `play.globeapps.com`, `globe-play` public read boundary  
**Depends on:** PLAY_MARKETPLACE_MASTER_CONTRACT.md, PLAY_MARKETPLACE_DATA_CONTRACT.md, PLAY_DATA_MODEL_V2_CONTRACT.md, PLAY_ROUTE_POLICY_MANIFEST.json

## 1. Purpose and ownership

This contract defines the anonymous, cacheable public read model consumed by the public marketplace website. Neon remains the transactional source of truth. The public API MUST serve a versioned, denormalized projection built only from published and approved catalogue, publisher, release, media and review data. A public page request MUST NOT perform N+1 reads or aggregate transactional review tables.

The projection is derived and rebuildable. It must not contain private publisher evidence, personal data, moderation notes, drafts, pending submissions, private object keys, unapproved artifacts or internal risk signals.

## 2. API conventions

- Base path: `/api/v1/play`.
- Public endpoints are anonymous GET only; they expose published data.
- Every response includes `data`, `meta`, and a request ID header (`X-Request-Id`).
- JSON response schema is versioned with `schemaVersion: 1`.
- Locale is an explicit allowlisted BCP-47 locale query parameter. If a translation is unavailable, return the declared fallback locale in `meta.contentLocale`; do not pretend a translation exists.
- Slugs are normalized, case-stable and never accepted as authorization credentials.
- Unknown/unpublished/withdrawn apps return the same public 404 envelope to avoid enumeration.
- All lists use bounded cursor pagination with deterministic ordering.
- Public response bodies contain no Set-Cookie and never vary by user, session, IP or Authorization.
- Cache policy is explicit: app detail 600 seconds edge TTL; review pages 120 seconds; stale-while-revalidate is permitted within the route manifest.
- Responses include `ETag` and `Last-Modified` where the projection supports them.
- Cacheable responses attach targeted Cloudflare `Cache-Tag` headers using the tag vocabulary in Section 6; the public read Worker does not hold cache purge credentials.
- `Cache-Control` alone is not proof of Cloudflare edge caching. Staging must verify HIT/BYPASS, cache key, invalidation and origin request rate.

## 3. App detail

### Request

`GET /api/v1/play/apps/{slug}?locale={locale}`

### Success response

```json
{
  "data": {
    "id": "canonical-uuidv7",
    "slug": "example-app",
    "name": "Example App",
    "tagline": "A concise product summary",
    "description": "Published description",
    "appType": "app",
    "contentLocale": "en",
    "publisher": {
      "slug": "example-publisher",
      "name": "Example Publisher",
      "verificationStatus": "verified",
      "websiteUrl": "https://publisher.example"
    },
    "categories": [{ "slug": "productivity", "name": "Productivity" }],
    "media": [{ "type": "icon", "url": "https://media.example/icon.webp", "alt": "Example App icon", "width": 512, "height": 512 }],
    "platforms": [{ "platform": "android", "minimumOsVersion": "10", "availabilityStatus": "available" }],
    "latestVersions": [{ "platform": "android", "versionName": "1.2.0", "releasedAt": "2026-11-01T00:00:00Z", "releaseNotes": "Published notes", "distribution": [{ "type": "official_store_link", "label": "Google Play", "url": "https://play.google.com/store/apps/details?id=example" }] }],
    "privacyPolicyUrl": "https://publisher.example/privacy",
    "supportUrl": "https://publisher.example/support",
    "websiteUrl": "https://publisher.example",
    "rating": { "average": 4.4, "count": 125 },
    "publishedAt": "2026-10-01T00:00:00Z",
    "updatedAt": "2026-11-01T00:00:00Z"
  },
  "meta": { "schemaVersion": 1, "contentLocale": "en", "requestedLocale": "en" }
}
```

Rules:
- All fields are sourced from the published immutable listing revision and approved release projection.
- `publisher.verificationStatus` is only `verified` when the trust workflow confirms it; otherwise use `unverified`.
- `rating` is omitted when there are no eligible published first-party reviews. It must be a precomputed aggregate and match visible page content.
- `distribution.url` may be a validated official public store/developer URL only. Never return R2 object keys or long-lived hosted package URLs. Globe-hosted downloads require a separate live authorization endpoint.
- Do not return app versions that are draft, scanning, rejected, quarantined or withdrawn.
- Unknown slug and non-public app state both return 404.

## 4. Published reviews

### Request

`GET /api/v1/play/apps/{slug}/reviews?locale={locale}&cursor={opaque-cursor}&limit={1..20}`

### Success response

```json
{
  "data": {
    "app": { "slug": "example-app", "name": "Example App" },
    "rating": { "average": 4.4, "count": 125 },
    "items": [{
      "id": "canonical-uuidv7",
      "title": "Useful for my workflow",
      "body": "A first-hand experience report.",
      "rating": 5,
      "author": { "displayName": "Alex", "publisherAffiliation": "none" },
      "appVersion": "1.2.0",
      "createdAt": "2026-11-03T12:00:00Z",
      "helpfulCount": 8,
      "publisherResponse": {
        "body": "Thank you for the feedback. We have fixed the reported issue.",
        "publishedAt": "2026-11-04T09:30:00Z"
      }
    }],
    "pageInfo": { "nextCursor": null, "hasNextPage": false }
  },
  "meta": { "schemaVersion": 1, "contentLocale": "en", "requestedLocale": "en" }
}
```

Rules:
- Only published reviews are returned. Hidden, pending, rejected and removed content is excluded.
- Author display names follow the public profile consent policy; no email or canonical user ID is exposed.
- Affiliation disclosure is always explicit.
- `publisherResponse` is omitted or null when no response has been approved. When present, it contains only the approved response body and its public publication timestamp; pending revisions, rejected edits, canonical identities, staff identities and moderation notes are excluded.
- Reviews are ordered deterministically by `createdAt DESC, id DESC`.
- Limit is clamped to 20. Cursor is opaque and tamper-resistant.
- Rating aggregate is precomputed; never execute COUNT/AVG over the transactional review table per request.
- First page may be indexable only after the review quality threshold and route SEO policy are met. Paginated pages are noindex unless separately justified.
- Review submissions, votes and reports are separate authenticated write endpoints and are never CDN cached.

## 5. Error envelope

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "The requested public resource was not found.",
    "requestId": "opaque-request-id"
  }
}
```

Do not reveal whether a hidden/draft/rejected resource exists.

## 6. Projection and invalidation

- Projection updates are driven by transactional outbox events after publication, approved listing edits, publisher trust changes, release activation, review moderation, review publication and takedown.
- Queue consumers are idempotent and version-check events.
- Update the projection before invalidating its affected cache tags.
- Tags: `app:{slug}`, `app:{slug}:reviews`, `developer:{slug}`, `category:{slug}`, `locale:{locale}`.
- Takedown immediately disables download authorization and invalidates public detail/review projections; cached informational content must not grant download access.
- No zone-wide purge for a single resource mutation.
- Projection rebuild must be possible from approved source records and event history.

## 7. Required Staging verification

- Contract tests for published versus unpublished state and locale fallback.
- Public response schema validation and OpenAPI generation.
- Confirm no Set-Cookie, Authorization variation, personal fields or private object keys.
- Cloudflare HIT for anonymous repeated detail/review requests; BYPASS for private/write endpoints.
- Cache key normalization and cross-tenant isolation.
- Publish/edit/review moderation/release/takedown invalidation tests.
- Cold/warm/concurrent-miss tests and origin request counts.
- Measure Neon queries per 1,000 warmed anonymous page views against master-contract target.
- Verify Neon scale-to-zero behavior and stale cache behavior during origin sleep/outage.

This document does not authorize a Neon migration, Staging migration, Worker deployment, DNS change, R2 public access change or Production action.


---

## 8. Public listing completeness and web-consumption gaps — proposed amendment

**Status:** Proposed contract clarification · Product, Security and Engineering review required  
**Purpose:** Convert already-approved Master Contract disclosure, distribution and discovery requirements into explicit public projection and web acceptance rules. This section does not authorize new runtime routes, schema migrations, download infrastructure or production deployment.

### 8.1 Public trust and safety disclosures

The Master Contract requires published listings to expose applicable content rating, privacy/data-safety disclosures, supported platforms, OS/device requirements, distribution region and eligibility. The current public detail example and \`PublicAppDetail\` consumer type omit several of these fields.

The inspected source schema already has:
- \`app_listing_revisions.content_rating\`;
- \`app_listing_revisions.privacy_disclosure\`;
- \`app_listing_platform_targets.region_allowlist\`;
- platform, minimum/maximum OS, architecture and availability status.

Before calling the public detail contract complete, define and test an allowlisted projection for:
- content/age rating and rating jurisdiction or scheme;
- user-facing privacy/data-safety summary and permission disclosures, excluding private evidence and internal reviewer notes;
- published app locales/languages, distinct from the requested UI locale;
- platform compatibility, architecture and OS range;
- region eligibility/availability, including the meaning of unavailable, planned and region-limited.

Do not expose raw internal JSONB or unrestricted region allowlists. The projection builder must validate and normalize values and publish only fields intended for public display. If a required disclosure is absent, the web page must show an explicit unavailable/not-provided state or block publication according to policy; it must not silently imply that no permissions or data collection exist.

### 8.2 Publisher verification scope must not overstate app trust

A single \`publisher.verificationStatus\` boolean-like value is insufficient to communicate what was verified. The Developer Platform Contract states that verifying an account does not automatically verify ownership of every submitted app.

The public projection and UI must distinguish, where applicable:
- publisher identity/legal-entity verification;
- publisher authorization to distribute this specific app/IP;
- package identity and signer/provenance validation;
- artifact security scan result and independent release approval.

These are separate trust facts. A verified publisher badge must not imply that every app, package or release is verified. Define a minimal public-safe \`verificationScope\`/trust-summary vocabulary and wording before rendering a badge. Never expose identity documents, private evidence, reviewer notes or scanner internals.

### 8.3 Distribution selection and authorization behavior

The current web detail implementation chooses the first distribution link across all latest versions and renders it as one generic external link. That behavior is not an acceptable cross-platform distribution contract.

The public projection and web page must:
- group available distribution choices by platform and version;
- distinguish official store, verified publisher destination and Globe-hosted verified APK;
- show compatibility and region eligibility before presenting an action;
- never choose a source by array order or silently hide other valid platforms;
- never render a hosted artifact as a permanent public URL;
- route Globe-hosted APK actions through a separately specified, live authorization endpoint that checks current release/artifact approval, user/request policy, region eligibility and takedown/revocation state before issuing a short-lived object-specific URL;
- show a safe unavailable state when no eligible source exists for the selected platform/region.

The exact download-authorization request/response, anonymous versus authenticated policy, rate limits, audit event, URL expiry, range/resume behavior and revocation semantics must be defined in the distribution API contract before implementation. Public app detail projections must contain no R2 object key, private object version, long-lived signed URL or reusable download token.

### 8.4 Version history completeness

The current detail response contains \`latestVersions\`, while the Master and Discovery contracts require version/release history. Define whether V1 exposes a bounded history in the detail response or a separate cursor-paginated public endpoint.

Whichever shape is approved must:
- include only approved, publicly released versions;
- preserve platform and release-track distinctions without exposing internal/beta-only tracks;
- include version name/code only where safe, release date, notes, compatibility and public distribution availability;
- exclude draft, scanning, rejected, withdrawn and security-revoked artifacts;
- use deterministic ordering and bounded pagination;
- update cache tags on release activation, withdrawal and takedown.

Do not label a latest-version summary as complete version history.

### 8.5 Web rendering and failure semantics

The web data helper must preserve the distinction between:
- confirmed public 404 (unknown, unpublished or non-public resource);
- upstream 5xx/timeout/network failure;
- missing or invalid API origin/configuration;
- invalid JSON/schema version or malformed projection.

Only a confirmed public 404 may become a not-found page. Temporary upstream failure must render a retryable service-unavailable state and must not be converted into a false SEO 404 or cached as a permanent absence. Configuration details and private upstream responses must never be shown to visitors.

For reviews, the web route must expose the public API's cursor pagination with an accessible load-more/page-navigation interaction, preserve locale and app scope in the cursor flow, and keep paginated review URLs noindex unless separately approved. The app detail page must either render a bounded selection of actual published review excerpts from the approved projection or remove any presentation that implies reviews are shown there.

### 8.6 Explicit public-page acceptance cases

Add automated and Staging acceptance for:
- a verified publisher whose specific app authorization is not verified;
- an approved app with no eligible download source for the visitor's platform/region;
- an app with multiple platforms and multiple distribution choices;
- a Globe-hosted APK before and after takedown, including expired and replayed authorization;
- missing content-rating/privacy disclosure and region-limited availability;
- app with multiple published locales and a visitor selecting another UI locale;
- app with multiple historical releases and one withdrawn version;
- a genuine 404 versus API outage versus invalid projection;
- reviews with more than one page, empty reviews and a temporary API failure.

These tests validate public-safe presentation and state mapping; they do not replace the security, release, legal or Staging gates in the Master Contract.

### 8.7 Findings classification

The following are source-audit observations, not claims that the whole repository lacks these capabilities:
- \`PublicAppDetail\` and the public detail contract example omit content-rating/privacy-disclosure and explicit region/language availability fields even though source-schema and Master Contract requirements exist.
- The detail page currently renders a single distribution action by taking the first eligible link, rather than selecting by platform/region.
- The publisher badge does not display a verification scope and can be misread as app/package approval.
- The current public detail response provides \`latestVersions\`; a complete version-history API/UI contract is not specified here.
- The web API helper collapses non-404 failures and invalid configuration into \`null\`, which the detail route treats as not-found.
- The reviews page fetches one page but does not expose its returned cursor.

No runtime implementation or migration is authorized by this amendment.
