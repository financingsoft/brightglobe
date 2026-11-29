# Globe Play V1 — Staff Review RBAC Contract

- Status: permission catalog and initial role seeds merged in PR #83; reviewer routes and workflow are not yet implemented. Role mapping is provisional pending the listing-approval/release-approval separation correction.
- Scope: reuse the existing BrightGlobe staff principal, RBAC, access-governance and TOTP step-up foundation.
- Authority: `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` and the Globe Play V1 contracts.
- Non-goals: creating a second staff identity system, changing Payload or Better Auth core, applying migrations to any shared database, or granting roles to real staff accounts.

## Permission catalog

| Permission | Purpose | High-risk step-up |
|---|---|---|
| `globe.play.listing.read` | Read submitted immutable listing snapshots and evidence | No |
| `globe.play.listing.review` | Record findings and request changes | No |
| `globe.play.listing.approve` | Approve listing publication | Yes |
| `globe.play.artifact.review` | Inspect quarantined artifacts and record security findings | No |
| `globe.play.release.approve` | Approve a release after all gates pass | Yes |
| `globe.play.distribution.revoke` | Revoke distribution authorization immediately | Yes |

## Seeded role matrix

| Role | Granted permissions |
|---|---|
| `globe_play_listing_reviewer` | listing.read, listing.review, artifact.review |
| `globe_play_security_reviewer` | listing.read, artifact.review |
| `globe_play_release_approver` | listing.read, listing.approve, release.approve, distribution.revoke |

Role grants are seeded as role definitions only. No staff principal receives any of these roles automatically. Provisioning and assignment continue through the existing dual-control staff access governance workflow.

## Mandatory authorization rules for subsequent route implementation

1. Resolve staff identity from the authenticated Better Auth session and active server-side grants only. Never accept a role, permission, principal ID or reviewer identity from request body or headers.
2. Every reviewer operation must scope the target app, revision, artifact or release to the exact submitted aggregate and immutable snapshot.
3. Listing reviewer and release approver must be distinct principals for the same listing/revision. Artifact security finding author and release approver must also be distinct for high-risk releases.
4. A reviewer cannot approve their own submission or a revision they authored; enforce this in the domain service transaction, not only in UI.
5. Listing approval, release approval and distribution revocation must use the existing session-bound, action-bound, single-use TOTP step-up grant.
6. Record append-only staff audit evidence for assignment, review finding, decision, release approval and emergency revocation. Never log secrets, raw step-up tokens or private artifact contents.
7. Fail closed when staff authorization, step-up, audit persistence or required evidence is unavailable.
8. Keep listing revision, app version, artifact scan, release and distribution-source states separate. A listing approval does not imply artifact approval or release approval.
9. Emergency distribution revocation must not depend on public projection/cache refresh. The authoritative download authorization layer must reject revoked grants synchronously.

## Developer submission integration

The developer publishing stage now submits the current localized draft revisions as an immutable `app_listing_submissions` envelope. The developer Worker can create and read the envelope, but cannot mutate reviewer fields or submission membership. The reviewer decision path must remain in a separately authorized staff surface/Worker with a dedicated least-privilege database role; do not mount reviewer endpoints on the developer Worker or reuse its DB grants.

## Current implementation boundary

This change adds the permission key union, high-risk step-up operation keys, deterministic role/permission seed migration and migration journal entry, plus a test for release-approval action binding. It does **not** add reviewer queues, review/decision services, route mounts, staff assignment UI, R2/Queue bindings, artifact scanner integration or download revocation. Those remain open P0 work.

Migration `0033_globe_play_staff_review_rbac.sql` is a draft in source control only. It has not been applied to Neon or any other database.


## Contract closeout clarification — listing vs release authority

The current PR #83 seed gives `globe.play.listing.approve` to `globe_play_release_approver`. This is not the final operating model and must not be treated as approval that release approvers may decide listing submissions. Before Round 7 acceptance, seed a dedicated listing-approver role or an explicitly separate listing-approval grant, and add negative tests proving listing approval does not confer release approval and release approval does not confer listing approval. TOTP step-up does not substitute for two-person approval where four-eyes controls apply. Existing BrightGlobe staff identity/RBAC/access governance remains the only staff identity system; do not create a parallel identity store.
