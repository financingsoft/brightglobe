# Globe Play — Admin, Trust Operations & Support Contract

**Status:** Draft · V1 launch blocker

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

### 9.1 Staff identity is separate from tenant and CMS identity

Use the staff role vocabulary proposed by `PLAY_LISTING_SUBMISSION_V1_DECISIONS.md`:
- `app_reviewer`
- `trust_safety_reviewer`
- `security_reviewer`
- `support_readonly`
- `super_admin` for tightly controlled exceptional administration only.

These are platform capabilities, not developer organization membership roles and not Payload CMS roles. Better Auth authentication alone does not grant staff authority. The server must resolve an active staff membership and evaluate the action-specific capability and scope on every privileged request.

Staff provisioning, suspension, revocation, MFA/step-up, emergency access, dual approval and audit of privileged reads must be defined before Admin routes are implemented. No client-supplied role or staff claim is authoritative.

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
