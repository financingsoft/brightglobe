# Globe Play V1 — Developer Listing Submission Contract

- Status: immutable submission foundation is merged; appeal API and lifecycle are implemented on the current Round 7 branch and await PR review. No Staging or Production deployment.
- Delivery stage: Round 6 developer submission foundation plus Round 7 appeal lifecycle.
- Authority: `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md`, `docs/PLAY_MARKETPLACE_MASTER_CONTRACT.md`, and the Marketplace Data Contract.
- Scope: authenticated developer submission of localized listing revisions as one immutable review envelope, plus one owner/admin appeal of a rejected submission.
- Non-goals: artifact intake/scanning, release creation/approval, distribution, Production migration or deployment.

## API contract

`POST /api/v1/play/developers/{developerId}/apps/{appId}/submissions`

`POST /api/v1/play/developers/{developerId}/apps/{appId}/submissions/{submissionId}/appeal`

`GET /api/v1/play/developers/{developerId}/apps/{appId}/submissions/{submissionId}/appeal`

- Requires a valid BrightGlobe session and active organization membership with owner, admin or release_manager role.
- Requires a 16–128 character `Idempotency-Key` header.
- Requires an empty JSON object. The client cannot supply a snapshot, submitter, reviewer, decision, status or checksum.
- Returns 202 with the immutable submission ID, submission number, state, checksum, revision count and timestamp.
- Repeated calls with the same app and idempotency key return the original submission envelope and do not create a second submission.
- Responses are private and no-store; writes are rate-limited by user, organization and source IP.

## Submission invariants

1. The service locks the developer organization and app row before reading current drafts, serializing submissions for the same app.
2. The app must be an unpublished draft and must not already have a submission in submitted or in_review state.
3. Between one and eight localized draft revisions are submitted together. Each locale must be unique and contain a non-empty name and description.
4. Each revision must have at least one platform target. Categories, platform targets and media object-version references are read from the database, never trusted from the submission request.
5. The server constructs a versioned snapshot containing the app identity and all selected revision content, categories, platform targets and media references. The snapshot is SHA-256 checksummed.
6. The submission envelope, revision membership, revision status transitions, audit event and transactional outbox event are written in one PostgreSQL transaction.
7. The envelope has a per-app monotonic submission number and a unique per-app idempotency key.
8. Submitted revision content and child rows are immutable. The submission snapshot and its revision membership are immutable and cannot be deleted.
9. The developer database role may create/read submission envelopes and append outbox events, but cannot update submission decisions, reviewer fields or submission membership.
10. The developer role may transition only draft revisions to submitted, and the database trigger requires a matching immutable submission envelope and revision membership.

## Snapshot boundary

The snapshot includes:
- app ID, developer ID, slug and app type;
- revision ID, revision number, locale, name, tagline, description, website/privacy/support URLs, content rating, privacy disclosure and existing metadata checksum;
- category IDs;
- platform, architecture, OS compatibility, availability and region allowlist;
- media type, immutable object-version ID, alt text and sort order;
- for every attached media object, the latest current clean scan-evidence ID, scanner principal/version, policy version, detected MIME, exact object SHA-256, evidence SHA-256, scan timestamp and evidence expiry.

At submission time, the service re-reads each attached object and its latest scan receipt in the same transaction. It rejects non-clean object state, missing/stale/expired evidence, digest or MIME mismatch, future scan timestamps, and cross-publisher object references. The immutable submission snapshot includes the validated evidence identity and digests; upload-time evidence alone is not sufficient.

The snapshot records references to media object versions; it does not copy or expose private media bytes. Artifact files and release versions remain separate aggregates.

## State and lifecycle boundaries

- Listing revision status becomes submitted; the app itself remains draft.
- Submission status begins submitted.
- This endpoint does not approve, publish or release an app.
- Listing approval must not imply artifact scan approval, app-version approval, release approval or distribution activation.
- A future changes-requested workflow must create a new draft revision from the prior immutable snapshot. It must never reopen or overwrite the submitted revision.
- Reviewer decisions and their audit evidence belong to the separately authorized staff review service/Worker, not the developer Worker.
- Only an active developer owner/admin may appeal a rejected submission, once. The request is idempotent and the developer Worker cannot read internal staff appeal events.
- An appeal upheld by the independent staff reviewer leaves the rejection in place. An overturned appeal changes the submission to `changes_requested` and creates fresh editable draft revisions; the submitted snapshot and submitted revision rows remain unchanged.

## Database and migration controls

- Draft migrations: `backend/drizzle-drafts/0024_marketplace_listing_submissions.sql` and `backend/drizzle-drafts/0034_marketplace_listing_appeals.sql`.
- Assertions and behavioral checks are adjacent to the draft migration.
- The migration remains outside `backend/drizzle` and is not registered in the production Drizzle journal.
- CI applies it only after the existing Marketplace source-schema and private Worker role drafts on disposable PostgreSQL.
- No Neon branch, shared database, Staging or Production migration is performed by this PR.
- The private developer Worker receives only the column/table grants needed for app drafts and submission. Reviewer decision columns and submission envelope updates remain unavailable.

## Acceptance evidence

- Backend strict TypeScript check.
- Developer route tests for authentication, idempotency header and rejection of client-authored snapshot/reviewer fields.
- PostgreSQL integration test for full localized snapshot, idempotent replay, revision immutability, audit and outbox atomicity.
- Disposable PostgreSQL migration assertions and behavior tests for immutable envelopes, immutable revision membership and valid state transitions.
- Private developer OpenAPI validation.
- Marketplace Worker dry-run.

CI success is not equivalent to Staging runtime verification or launch readiness. The review queue, findings, changes-requested handling, staff decisions and reviewer DB role are implemented in merged Round 7 PRs. Appeal lifecycle implementation is in the current Round 7 branch; Staff Review Worker deployment, UI/E2E and Staging acceptance remain open.
