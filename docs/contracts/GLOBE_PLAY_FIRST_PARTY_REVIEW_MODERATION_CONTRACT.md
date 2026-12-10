# Globe Play — First-Party Review Moderation & Rating Projection Contract

**Status:** Proposed — Product, Trust & Safety, Security and Data approval required  
**Delivery scope:** Marketplace Implementation Plan, Round 8 — User Interactions  
**Authority:** Subordinate to `docs/PLAY_MARKETPLACE_MASTER_CONTRACT.md`; complements `docs/contracts/GLOBE_PLAY_STAFF_REVIEW_RBAC_CONTRACT.md`, `docs/PLAY_PROJECTION_PIPELINE_CONTRACT.md` and the existing user-interaction implementation.  
**Change boundary:** Defines the missing moderation and rating-projection contract. It does not authorize shared-database migration, staff-role provisioning, Staging/Production deployment or production operation.

## 1. Purpose and scope

Define the trusted lifecycle for Globe Play first-party experience reports (reviews), rating revisions, moderation, publisher responses, abuse reports and public rating projections.

This contract applies to the existing `reviews`, `review_revisions`, `review_votes`, `moderation_cases` and `app_rating_aggregates` model and the already merged authenticated review submission/edit/vote APIs.

It does not authorize:
- external Google Play / Apple App Store review import or reward incentives;
- public comments or arbitrary threaded discussion before a separate comment policy is approved;
- monetary, BD/BG or positive-sentiment incentives;
- a second staff identity, RBAC, audit or moderation system;
- exposing pending revisions, moderation evidence, reporter identity or internal notes;
- shared Neon migration, role provisioning or deployment.

## 2. Current implementation baseline and identified contract gap

The current source baseline provides:
- user-owned review submission, editing and helpfulness voting;
- immutable review revision rows and a published-revision pointer;
- moderation case creation with target type `review`;
- publisher-affiliation disclosure on the review;
- app rating aggregate storage;
- transactional outbox, projection receipts and aggregate watermarks;
- existing Staff Review Worker, Better Auth staff identity, permission middleware, TOTP step-up and audit foundations.

The existing Staff Review RBAC catalog has listing, appeal, report, copyright, evidence, takedown and release permissions, but no dedicated first-party review moderation permissions. The generic `moderation_cases.assigned_to_canonical_user_id` is not a substitute for a Staff Principal assignment. `review_revisions.reviewed_by_canonical_user_id` is a user-domain identity field and must not be populated with a staff principal.

The Round 7 Staff Review Workflow Contract explicitly excludes Round 8 user-review moderation. Therefore no review decision route may be implemented by borrowing `globe.play.listing.review` or `globe.play.report.review`.

## 3. Identity, authorization and separation of duties

### 3.1 Identity source

- Reuse the existing BrightGlobe Staff Principal, active staff membership, server-side RBAC, Better Auth session and access-governance system.
- Resolve the staff principal from the authenticated server-side session and current grants. Never trust a staff ID, role or permission from request body, headers or query parameters.
- Keep user canonical identity and Staff Principal identity separate in schema, API, audit and UI.
- Keep staff moderation routes in the dedicated Staff Review Worker; never mount them in the developer/private user Worker.
- Fail closed if session, grant, assignment, audit persistence or required step-up cannot be verified.

### 3.2 Proposed permission additions — approval required

The following are proposed additive permission names, not currently granted capabilities:

| Permission | Scope | Step-up |
|---|---|---|
| `globe.play.review.read` | Read first-party review moderation queue and permitted review metadata | No |
| `globe.play.review.moderate` | Claim assigned review work, append findings, approve/reject a pending revision | No |
| `globe.play.review.enforce` | Hide/remove/restore an already published review after a report or policy finding | Yes; action-bound |

Proposed role definitions:
- `globe_play_review_moderator`: review.read + review.moderate.
- `globe_play_review_enforcement_approver`: review.read + review.enforce.

Role definitions do not provision real staff principals. Existing dual-control access governance remains the only grant/revocation path. No role is automatically inherited from listing, report, release, developer-support or Payload permissions.

**Required approval:** Product and Security must confirm whether publishing a new review revision can be decided by one assigned moderator, whether enforcement against already-published reviews requires a distinct second approver, and whether any high-risk review class requires TOTP. Until confirmed, do not create role grants or enable enforcement actions.

### 3.3 Conflict-of-interest rules

- A review author cannot moderate, approve, reject, hide, remove or restore their own review.
- An active developer member of the app's publisher organization cannot moderate reviews for that app.
- A moderator cannot approve a revision they authored or a finding they recorded.
- For any action requiring four-eyes approval, the preparer/reviewer and final approver must be distinct Staff Principals; enforce inside the database transaction.
- Publisher response permission is derived from an active developer membership with an approved response-capable role, scoped to the review's app/developer. The review author and publisher response must remain visibly distinct.
- UI visibility is not authorization; every service mutation rechecks the relevant identity and relationship.

## 4. Review revision state machine

The immutable revision is the content unit under moderation. The review row is the stable user/app relationship and publication pointer.

### 4.1 Submission and editing

- A newly submitted review starts with `status=pending`, `pending_revision_id` pointing to its immutable revision and revision moderation status `pending`.
- Editing creates a new immutable revision; it never overwrites the prior revision.
- If a previously published review is edited, the existing `published_revision_id` remains the public version until the new revision is approved.
- Public APIs and projections must resolve content only through the current `published_revision_id`, never through the newest revision or `pending_revision_id`.
- A rejected edit must not erase a prior approved published revision.
- One active review per canonical user/app remains the baseline unless Product approves a version-specific policy change. Repost/review replacement rules must be explicit and abuse-tested.

### 4.2 Proposed revision decisions

| Decision | Required effect |
|---|---|
| Approve pending first revision | Set revision moderation status approved; set published pointer; set review status published; clear pending pointer |
| Approve pending edit | Switch published pointer to the approved revision; clear pending pointer; keep prior revision immutable |
| Reject pending first revision | Mark revision rejected; review status rejected; clear pending pointer |
| Reject pending edit | Mark only the pending revision rejected; preserve prior published pointer and published review status |
| Hide/remove published review | Change public eligibility and emit projection deletion; preserve revision and audit history |
| Restore published review | Require approved restoration policy and audit; re-evaluate eligibility and emit a versioned projection upsert |

These are proposed state transitions. Product, Trust & Safety and Security must approve exact status names, reason-code taxonomy, appeal rights, and whether hide/remove/restore are distinct actions before implementation.

### 4.3 Transactional invariants

Every decision must atomically:
1. lock the review and target revision;
2. verify the expected review aggregate version and that the revision is the current pending revision;
3. verify staff identity, permission, active assignment and conflict-of-interest rules;
4. update revision moderation fields and review pointers/status;
5. append an immutable Staff Principal moderation event and staff audit event;
6. update rating aggregate state if and only if the public eligible rating changed;
7. write the sanitized public projection outbox event (upsert or delete) with the new monotonic aggregate version;
8. commit all changes together.

Idempotency keys must replay the same result and reject a conflicting payload. Concurrent or stale decisions must fail with a stable conflict response. A failed audit or outbox write must roll back the business decision.

## 5. Staff queue, assignment and audit

- Review moderation uses a dedicated queue in the existing Staff Review Console and the existing Staff Review Worker/RBAC foundation.
- Queue filters: pending age, app, publisher, locale, rating presence, publisher-affiliation disclosure, assigned/unassigned and reason category. Priority/SLA filters remain unavailable until separately approved and configured.
- Assignment and reassignment must use Staff Principal IDs, atomic ownership, append-only history and a reason. Do not repurpose the generic canonical-user assignee field.
- Detail views show the published revision and pending revision separately, with explicit labels. Never reveal another user's private data or internal evidence beyond the assigned case's authorized scope.
- Staff events record action, Staff Principal, target review/revision, reason code, expected/new aggregate version, timestamp, correlation ID and idempotency identity. Never log raw private content, credentials or TOTP tokens.
- Review moderation history is append-only. Corrections are new events; no destructive update/delete of audit evidence.
- All queue/detail/decision routes are private, no-store, origin protected, rate limited, bounded and registered in OpenAPI and `docs/PLAY_ROUTE_POLICY_MANIFEST.json`.

The exact assignment lease model, queue priority and SLA targets are policy decisions. Do not invent numeric service promises.

## 6. Publisher response

The Master Contract requires developer responses. Implement only after Product confirms response scope and policy.

Proposed baseline:
- one publisher response per published review, with edit history;
- active app-scoped developer membership required;
- response is separately moderated or checked under an explicitly approved policy;
- clearly label it as a publisher response, not a user review;
- response cannot change review rating, helpfulness vote or review publication state;
- public response content is projected only after approval;
- publisher response routes and data are isolated from user review ownership and staff decision fields.

V1 Product/Trust & Safety decision: publisher responses are editable by active `owner`, `admin`, and `release_manager` members only; `analyst` and `support_readonly` cannot create or edit them. Each edit creates an immutable pending revision in the existing staff moderation queue. The prior approved response remains public until the edit is approved; rejecting an edit preserves the prior public revision. Publisher-response translation and user reporting are deferred from V1.

## 7. Rating aggregate and public projection

### 7.1 Eligibility policy

Proposed safe invariant:
- only a review with `reviews.status='published'` and a valid `published_revision_id` contributes;
- rating is read from the exact published revision pointer;
- pending edits never affect the visible rating or aggregate;
- rejected pending revisions never affect the aggregate;
- hidden/removed reviews do not contribute while hidden/removed;
- publisher affiliation is disclosed in public review presentation.

**Required Product decision:** whether disclosed employee/contractor/other publisher-affiliated reviews count in the numeric aggregate. The current schema stores affiliation but does not encode the approved aggregation policy. Do not silently exclude or include a class of review without approval.

The rating summary must be mathematically consistent with visible eligible reviews: `rating_count`, `rating_sum`, and a derived average; no fabricated values or third-party store ratings. Structured data is omitted when eligibility/visibility thresholds or policy do not permit it.

### 7.2 Write and projection path

- Maintain `app_rating_aggregates` transactionally with the review publication/visibility decision; do not run COUNT/AVG over the reviews table on public page requests.
- A review mutation updates only the affected app aggregate and emits the existing supported `review.projection.upsert.v1` or `review.projection.delete.v1` outbox event in the same transaction.
- Use the existing `domain_outbox`, `projection_event_receipts` and `projection_aggregate_watermarks` pipeline. Do not add a second queue, relay, receipt table or cache subsystem.
- Projection payloads are strict allowlists: public review ID, app ID/slug as required by the public read contract, approved published content, rating, disclosed affiliation label, publisher response if approved, aggregate count/sum/average, locale and public timestamps. Exclude canonical user IDs, emails, private experience context, pending revisions, internal notes, report data, staff identities and evidence.
- Apply aggregate-version checks and tombstones so stale events cannot resurrect removed reviews or overwrite newer rating summaries.
- Invalidate only affected app detail, review list, rating, locale and any approved structured-data tags. Coalesce tag purges using the existing projection contract; never purge the entire zone.
- Public reads are served from the projection/cache. Neon is not queried per visitor for review list or rating aggregate.
- Authenticated user-specific vote state is private and must not be included in a shared public review projection.

### 7.3 Vote counts

Helpfulness voting remains a separate interaction signal. The public review projection may show helpfulness totals only if a bounded, privacy-safe aggregate update path is defined. Never expose individual voter identities or query the entire vote table per public page view. Until that event/aggregate path is approved and implemented, omit public helpful/not-helpful counts rather than calculate them on demand.

## 8. Abuse prevention and user reports

- Reuse the existing first-party report intake and Round 7 moderation case system; do not create a parallel report inbox.
- Review reports reference a review/revision and approved reason taxonomy. Intake does not automatically hide or remove content.
- Apply authenticated identity, rate limits, idempotency, duplicate-report controls and abuse signals.
- Prevent duplicate reviews through the existing unique user/app policy; enforce self-vote denial and one vote per user/review.
- Add tests for vote toggling, duplicate submissions, concurrent writes, publisher-member conflicts, coordinated abuse signals and review report privacy.
- Do not introduce shadow bans, device fingerprinting, automatic rating suppression or opaque ranking penalties without a separate approved policy and privacy review.
- No review incentives tied to positive sentiment, five-star ratings, helpful votes, clicks, downloads or installs.

## 9. API, privacy, SEO and localization

- User write APIs continue to resolve canonical identity server-side and return private no-store responses.
- Staff APIs use the separate Staff Review Worker and Staff Principal auth context.
- Public review APIs return only approved published projections with deterministic bounded cursor pagination.
- Review and publisher response text is untrusted UGC: sanitize/render safely and test XSS, HTML injection, Unicode edge cases and abusive payload sizes.
- Public review pages must match visible text and rating aggregates; no pending/unapproved content in HTML, JSON-LD, sitemap, cache or search index.
- Localized UI copy uses the approved locale catalogs; user-generated text is not machine-translated or rewritten without explicit user action.
- Public review routes follow the Master Contract's SEO/indexing and cache policy; thin, low-quality or insufficient-content pages may be noindex according to an approved quality policy.
- Data export/deletion, pseudonymization and retention behavior must preserve legal/audit requirements and be defined by the privacy contract before launch.

## 10. Database and migration design boundary

Likely additive model changes, subject to Data Architecture and Security review:
- staff-principal review assignments and append-only moderation events, or an explicitly reviewed adaptation of existing staff case assignment/event structures;
- staff reviewer/decision identity columns on review revision moderation records, separate from canonical user identity;
- explicit review aggregate policy/version tracking if the current aggregate version is insufficient;
- publisher response records and revision history only after Product approves response scope.

Do not implement these as ad hoc schema changes. Before migration:
1. reconcile all foreign keys against the actual canonical Staff Principal schema;
2. verify the dedicated Staff Review Worker DB role can access only required rows/columns;
3. prove append-only events and no staff identity leakage;
4. rehearse migration and rollback on isolated PostgreSQL;
5. update Drizzle schema, draft SQL migration, OpenAPI, route manifest and tests in the same PR;
6. do not apply to shared Neon or Staging without separate approval.

## 11. Required verification

Automated acceptance:
- strict TypeScript, formatting/lint, unit and PostgreSQL integration tests;
- all state transitions, transaction rollback, expected-version conflict and idempotent replay;
- first publication, approved edit, rejected edit preserving prior published revision, hide/remove/restore;
- author self-moderation denial and publisher-member conflict denial;
- Staff Principal authorization, role separation, assignment scope and revoked-grant denial;
- four-eyes/step-up tests for any approved high-risk enforcement path;
- report-to-review linkage and reporter privacy negative assertions;
- aggregate correctness for first publication, edit, rejection, hide/remove and restoration;
- outbox atomicity, sanitized payload, duplicate delivery, stale event, tombstone and cache invalidation retry;
- public projection/cache isolation and proof that public reads do not aggregate transactional Neon tables;
- XSS, rate-limit, cursor pagination, localization and SEO structured-data parity;
- OpenAPI, route manifest and Contract Guard.

Staging verification requires separate approval and must include actual staff permission grants, least-privilege DB access, Queue relay, cache tags/purge, cold/warm cache and Neon query-count evidence. CI success does not prove runtime projection or CDN behavior.

## 12. Decisions required before implementation

The following are explicit blockers, not developer defaults:

| Decision owner | Decision |
|---|---|
| Product | Final review states, one-active-review policy scope (app vs app/version), appeal rights and whether publisher responses are V1 |
| Product + Trust & Safety | Approved reason-code taxonomy; whether comments/threaded replies are included or deferred |
| Security | Permission names/role matrix, reviewer assignment model, enforcement four-eyes and TOTP requirements |
| Data Architecture | Staff Principal FK strategy, assignment/event storage, aggregate version semantics and migration ownership |
| Product + Trust & Safety | Whether publisher-affiliated reviews count toward the public rating aggregate |
| Privacy + Legal | Retention, deletion/export, legal hold and jurisdiction-specific handling |
| Platform/Operations | Projection relay deployment, cache purge credentials, retry/DLQ alerting and Staging acceptance |

### Round 8 Product decision amendment — 2026-12-10

The Product decisions delegated by the user for Round 8 are recorded as follows:
- V1 review states, one active review per canonical user/app, immutable revisions, 30-day appeal window, one appeal per decision, and 30-day replacement cooldown after a rejected first submission or author withdrawal are approved.
- Publisher responses are V1, one per published review, editable by active `owner`, `admin`, and `release_manager` members only; `analyst` and `support_readonly` are denied. Every edit is immutable and moderated; a rejected edit preserves the prior approved public response. Translation and user reporting of publisher responses are deferred.
- The approved moderation reason taxonomy and public rating eligibility rule are recorded in the Round 8 decision contract; only non-affiliated published reviews contribute to the aggregate.
- Arbitrary public comments and threaded discussion remain deferred from V1.

These Product decisions authorize implementation and automated testing of the corresponding private APIs, moderation paths and public projection. They do not approve actual staff grant provisioning, draft migration application, projection relay/cache purge activation, Staging acceptance, Production deployment, legal retention schedules or launch. Security, Privacy/Legal and Platform/Operations gates remain independent.


## 13. Exit criteria

Round 8 may be marked **CLOSED** only when:
1. this contract and its decision table are approved by the named owners;
2. all approved moderation, review response, aggregate and abuse flows are implemented;
3. public projection and cache invalidation are verified against the existing pipeline;
4. private user/staff identity and evidence boundaries pass negative tests;
5. automated checks pass on the exact merge commit;
6. Staging end-to-end, cache and Neon cost evidence are accepted under separate approval;
7. comments and download history/update subscriptions are either implemented under approved contracts or explicitly deferred from V1 by Product.

Until then, Round 8 remains **IN_PROGRESS** or **BLOCKED**, not complete based on a green CI subset or the presence of write APIs.


## 14. Delegated Product & Governance Decision Record — Round 8

**Decision status:** Decided by the project owner through explicit delegation to the product/technical decision agent on 2026-12-10. This section resolves the product and implementation-policy questions in §12 for Round 8. It does not authorize shared Neon/ Staging migrations, staff account grants, Worker deployment, Production operations or legal-policy exceptions.

### 14.1 V1 product scope

1. V1 includes first-party app reviews with a required 1–5 integer rating and required plain-text body (1–5,000 characters); title is optional (maximum 160 characters).
2. One canonical user may have one active review per app, not per app version. A review describes the user's overall app experience; the user may edit it to reflect a new version or experience. Edits create immutable revisions.
3. A pending first submission is not public. For an already published review, the last approved revision remains public while a new revision is pending.
4. V1 includes helpful/not-helpful voting, one mutable vote per canonical user/review. Authors cannot vote on their own review. Public helpfulness totals remain omitted until a separately bounded aggregate/projection path is implemented.
5. V1 includes review reporting, private user review history and a single publisher response per published review.
6. Arbitrary user-to-user comments, threaded discussions and public comment feeds are explicitly deferred from V1. They are not a Round 8 blocker.
7. Publisher response is V1: one response per published review, authored only by an active member of that app's developer organization with an approved response-capable role. The approved V1 roles are `owner`, `admin`, and `release_manager`; `analyst` and `support_readonly` are read-only for this capability. It is separately labeled, cannot change the review/rating/votes, is versioned on edit, and is public only after staff moderation approval. A new response or edit creates an immutable pending revision; an edit under moderation leaves the prior approved response public, and a rejected edit preserves that prior public revision. No response is allowed on pending, hidden or removed reviews.

### 14.2 Review states, editing, withdrawal and appeals

The review aggregate uses six explicit states: `pending`, `published`, `rejected`, `hidden`, `removed`, and `withdrawn`. `withdrawn` is a distinct author-initiated terminal state, not a staff enforcement outcome. Revision moderation uses `pending`, `approved`, and `rejected`.

- First submission: `pending` review + `pending` immutable revision.
- First approval: publish the approved revision and set the review to `published`.
- First rejection: set the revision and review to `rejected`; do not expose its content.
- Published edit: keep the old published pointer while the new revision is pending. Approve switches the pointer; reject only rejects the pending revision and preserves the old public revision.
- Hide: temporary removal from public surfaces while a report/policy case is investigated. Hidden reviews do not contribute to ratings.
- Remove: final policy removal after review/enforcement decision; preserve private audit/history, do not expose the content publicly, and exclude it from ratings.
- Restore: only through the enforcement workflow after a reasoned decision; restore the last approved revision, never a pending/rejected revision.
- Author withdrawal: the author may withdraw their own review; atomically set the review state to `withdrawn`, clear its public projection eligibility, and subtract its currently eligible aggregate contribution exactly once. Withdrawal is not a staff moderation finding. A withdrawn review cannot be restored by staff; the author may submit a replacement only after the 30-day cooldown.
- Reposting: one review per user/app remains enforced. After a final rejected first submission or voluntary withdrawal, a replacement may be submitted after a 30-day cooldown using the existing repost eligibility mechanism. A hidden/removed review cannot be bypassed by creating another review during investigation or appeal.

A user may appeal a rejection, hide or removal once, within 30 calendar days of the decision notice. An appeal must be reviewed by a different Staff Principal from the original decision-maker. The appeal decision is final for that revision/case; materially new evidence may be submitted as a new report, not as an unlimited appeal loop. The appeal does not automatically republish content.

### 14.3 Reason-code taxonomy

Use a stable internal reason-code allowlist; never accept arbitrary staff-provided strings as the canonical decision code:

- `spam_or_advertising`
- `off_topic_or_not_firsthand`
- `abusive_or_hateful`
- `threat_or_violence`
- `personal_or_sensitive_data`
- `impersonation_or_fraud`
- `illegal_or_dangerous_content`
- `sexual_or_exploitative_content`
- `copyright_or_ip`
- `undisclosed_publisher_affiliation`
- `coordinated_rating_manipulation`
- `other_policy_violation`

Decision outcomes are `approve`, `reject`, `hide`, `remove`, `restore`, `dismiss_report`, and `uphold_appeal` / `grant_appeal` as appropriate to the state machine. Every reject/hide/remove decision requires a reason code and a user-safe explanation. Internal notes and evidence are never returned to the author or publisher. A low star rating, criticism, negative sentiment, grammar, or disagreement with the publisher is not by itself a valid reason to reject or suppress a review.

### 14.4 Staff authorization and separation of duties

Reuse the existing Staff Principal, Better Auth staff session, RBAC, assignment, audit and action-bound TOTP foundation. Do not create a second staff identity or use `review_revisions.reviewed_by_canonical_user_id` for a Staff Principal.

Add the following permission definitions as additive catalog entries; grants remain definition-only until the existing dual-control access-governance process provisions real staff:

| Permission | Purpose | Step-up |
|---|---|---|
| `globe.play.review.read` | Read assigned review queue/detail and permitted metadata | No |
| `globe.play.review.moderate` | Claim assigned work; approve/reject a pending revision; moderate a publisher response | No |
| `globe.play.review.enforce` | Hide/remove/restore an already published review | Action-bound TOTP; two distinct Staff Principals |
| `globe.play.review.appeal.read` | Read an assigned review appeal | No |
| `globe.play.review.appeal.decide` | Decide an appeal independently of the original decision-maker | Action-bound TOTP |

Role definitions:
- `globe_play_review_moderator`: review.read + review.moderate.
- `globe_play_review_enforcement_approver`: review.read + review.enforce.
- `globe_play_review_appeal_approver`: review.read + review.appeal.read + review.appeal.decide.

A normal first-submission/edit decision requires one assigned, conflict-free moderator. Hide/remove/restore of already-published content requires a distinct preparer and final approver, with action-bound TOTP on the final action. An appeal decision requires a different Staff Principal from the original decision-maker. A publisher-affiliated Staff Principal is ineligible for the affected app's review cases. The author, active app publisher members, original reporter where conflict exists, and any principal with a material conflict are excluded from assignment/decision. Every read of restricted evidence is audited. No real staff grants are made by this contract.

### 14.5 Publisher affiliation and rating aggregation

- `publisher_affiliation='none'` is eligible for the numeric rating aggregate when the review is published and has a valid published revision.
- `employee`, `contractor`, and `other` affiliated reviews may be shown only with a clear publisher-affiliated disclosure and are excluded from the numeric aggregate and rating distribution.
- Pending, rejected, hidden, removed, withdrawn, or otherwise non-public reviews never contribute.
- An edit changes the aggregate from the prior published revision to the newly approved revision exactly once. Rejection of an edit leaves the prior contribution unchanged. Hide/remove subtracts the currently eligible contribution; restore adds it once.
- Aggregate scope is global per app across locales and app versions. Review text remains in its authored language unless the author explicitly supplies a translation; do not silently machine-translate UGC.
- Maintain `rating_count`, `rating_sum`, and five integer distribution buckets (`rating_1_count` through `rating_5_count`) transactionally; enforce non-negative buckets and `rating_count = rating_1_count + ... + rating_5_count`, with `rating_sum` constrained to the corresponding 1–5 weighted range. Derive average as `rating_sum / rating_count`; never scan review rows on public page requests to calculate aggregates. Display one decimal place. Display average, count and 1–5 star distribution only when at least five eligible reviews exist; below that threshold show “Not enough ratings” and do not emit rating structured data.
- Public helpfulness totals remain omitted until their own bounded, privacy-safe projection update path exists. Never aggregate votes on public page requests.

The aggregate count/sum/bucket mutation, review state/pointer mutation and sanitized versioned outbox event are one transaction. Approval of an edit must atomically subtract the previous eligible rating bucket and add the new approved rating bucket; hide/remove/withdraw subtract once; restore adds once. Use an idempotent event/aggregate-version guard so retries cannot double-apply a bucket change. Use the existing `domain_outbox`, `projection_event_receipts`, `projection_aggregate_watermarks` and review projection events. No new queue, relay or cache subsystem is authorized.

### 14.6 Privacy, retention and operational boundaries

- Public projections may include only approved review/response text, rating, public review ID, app reference, disclosed affiliation label, aggregate summary and public timestamps. Never include canonical user IDs, email, private experience context, reporter identity, staff identity, internal notes, pending revisions or evidence.
- User review history, vote state, reports, appeals and staff queue/detail are private/no-store.
- Follow the existing Globe privacy, export, deletion and legal-hold contracts. This decision does not invent a new retention period or waive a legal hold. If the existing privacy contract does not cover review/appeal evidence, that narrow retention schedule must be resolved before production activation.
- Projection relay, purge credentials, retry/DLQ alerts and Staging acceptance use the existing projection/platform contracts. CI does not prove runtime cache invalidation or Neon cost.
- No new database migration is applied to shared Neon or Staging, no staff grants are provisioned, and no Worker is deployed by this decision record.

### 14.7 Implementation sequence and closure

Implement in this order: (1) permission catalog and review-specific staff assignment/event model reusing the Round 7 Staff Principal foundations; (2) staff moderation queue and transactional review state transitions; (3) appeal and two-person enforcement; (4) publisher response and moderation; (5) transactional aggregate maintenance and sanitized projection/outbox; (6) public review projection and cache invalidation; (7) abuse, privacy, SEO, localization and E2E verification.

This decision resolves the product-policy blockers in §12 for the choices above. Remaining operational/legal gates (actual staff provisioning, retention schedule where absent, relay credentials, Staging evidence and Production authorization) remain separate and cannot be marked complete by a contract decision or green CI alone. Round 8 remains IN_PROGRESS until its implementation and acceptance evidence pass.
