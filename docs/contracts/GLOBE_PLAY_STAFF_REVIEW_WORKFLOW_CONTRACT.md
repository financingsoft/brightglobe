# Globe Play V1 — Staff Review Workflow Contract

**Stage:** Round 7 — Staff listing review lifecycle  
**Status:** Implementation contract / draft pending code and CI verification  
**Depends on:** PR #84 immutable developer submission workflow; Staff RBAC foundation in PR #83  
**Scope:** Listing review only. Artifact security scanning, release approval, distribution and appeals remain separate capabilities unless explicitly added by the primary plan.

## 1. Objective

Deliver an operational, auditable staff review lifecycle for immutable listing submissions. Developer and staff review execution must remain isolated by Worker, database credential and database privilege. The Developer Worker must never receive staff decision privileges.

## 2. Actors and permission gates

| Operation | Permission | Step-up |
|---|---|---|
| Read review queue and submission snapshot | `globe.play.listing.read` | No |
| Claim/release assigned review | `globe.play.listing.review` | No |
| Add finding/evidence | `globe.play.listing.review` | No |
| Request changes | `globe.play.listing.review` | No |
| Approve listing | `globe.play.listing.approve` | TOTP-backed, action-bound, single-use |
| Reject listing | `globe.play.listing.approve` | TOTP-backed, action-bound, single-use |

Permission checks are server-side on every request. A staff principal must be active and the role assignment valid at request time. No default staff role assignment is permitted.

## 3. State machine

```text
submitted -> in_review -> changes_requested
                       -> approved
                       -> rejected
submitted ------------> withdrawn (developer withdrawal policy only)
changes_requested -> new draft revision -> new immutable submission
```

A submission is immutable in identity, submitter, snapshot, checksum and revision membership. Only its lifecycle projection may advance through an explicitly authorized transition. A review decision and the corresponding submission/revision transition, audit record and outbox event must commit in one PostgreSQL transaction.

## 4. Review assignment and separation of duties

- A submission may have at most one active assignment.
- Claim is atomic; concurrent claims cannot both succeed.
- Only the assigned reviewer may add findings or make a decision.
- A submitter cannot review their own submission, including through another organization membership.
- Reviewer identity must resolve from the canonical staff principal, not request body fields.
- Approval/rejection requires a current session-bound, action-bound, single-use TOTP step-up grant.
- A grant for listing approval cannot be reused for release approval or any other action.
- Assignment and decision actions are audited with request ID and stable reason code.

## 5. Findings and evidence

Findings are append-only records with stable policy code, severity, optional locale and field path, human-readable message and structured evidence reference. Evidence must not embed secrets, credentials or unbounded binary payloads. Approval is blocked while any blocking finding remains unresolved. A finding is not deleted to make an approval pass; remediation is represented by a new submission/review history.

## 6. Database boundary

- `brightglobe_play_developer_app`: draft and submission writes only; no staff decision writes.
- `brightglobe_play_staff_review`: isolated NOLOGIN group role; a separately provisioned login credential may be granted membership only after security review.
- Staff Review Worker must use its own secret binding and Worker configuration. It must not receive the Developer Worker database URL.
- The staff review role receives no draft mutation, organization mutation, artifact upload, release approval or distribution privileges.
- Migrations are draft-only until disposable PostgreSQL tests pass and Staging approval is explicit.

## 7. API contract

Private staff endpoints (exact prefix is configured by deployment contract):
- `GET /api/v1/staff/play/reviews?status=submitted|in_review&cursor=...`
- `GET /api/v1/staff/play/reviews/{submissionId}`
- `POST /api/v1/staff/play/reviews/{submissionId}/claim`
- `POST /api/v1/staff/play/reviews/{submissionId}/release`
- `POST /api/v1/staff/play/reviews/{submissionId}/findings`
- `POST /api/v1/staff/play/reviews/{submissionId}/decisions`

All mutations require JSON, origin/CSRF protection, request ID, rate limiting, private no-store caching and idempotency where a retry can duplicate a side effect. Actor IDs are never accepted from client input.

## 8. Acceptance criteria

1. Unauthenticated, non-staff, inactive staff and missing-permission requests fail closed.
2. Developer Worker DB role cannot read or mutate review records or update review lifecycle fields.
3. Staff review DB role cannot mutate drafts or organization membership.
4. Queue pagination is stable and does not leak cross-tenant private data.
5. Assignment claim is concurrency-safe.
6. A reviewer cannot review their own submission.
7. Unassigned reviewers cannot decide; another reviewer cannot decide an active claim.
8. Findings and decisions cannot be updated/deleted.
9. Blocking findings prevent approval.
10. Approval/rejection cannot proceed without a matching unexpired step-up grant.
11. Step-up grants cannot be replayed or reused across operations/sessions.
12. Decision, submission/revision transition, audit and outbox writes are atomic.
13. Changes requested preserves the submitted snapshot; developer remediation creates a new revision/submission.
14. Tests cover allowed and denied transitions, concurrency, replay, separation of duties and least privilege.

## 9. Explicit exclusions

No artifact quarantine/scanner, release orchestration, payout/rewards, unrestricted on-chain transfer, production migration, Neon credential provisioning, Worker deployment, DNS, secrets or production operation is authorized by this contract.
