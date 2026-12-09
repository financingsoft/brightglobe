# Globe Play — Admin, Trust Operations & Support Contract

**Status:** Supporting V1 operations contract · implementation remains a launch blocker

## 1. Purpose

The internal operations console is a first-class product surface, not a CMS screen. It coordinates publisher trust, app review, package security, user reports, appeals, incidents and support.

## 2. Work queues

Separate queues for:
- developer verification;
- app listing review;
- package/security review;
- release review;
- user review/report moderation;
- copyright and legal takedown;
- publisher/user appeals;
- security incidents;
- support requests.

Each queue supports priority, SLA, assignment, escalation, filters, saved views and aging indicators.

## 3. Role separation and four-eyes controls

Editorial staff cannot approve binaries. Scanner service cannot approve releases. Developer cannot review own submission. Security reviewer cannot approve own exception. High-risk exceptions, ownership transfer, emergency restore and sensitive policy changes require a second authorized approver. Break-glass access is time-limited, reason-coded and audited.

## 4. Review case record

Every case stores target, submitter, current state, risk level, evidence references, policy version, assigned reviewer, decision, reason codes, internal notes, external response, timestamps, SLA and appeal relationship. Sensitive evidence uses restricted storage and access logs.

## 5. Enforcement actions

Support warning, request changes, reject, delist, suspend, block download, quarantine artifact, suspend developer, revoke team access, restrict submissions and terminate publisher account. Actions have scope, duration, reason, notification and appeal policy. Emergency actions can be immediate but require retrospective review.

## 6. User support

Support case categories include account access, app listing correction, download issue, safety report, privacy request, copyright complaint and developer dispute. Support agents see only the minimum data required. Account/security changes are routed to authorized workflows.

## 7. Audit and reporting

Immutable append-only audit records for role changes, verification decisions, listing changes, package approval, release promotion, ranking overrides, sponsored placement, takedowns, appeals and reward-related events (future). Audit exports are permissioned and tamper-evident. Never store secrets or full private evidence in generic JSON metadata.

## 8. V1 acceptance criteria

All required queues exist; assignments and SLA aging work; reviewer permissions are isolated; decision reasons and appeals are recorded; emergency download block works; all privileged actions are audited; support access is privacy-limited.


---

## 9. Staff identity and case-record implementation contract — proposed amendment

**Status:** Proposed · Security and Product approval required · V1 launch blocker remains

### 9.1 Canonical staff identity and role mapping — superseding clarification

Staff authority is separate from developer-organization membership and Payload CMS editorial roles, but it must reuse the existing BrightGlobe canonical staff principal, RBAC, access-governance and Better Auth session foundation. Do not create a parallel staff identity or a second authentication system. Better Auth authentication alone does not grant staff authority. Every privileged request resolves the active staff principal and current server-side capability grants; no client-supplied role, permission, principal ID or reviewer claim is authoritative.

The merged Globe Play RBAC foundation (PR #83) currently defines these permission keys and role seeds:
- `globe_play_listing_reviewer`: `globe.play.listing.read`, `globe.play.listing.review`, `globe.play.artifact.review`.
- `globe_play_security_reviewer`: `globe.play.listing.read`, `globe.play.artifact.review`.
- `globe_play_release_approver`: `globe.play.listing.read`, `globe.play.listing.approve`, `globe.play.release.approve`, `globe.play.distribution.revoke`.

This seed matrix is a foundation, not a complete approved operating role matrix. In particular, listing approval must not be implicitly coupled to release approval. Before Staff Review workflow acceptance, define and seed a dedicated listing-approver role (or an equally explicit separate grant) and test that listing approval does not confer release approval and vice versa. Support, editorial, policy, security, system administration and break-glass capabilities remain separately governed. Provisioning and assignment use the existing dual-control staff access governance workflow.

### 9.2 Case data must support the required operating model

The existing proposed `moderation_cases` anchor is not, by itself, the complete case-management model. The approved schema must provide:
- case type/target, submitter, state, priority, risk and policy version;
- current assignee plus append-only assignment/reassignment history;
- SLA due time, aging and escalation history;
- restricted evidence references and separate evidence-access audit;
- decision history with actor, action, reason code, expected version and timestamps;
- internal notes separated from publisher-visible response;
- parent/child appeal linkage;
- second-approver identity and decision for four-eyes actions.

The case record is operational workflow. It references immutable listing revisions, artifacts, releases or reports and never edits their content or independently grants publication/download authority.

### 9.3 Enforcement and authorization invariants

- Queue reads and evidence access are audited according to sensitivity.
- Assignment is not equivalent to approval capability.
- A publisher member cannot review their own publisher's app.
- A scanner service cannot approve an artifact or release.
- A security reviewer cannot approve their own exception.
- Emergency takedown may block downloads immediately, but requires reason, actor, incident reference and retrospective review.
- Support read-only access is minimum-necessary and cannot mutate trust, review, artifact or release state.

No staff table, grants, route, secret or production control is created by this proposed amendment.

## 10. Contract closeout — role and review operating model

1. Existing BrightGlobe staff principal/RBAC/access governance is the sole staff identity authority. It is logically separate from tenant membership and CMS roles, not a second identity store.
2. PR #83 merged the Globe Play permission catalog and three initial role seeds. It did not deliver queues, review cases, decisions, reviewer UI or Staff Review Worker.
3. The current seed assigning `globe.play.listing.approve` to `globe_play_release_approver` is provisional and must be corrected before Round 7 acceptance. Listing decision authority and release approval authority are distinct capabilities and distinct grants.
4. Assignment/claim is not decision authority. Reviewer must have the action-specific permission, be the active assigned reviewer, and pass conflict-of-interest checks.
5. Submitter cannot review their own submission or any submission belonging to their publisher organization. The rule is checked against canonical identity and tenant membership in the transaction.
6. TOTP action-bound step-up is mandatory for configured high-risk actions; two-person approval remains separately required for four-eyes actions. A single person's step-up does not satisfy dual control.
7. Queue reads and sensitive evidence access must be audited. Findings, decisions and audit history are append-only. Private evidence is referenced through restricted object storage and access checks, not embedded as unbounded JSON.
8. Staff Review Worker receives a separate database credential/role from Developer Worker. No migration is applied to shared Neon until separately approved and rehearsed.
9. The admin console is not accepted until all required queues (verification, listing, artifact/security, release, moderation, IP/takedown, appeals, incidents, support) and their assignment/SLA/escalation/decision/audit paths are tested. A listing review queue alone is not the complete operations console.


## 11. Detailed Round 7 workflow contract

The detailed operational state machines, staff capability boundary, appeal/report/IP-notice intake, takedown/counter-notice/restoration, evidence/privacy requirements, Staff Review Console acceptance and Round 7 exit gates are defined in [`docs/contracts/GLOBE_PLAY_STAFF_REVIEW_WORKFLOW_CONTRACT.md`](contracts/GLOBE_PLAY_STAFF_REVIEW_WORKFLOW_CONTRACT.md).

That detailed contract is currently **Proposed** and requires Product, Security, Trust & Safety, Operations and Legal approval. This reference does not silently approve its proposed policy choices or authorize production migrations, staff provisioning, deployments or legal launch claims. Where its details conflict with this supporting contract or another higher-level contract, stop and resolve the conflict explicitly.
