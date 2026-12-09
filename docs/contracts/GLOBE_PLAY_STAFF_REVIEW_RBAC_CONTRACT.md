# Globe Play V1 — Staff Review RBAC Contract

- Status: listing/release authority separation (#122), immutable queue and dedicated Staff Review Worker foundation (#123), listing findings/decisions (#124), and independent listing appeal plus report/takedown backend (#125) are merged. The dedicated Staff Review Console and restricted copyright/evidence access are in active implementation on the Round 7 branch. No Staff Review Worker deployment or real staff-role provisioning.
- Scope: reuse the existing BrightGlobe staff principal, RBAC, access-governance and TOTP step-up foundation.
- Authority: `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` and the Globe Play V1 contracts.
- Non-goals: creating a second staff identity system, changing Payload or Better Auth core, applying migrations to any shared database, or granting roles to real staff accounts.

## Permission catalog

| Permission | Purpose | High-risk step-up |
|---|---|---|
| `globe.play.listing.read` | Read submitted immutable listing snapshots and permitted evidence metadata | No |
| `globe.play.listing.review` | Claim listing work, record findings and request changes | No |
| `globe.play.listing.approve` | Approve or reject listing publication after independent review | Yes |
| `globe.play.appeal.read` | Read private listing appeal metadata and permitted evidence | No |
| `globe.play.appeal.decide` | Decide an appeal independently of the original decision-maker | Yes |
| `globe.play.report.read` | Read scoped user-report metadata | No |
| `globe.play.report.review` | Claim reports, append findings or dismiss non-actionable reports | No |
| `globe.play.copyright.read` | Read restricted copyright claimant fields when assigned to the case | No |
| `globe.play.evidence.read` | Read case-scoped restricted evidence metadata; every read is audited | No |
| `globe.play.listing.takedown` | Execute an independently reviewed listing takedown | Yes |
| `globe.play.release.approve` | Approve a release after all release gates pass | Yes |
| `globe.play.distribution.revoke` | Revoke distribution authorization immediately | Yes |

## Seeded role matrix

| Role | Granted permissions |
|---|---|
| `globe_play_listing_reviewer` | listing.read, listing.review, artifact.review |
| `globe_play_listing_approver` | listing.read, listing.approve |
| `globe_play_security_reviewer` | listing.read, artifact.review |
| `globe_play_release_approver` | listing.read, release.approve, distribution.revoke |
| `globe_play_trust_safety_reviewer` | report.read, report.review, evidence.read |
| `globe_play_takedown_approver` | report.read, listing.takedown, evidence.read |
| `globe_play_appeal_approver` | appeal.read, appeal.decide, evidence.read |
| `globe_play_copyright_reviewer` | report.read, report.review, copyright.read, evidence.read |

Role grants are seeded as role definitions only. No staff principal receives any of these roles automatically. Provisioning and assignment continue through the existing dual-control staff access governance workflow. Restricted copyright fields and evidence metadata are additionally gated by active case assignment; a role grant alone does not authorize cross-case access.

## Mandatory authorization rules for subsequent route implementation

1. Resolve staff identity from the authenticated Better Auth session and active server-side grants only. Never accept a role, permission, principal ID or reviewer identity from request body or headers.
2. Every reviewer operation must scope the target app, revision, artifact or release to the exact submitted aggregate and immutable snapshot.
3. Listing reviewer and listing approver must be distinct principals for the same listing/revision. An appeal reviewer must differ from every original finding author and the original listing decision-maker. Artifact security finding author and release approver must also be distinct for high-risk releases.
4. A reviewer cannot approve their own submission or a revision they authored; enforce this in the domain service transaction, not only in UI.
5. Listing approval, appeal decision, release approval and distribution revocation must use the existing session-bound, action-bound, single-use TOTP step-up grant. Appeal decisions reuse the `globe.play.listing.approve` action binding; no new staff identity or parallel permission system is introduced.
6. Record append-only staff audit evidence for assignment, review finding, decision, release approval and emergency revocation. Never log secrets, raw step-up tokens or private artifact contents.
7. Fail closed when staff authorization, step-up, audit persistence or required evidence is unavailable.
8. Keep listing revision, app version, artifact scan, release and distribution-source states separate. A listing approval does not imply artifact approval or release approval.
9. Emergency distribution revocation must not depend on public projection/cache refresh. The authoritative download authorization layer must reject revoked grants synchronously.

## Developer submission integration

The developer publishing stage submits localized draft revisions as an immutable `app_listing_submissions` envelope. The developer Worker can open and read a tenant-scoped appeal for a rejected submission, but cannot read staff appeal events or update appeal decisions. Appeal decisions remain in the separately authorized Staff Review Worker with a dedicated least-privilege DB role. The developer Worker cannot mutate reviewer fields, submitted snapshots, or submission membership.

## Current implementation boundary

Round 7 merged PRs #122–#125 add listing/release authority separation, immutable review queue/events, dedicated Staff Review Worker, transactional claim, idempotent findings, changes-requested revisions, four-eyes listing decisions, developer appeals, report/copyright intake, report findings and TOTP-gated takedown backend. PR #127 adds the separate Staff Review Console, restricted copyright/evidence role grants, assignment-gated restricted reads and browser E2E. Staff Review Worker deployment, counter-notice/restoration workflow, authoritative download revocation and end-to-end projection/CDN verification remain open.

Draft migrations `0033_marketplace_staff_review_worker_role.sql` and `0034_marketplace_listing_appeals.sql` remain source-control/CI fixtures only. They have not been applied to Neon or any shared database.


## Contract closeout clarification — listing vs release authority

PR #122 corrected the original PR #83 role seed: `globe.play.listing.approve` is now assigned to a dedicated `globe_play_listing_approver` role and removed from `globe_play_release_approver`. The roles remain definition-only; no staff principal is assigned automatically. Keep negative tests proving listing approval does not confer release approval and release approval does not confer listing approval. TOTP step-up does not substitute for two-person approval where four-eyes controls apply. Existing BrightGlobe staff identity/RBAC/access governance remains the only staff identity system; do not create a parallel identity store.
