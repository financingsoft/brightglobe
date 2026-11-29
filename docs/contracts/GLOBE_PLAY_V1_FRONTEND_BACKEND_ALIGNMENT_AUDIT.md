# Globe Play V1 — Frontend / API / Backend Field Alignment Audit

- Audit snapshot: `595d53aa82b92903591c186e244f314cd9c73c73`
- Date: 2026-11-29
- Scope: consumer Web, developer Web, public/private OpenAPI, marketplace Worker, marketplace services/schema, projection API, staff authorization source tree.
- Authority: `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md`
- Status: source audit; **not** implementation completion, Staging verification, Production approval, or legal acceptance.

## Executive conclusion

The frontend and backend are **not fully aligned**. Some core data shapes are aligned, but there is no repository-wide generated DTO/schema contract enforcing that alignment. More importantly, many V1 capabilities are absent from the mounted runtime routes rather than merely missing a field.

The public API currently exposes only app detail and app reviews. The private developer API exposes organization/team/invitation/ownership and draft-app/localization operations on main. PR #84 adds an immutable listing submission endpoint, but remains open and unmerged; its reported CI pass is branch-only evidence. The developer UI therefore has a draft-management foundation and a backend submission command proposed in PR #84, but no complete UI-to-API submission/review/artifact/release/distribution/operational lifecycle.

## 1. Cross-layer field map

| Surface | Frontend | API validation / contract | Persistence | Audit result |
|---|---|---|---|---|
| Public app detail | `apps/play-web/src/lib/public-api.ts: PublicAppDetail` | `marketplace-api/src/contracts.ts: publicAppDetailSchema`; public OpenAPI | public projection payload | Core declared fields match in shape, but handwritten TypeScript is not generated from Zod/OpenAPI; no drift test. Contract-required fields are missing. |
| Public reviews | `PublicReviewPage`, fixed limit in `getPublicReviews` | `publicReviewSchema`, cursor pagination in public API | public review projection | API cursor fields exist; consumer UI only fetches first 20 and does not expose next cursor. |
| Developer organization | `apps/developer-web/src/components/portal.tsx` | developer OpenAPI + Hono route Zod | `developers`, `developer_memberships`, `developer_invitations` | Main fields overlap; UI response types are handwritten and response OpenAPI schemas are weak/generic. |
| Developer app draft | developer portal forms and generic `developerApi<T>` | strict Zod schemas in `developer-app-routes.ts` | apps, listing revisions, category/platform relations | Basic CRUD is present; no generated shared DTO. |
| Staff permissions | no Globe Play reviewer console | Globe Play permission catalog and existing generic staff RBAC middleware | staff principal/roles/permissions/step-up | PR #83 merged Globe Play permission keys and role seeds; reviewer routes and workflow remain absent. |

### Public app detail fields currently represented

`id, slug, name, tagline, description, appType, contentLocale, publisher, categories, media, platforms, latestVersions, privacyPolicyUrl, supportUrl, websiteUrl, rating, publishedAt, updatedAt`.

The master contract also requires richer structured disclosures and marketplace metadata. Missing or incomplete public contract fields include at least:

- age/content rating and rating authority/version;
- privacy/data-safety disclosure summary and structured data categories;
- supported languages/locales and explicit fallback indicator;
- region/country availability and distribution eligibility;
- platform-specific compatibility details (minimum OS/device/architecture where relevant);
- package size, checksum/integrity metadata and verified artifact provenance where direct hosting is supported;
- full version history and per-version availability;
- publisher verification scope and public profile details;
- support/contact/reporting and rights/authorization disclosures where applicable.

Do not expose sensitive internal review, scanner, identity, or legal evidence in the public projection.

## 2. API and route coverage

### Consumer public API

Observed OpenAPI paths:

- `GET /api/v1/play/apps/{slug}`
- `GET /api/v1/play/apps/{slug}/reviews`

Not represented as public API operations:

- search/query/suggestions/filters/sort;
- catalogue pagination;
- category index and category detail;
- publisher profile;
- charts/rankings/collections/editorial/events;
- full version history;
- user library/bookmarks/follows/update subscriptions;
- review create/edit/helpful/report and publisher replies;
- download authorization, download status, revocation and recovery.

### Private developer API

Observed operations cover:

- developer organization create/list/workspace;
- invitations create/accept/revoke;
- owner transfer;
- app draft create/list/get/update;
- localized draft update;
- category lookup.

Not represented as mounted operations:

- submission status/history UI and reviewer feedback UI; (backend submit command is proposed in open/unmerged PR #84)
- 
- immutable submission snapshot retrieval/history;
- submission status and reviewer feedback;
- artifact upload initiation/part completion/finalization;
- scanner status/evidence;
- release creation/approval/schedule/pause/rollback/withdraw;
- hosted download configuration and package provenance;
- app ownership transfer;
- publisher verification/re-verification and suspension workflow.

### Frontend route gaps

- Search page accepts a `q` query parameter in its HTML form but does not consume `searchParams` or call a search API.
- App detail links to `/developers/{slug}`, but no corresponding consumer publisher-profile route was found in the Web route tree.
- App detail chooses the first eligible external distribution link rather than asking the user to choose platform, region, compatibility and source.
- Reviews API pagination exists; the consumer page currently reads a fixed first page.
- The sitemap includes only static locale/home/category paths; dynamic published app/publisher/collection coverage is not complete.
- Responsive styling is present, but responsive layout is not evidence of complete PC/mobile feature parity.

## 3. Backend and data-layer findings

1. The marketplace private Worker mounts developer organization and draft-app route groups only.
2. The marketplace private Worker configuration inspected does not declare marketplace artifact R2 or Queue bindings.
3. Artifact metadata schema is present, but hosted artifact format is constrained to APK. The app platform enum includes Android, iOS, Web, Windows, macOS and Linux; this is a declared target enum, not proof of supported hosted packages for all six.
4. Listing revision, app version, artifact scan and distribution-source states are distinct aggregates and must remain distinct. Do not collapse them into a generic status.
5. Projection validator/projector code and tests exist. They do not prove that each canonical source mutation and outbox insert are committed atomically in the Neon transaction or that a live relay is deployed.
6. Existing staff principal/RBAC/step-up and access governance are reusable. The current permission union is BG-scoped; there are no marketplace reviewer capabilities mounted into the marketplace Worker.
7. Public app payload validation uses strict Zod; the Web client uses handwritten TypeScript types. The developer client uses generic `developerApi<T>` and does not enforce endpoint-specific DTOs.
8. Locale normalization in the service supports underscore-to-hyphen normalization, while route-level parsing uses a different validator. A shared parser and a single supported-locale policy are needed.
9. Public API client maps most non-OK responses and fetch failures to `null`; this can turn service errors into a not-found presentation. Preserve 404 versus 503/invalid-envelope states.
10. The developer OpenAPI describes paths but has weak generic responses and no useful shared component schema inventory. It is not yet a reliable field-level source of truth.

## 4. P0 implementation blockers

| ID | Work package | Required closure evidence |
|---|---|---|
| P0-01 | Shared DTO/schema generation or parity tests | Zod/OpenAPI/frontend type equivalence tests; no undocumented field drift |
| P0-02 | Public catalogue/search/category/publisher APIs and pages | Query/filter/sort/cursor contract tests and responsive browser E2E |
| P0-03 | Structured app metadata/disclosures/compatibility/region | Database + developer form + API + public projection + UI round-trip tests |
| P0-04 | Immutable listing submission and review state machine | Snapshot immutability, optimistic concurrency, role separation, audit and appeal tests |
| P0-05 | Marketplace reviewer authorization and queues | Reuse canonical staff principal; marketplace-specific permissions; conflict-of-interest and dual-control tests |
| P0-06 | Artifact intake and quarantine | Private upload, size/MIME/magic checks, checksum, archive defenses, malware scanning, fail-closed behavior |
| P0-07 | Release orchestration | Separate listing/security/release approvals; staged rollout, pause, rollback and withdrawal tests |
| P0-08 | Download authorization and revocation | Short-lived authorization, integrity checks, range/resume, rate limits, synchronous revocation tests |
| P0-09 | Publisher public profile and trust scope | Verified scope and public/private field policy; profile API/page tests |
| P0-10 | Reviews write/moderation lifecycle | Eligibility, anti-abuse, report, reply, helpful vote, moderation and appeal tests |
| P0-11 | Privacy, retention, export/deletion and legal holds | Data inventory, deletion propagation, retention jobs, audit evidence and restore-safe controls |
| P0-12 | Operational readiness | Queue reliability, observability, SLOs, backup/restore drills, incident/break-glass tests |

## 5. P1 and platform maturity gaps

- full version history, analytics/metric dictionary and export controls;
- notification preferences and delivery lifecycle beyond invitation email;
- accessibility evidence (keyboard, screen reader, focus, contrast, reduced motion, text scaling);
- SEO route/sitemap completeness and correct 404/410/503 distinction;
- API compatibility/deprecation policy and generated clients;
- legal/IP rights-holder authorization by territory, platform, term, renewal and revocation;
- SBOM/dependency vulnerability workflow and third-party provider inventory;
- measured capacity/cost budgets and alert thresholds.

## 6. Explicit V1 exclusions

Do not add paid checkout, subscriptions, seller payouts, ads, BG/BD incentives or unrestricted on-chain transfers as part of this remediation. PR #72's Devnet BG payout adapter is separate from Globe Play V1.

## 7. Execution and acceptance sequence

This is one integrated delivery stage, but it must be implemented in dependency order rather than as unsafe simultaneous schema/UI edits:

1. Freeze canonical field dictionary, state machines, permission matrix, locale policy and platform/distribution matrix.
2. Add generated DTOs or schema parity tests and correct current field mismatches.
3. Complete public discovery APIs and consumer Web pages.
4. Complete publisher submission and staff review.
5. Complete artifact intake, security scanning and release orchestration.
6. Complete download authorization, revocation, version/update and rollback.
7. Complete reviews/library, notifications, privacy, analytics, support and operations.
8. Run full CI, contract tests, tenant/role negative tests, browser E2E, accessibility, security and performance checks.
9. Perform isolated Staging migration/deployment and real workflow verification only after explicit infrastructure approval.
10. Record per-capability evidence and obtain named acceptance; Production remains separately gated.

## 8. Change-control boundaries

- Do not modify Payload core or Better Auth core.
- Reuse the existing canonical identity and generic staff identity; do not create duplicate identity systems.
- No production migration, cloud provisioning, R2/Queue binding changes, secret/DNS changes, Staging/Production deployment or live signing operation is authorized by this source audit.
- PR #81 remains open and unmerged pending explicit merge authorization.
- A green CI run proves only the checks that ran; it does not prove feature completeness or Staging acceptance.

## 9. Audit conclusion

**Field alignment: partial. Feature completeness: not achieved. V1 launch readiness: blocked.**

The highest-risk gaps are not cosmetic fields; they are the missing submission/review/artifact/release/download workflows and the missing search/catalogue/publisher public APIs. Do not label Globe Play V1 complete until the P0 work packages have implementation, automated evidence and Staging evidence.

## 7. Revision 1.1 contract closeout update (2026-11-29)

This source audit is refreshed against the PR #84 head `595d53aa82b92903591c186e244f314cd9c73c73`, not a merged mainline snapshot. The distinction is mandatory:

- PR #84 adds `POST /developers/{developerId}/apps/{appId}/submissions`, server-built immutable localized snapshot, idempotency, revision membership, audit and transactional outbox. Reported CI passed on that exact PR head. PR #84 remains open/unmerged, so this is branch-only implementation evidence.
- PR #84 does not implement private artifact upload/quarantine/scanning. Round 6 remains incomplete.
- PR #83 merged the Globe Play staff permission catalog/role definitions and action-bound step-up operation keys. It does not implement a reviewer Worker, queue, assignment, findings, decisions or a functioning review console.
- Review workflow remains a Round 7 implementation gap. The master plan Revision 1.1 defines the binding boundary and evidence gates.
- This audit is not a claim of full front-end/back-end field parity, runtime deployment, Staging verification or V1 readiness. The earlier route/field gaps listed above remain open unless separately evidenced by merged source and tests.
