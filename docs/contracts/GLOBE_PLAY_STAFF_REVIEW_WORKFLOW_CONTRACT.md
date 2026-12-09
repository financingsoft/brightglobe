# Globe Play — Staff Review, Appeals, Reports & Takedown Workflow Contract

**Status:** Proposed — Product, Security, Trust & Safety, Operations and Legal approval required  
**Delivery scope:** Marketplace Implementation Plan, Round 7 — Review and Moderation  
**Authority:** Subordinate to `docs/PLAY_MARKETPLACE_MASTER_CONTRACT.md`; complements `docs/PLAY_ADMIN_OPERATIONS_CONTRACT.md`, `docs/PLAY_SECURITY_TRUST_CONTRACT.md`, `docs/PLAY_LISTING_SUBMISSION_V1_DECISIONS.md`, `docs/contracts/GLOBE_PLAY_STAFF_REVIEW_RBAC_CONTRACT.md`, `docs/contracts/GLOBE_PLAY_DEVELOPER_SUBMISSION_CONTRACT.md` and `docs/PLAY_PROJECTION_PIPELINE_CONTRACT.md`.  
**Change boundary:** This document defines the workflow and acceptance contract. It does not authorize a shared-database migration, real staff provisioning, production/staging deployment, legal-policy launch, or PR merge.

## 1. Purpose and scope

Define one coherent, auditable operating model for:
- publisher and app-listing review;
- listing changes requested, rejection and developer appeal;
- user reports, abuse and policy complaints;
- copyright and other intellectual-property notices;
- emergency and ordinary listing takedown;
- counter-notice, restoration and post-action review;
- staff assignment, SLA, escalation, evidence access, privileged audit and console operations.

This is Round 7 Review and Moderation. It is not the separate Phase 7 CMS/editorial experience in the capability catalogue. It does not authorize user ratings/reviews implementation (Round 8), APK scanning/distribution (Round 9), or unrelated publisher verification work except where the review case references an already-authorized verification decision.

## 2. Contract status, approvals and precedence

This is a proposed implementation contract, not evidence of Product, Security, Legal or operational approval. Before production launch, the named owners must approve:
1. report reason taxonomy and enforcement policy;
2. copyright notice and counter-notice text, jurisdictional handling, legal deadlines and designated contact;
3. evidence categories, access logging, retention periods, legal holds and deletion;
4. queue priority definitions, SLA targets, escalation owners and operating coverage;
5. takedown scope, emergency authority, notification, appeal and restoration conditions;
6. synchronous download-authorization revocation and public projection deletion/rebuild semantics.

No contributor may invent statutory timelines, retention periods, SLA targets, legal sufficiency, or an entitlement to restore content. Until owners approve numeric policies, those values remain configuration/launch blockers and must not be hardcoded as legal promises.

If this document conflicts with a higher-level or domain contract, stop the affected implementation and record the conflict. Do not silently supersede the master, security, identity, release, source-schema or projection contracts. Proposed reconciliation decisions remain proposed until explicitly accepted by the relevant owners.

## 3. Core domain boundaries

The following are separate aggregates and authorities:
- **Listing submission:** immutable envelope and immutable submitted revision membership/snapshot.
- **Review assignment and review history:** staff operational workflow; cannot mutate the submitted content snapshot.
- **Appeal:** a child case linked to one rejected submission and its original decision.
- **User report / IP notice:** a reporter-originated case linked to an app and, where applicable, a precise listing revision, URL or object version.
- **Enforcement action:** a separately authorized decision with target, scope, duration, reason and effective time.
- **Download authorization:** authoritative distribution/security decision; it is not controlled by public projection or cache state.
- **Public projection:** sanitized published catalogue data only; it never carries private case data, reporter identity, internal findings or legal evidence.
- **Staff audit ledger:** append-only security/audit evidence, distinct from user-visible case status.

A review decision does not approve an artifact, release or distribution source. A report finding does not itself suspend an app. A takedown action does not delete source evidence or silently close a legal case. A cache purge is not an authorization revocation.

## 4. Identity, RBAC and separation of duties

### 4.1 Identity source

Reuse the existing BrightGlobe canonical staff principal, active membership, RBAC, access-governance and Better Auth session foundation. Do not create another staff identity table, login system, role source or Payload CMS privilege bridge.

Every privileged request must:
- authenticate the session and resolve an active staff principal server-side;
- evaluate current server-side capability grants and target scope;
- reject client-supplied staff IDs, reviewer IDs, roles, permissions or tenant claims as authority;
- fail closed if staff identity, permission, step-up, audit persistence or required evidence cannot be verified.

Publisher identities and staff principals are different identity domains. Staff principal IDs must not be written into canonical end-user reviewer fields.

### 4.2 Capability catalog

The following capability names are the proposed permission boundary. Existing merged keys remain authoritative where already present; any new keys require a separately reviewed additive RBAC migration and negative tests.

| Capability | Allowed operation |
|---|---|
| `globe.play.listing.read` | Read listing review queue and submitted snapshot |
| `globe.play.listing.review` | Claim assigned work, record findings, request changes |
| `globe.play.listing.approve` | Approve/reject listing submission with required step-up |
| `globe.play.appeal.read` | Read appeal queue and permitted appeal evidence |
| `globe.play.appeal.decide` | Decide an appeal under independence rules |
| `globe.play.report.read` | Read scoped user-report metadata |
| `globe.play.report.review` | Claim report, record findings, dismiss or recommend action |
| `globe.play.copyright.read` | Read restricted IP notice fields when assigned and authorized |
| `globe.play.listing.takedown` | Execute listing takedown; action-bound step-up required |
| `globe.play.listing.restore` | Restore after completed counter-notice/recovery review; two-person approval and step-up required |
| `globe.play.evidence.read` | Read a specific restricted evidence object; separately audited |
| `globe.play.staff.audit.read` | Read audit records within an approved scope |

Do not grant these capabilities merely because a person is an editor, publisher member, support agent, scanner, release approver or authenticated user. Role seeds are definitions, not automatic staff assignments. Provisioning and revocation continue through existing dual-control staff access governance.

### 4.3 Separation rules

- A publisher owner/admin/release manager, submitter, or anyone with active authority over the publisher tenant cannot review or decide that publisher's submission or appeal.
- A listing reviewer cannot approve their own finding/decision.
- Listing approval and release approval are distinct permissions and distinct decisions.
- An appeal decision-maker must differ from the original listing decision-maker and all original finding authors.
- A report reviewer who investigates/finds a violation cannot be the final takedown approver.
- A takedown approver must hold the specific takedown capability and complete action-bound single-use TOTP step-up.
- Restoration requires two distinct authorized staff principals: one to recommend/prepare restoration and a second to approve it. Neither may be the original takedown approver where practical; any exception requires an explicitly approved emergency policy and retrospective audit.
- TOTP proves a step-up event; it does not replace a second person.
- Break-glass access is time-limited, reason-coded, least-privilege and subject to retrospective review.

All conflict checks must run inside the transaction that commits the decision, not only in the UI or route middleware.

## 5. Case record, queue and assignment contract

Every operational case must be able to represent:
- stable case ID, type, target aggregate and immutable target version;
- reporter/submitter identity classification and tenant relation, where applicable;
- current state, priority, risk, policy version and reason taxonomy version;
- current assignee, assignment lease/claim time and append-only assignment/reassignment history;
- SLA start/due time, aging, pause reason, escalation target and escalation history;
- restricted evidence references, evidence classification, digest/object version and access audit;
- append-only findings, decisions, actor, timestamp, reason code and expected aggregate version;
- internal-only notes separated from publisher/reporter-visible response;
- parent/child links for appeal, counter-notice, incident and enforcement actions;
- notification state and delivery attempts without exposing private case data;
- idempotency identity and correlation/request IDs.

Queue requirements:
- Separate views for listing review, appeals, user reports, copyright/IP notices, takedown/recovery and other operations queues.
- Filters include status, type, priority, risk, age, SLA breach, locale, app/publisher and assigned/unassigned.
- Claim/reassignment is atomic, auditable and cannot create duplicate active ownership.
- Assignment is not approval authority.
- Queue and detail responses are private, no-store and permission-filtered.
- SLA and escalation values must be owner-approved configuration; the console must show missing/unconfigured SLA policy as a blocker rather than inventing a deadline.
- Saved views and bulk operations may not bypass per-case authorization, four-eyes checks, idempotency or audit.

## 6. Listing review and appeal lifecycle

### 6.1 Listing review

The submitted envelope, revision membership, revision body and child relationships are immutable. The reviewer workflow may append findings and decisions but may not alter the submitted snapshot.

Permitted path:
`submitted → in_review → approved | changes_requested | rejected`

- Claim requires an eligible submission and creates one active assignment.
- Findings are append-only, reason-coded and bounded; evidence is referenced through restricted storage rather than copied into unbounded JSON.
- `changes_requested` completes the current review assignment and creates a fresh publisher-owned draft revision from the immutable submitted data. It does not reopen or overwrite the submitted revision.
- Approval/rejection requires an active assignment, appropriate permission, reason code, idempotency key and separation-of-duties checks.
- Listing approval does not publish an artifact, approve a release, enable distribution or bypass publisher verification.
- All state transitions and staff audit events commit atomically with the source mutation.

### 6.2 Appeal intake

- Only an active publisher owner/admin may appeal a rejected submission belonging to that organization.
- An appeal references the exact rejected submission and original decision; it cannot silently appeal a different revision or tenant.
- Require a stable idempotency key, reason, bounded structured metadata and references to supporting evidence.
- One active appeal per rejected submission unless a separately approved policy permits reopening after a materially new decision/evidence.
- A publisher-visible receipt/status endpoint may expose only the appeal's public status, timestamps and approved response. It must not expose staff identities, internal findings, risk scores, internal notes or other reporters' data.

### 6.3 Appeal review and outcome

- Appeal queue access is permission-scoped and audited.
- Appeal reviewer and decision-maker must be independent of the original finding authors and original decision-maker.
- Outcomes: `upheld`, `overturned`, or `withdrawn` (withdrawal only before a final appeal decision).
- `upheld` preserves the original rejection.
- `overturned` does not mutate the rejected snapshot or directly publish it. It creates a new draft revision and moves the publisher workflow to a fresh correction/resubmission path; the exact durable status transition must remain consistent with the approved listing lifecycle.
- Appeal decisions are idempotent, append-only and include the original decision reference, appeal evidence references, reason and actor.
- A second appeal is not implied; any further review requires an explicit policy.

## 7. User reports and IP/copyright notices

### 7.1 Report intake and reporter privacy

- Accept only allowlisted report types and reason codes.
- Require a precise target (app plus optional listing revision, URL or object version); reject reports that cannot be safely scoped.
- Apply authenticated-user and abuse/risk rate controls. The configured limits are operational controls, not a substitute for spam detection or an approved abuse policy.
- Return an opaque case reference and minimal status only.
- Reporter lookup is limited to the authenticated reporter and exact report; no enumeration by app or report ID.
- Never return reporter email, phone, address, identity documents, private evidence, staff notes, risk score or internal actor IDs to the publisher or other reporters.
- Do not disclose a reporter's identity to the reported publisher except where an approved legal process explicitly requires it.
- A report may be dismissed with a reason or escalated to an enforcement action. Intake alone never removes content.

### 7.2 Copyright and other IP notices

A copyright notice must capture, in a restricted record:
- claimant name and valid contact channel(s);
- claimant address where required by the approved legal policy;
- identification of the copyrighted work;
- identification and location of the allegedly infringing material sufficient to find it;
- required good-faith and accuracy declarations;
- authority/authorization declaration where applicable;
- electronic signature and submission timestamp;
- jurisdiction/policy version and notice delivery metadata.

Trademark, impersonation, privacy, security and other report types use their own approved forms; do not force a copyright declaration onto unrelated report types.

The exact notice wording, contact disclosures, counter-notice requirements, jurisdictional applicability, response deadlines and legal hold rules require Legal approval. Do not represent the form as legally sufficient in all countries.

### 7.3 Case lifecycle

Canonical conceptual states:
`submitted → triage → in_review → dismissed | action_proposed → actioned → closed`

- `submitted`: reporter intake persisted and receipt returned.
- `triage`: scope, type and priority assessed.
- `in_review`: assigned reviewer investigates and appends findings.
- `dismissed`: no enforcement action, with a reason and approved reporter-facing response.
- `action_proposed`: reviewer recommends an enforcement action; no public state change yet.
- `actioned`: a separately authorized enforcement action has committed.
- `closed`: notifications and required follow-up are complete; closure does not erase the record.

The database may use a more granular internal state model only if it maps unambiguously to this lifecycle and is reflected in API, console, audit and tests.

## 8. Takedown, counter-notice and restoration

### 8.1 Takedown

A takedown is a separate enforcement command, not an ordinary report status update.

Before execution:
- verify the exact target app/revision/object and current published/distribution state;
- require a reviewer finding and a different authorized takedown approver;
- require reason code, scope, effective time, case/incident reference and action-bound TOTP step-up;
- check expected aggregate version and idempotency key.

Atomic transaction:
- persist the enforcement decision and immutable staff audit event;
- update authoritative app/listing enforcement state;
- persist the case-to-enforcement linkage;
- write a sanitized projection deletion/invalidation outbox event with the required prior app/locale/category/publisher/review/rating tags;
- record notification work for affected publisher/reporting parties without placing private details in public events.

**Critical invariant:** new download authorization must be rejected synchronously by the authoritative download-authorization service as soon as takedown commits. Projection relay, CDN purge, cache TTL and stale public pages must never permit a download. If this authorization path is absent or unverified, takedown is not launch-ready even if an outbox event exists.

### 8.2 Counter-notice and dispute

- A publisher response/counter-notice is a new restricted child case linked to the original notice and takedown.
- Preserve original notice, response, delivery attempts and all evidence immutably.
- Legal policy defines eligibility, deadlines, required statements, service/notification and escalation to counsel.
- Receipt of a counter-notice does not automatically restore content or download authorization.
- Conflicting or incomplete notices remain restricted and require human/legal review.

### 8.3 Restoration

Restoration is a new, auditable enforcement decision, not deletion of the takedown event or reversal of audit history.

Before restoration:
- confirm the approved counter-notice/dispute path is complete or an authorized correction/recovery basis exists;
- verify object integrity, publisher rights and current listing/release eligibility;
- require a first authorized recommendation and a distinct second approver;
- require action-bound step-up, reason, evidence references and expected version;
- ensure the public projection can be rebuilt from the latest approved immutable revision without replaying stale events.

Restoration must atomically update authoritative authorization state and write a new versioned projection upsert/rebuild event. If the download authorization or projection watermark/rebuild pipeline cannot guarantee safe restoration, do not expose a restore operation.

## 9. Evidence, privacy and retention

- Store private evidence in restricted object storage or an equivalent approved evidence service. Database JSON may contain only bounded, schema-validated references and non-sensitive metadata.
- Evidence references bind to immutable object version, digest, uploader/source, case, classification and creation time.
- Enforce per-case and per-object access checks; every sensitive evidence read, export, redaction and deletion is audited.
- Do not store full documents, identity documents, raw email bodies, secrets, access tokens or private object bytes in generic JSON or logs.
- Separate reporter/claimant contact details from ordinary case summaries and staff queue previews.
- Staff UI defaults to minimum necessary data; sensitive fields require explicit capability and purpose.
- Retention periods, deletion schedule, legal holds, jurisdictional data residency and audit retention require Legal/Privacy approval. Until approved, do not claim retention compliance or delete evidence automatically.
- A legal hold prevents destructive deletion but does not grant broader read access.

## 10. API, response and route-policy requirements

- Developer, reporter and staff APIs remain separate security surfaces. Staff routes must never be mounted on Developer Worker.
- All private responses use `Cache-Control: private, no-store`, appropriate `Vary`, strict origin/CSRF protections and server-side authorization.
- Mutations require validated payloads, bounded lengths, expected state/version and idempotency where retries are possible.
- Use stable machine-readable error codes; do not reveal whether another tenant's private case exists.
- Pagination is bounded and stable; queue filters cannot widen tenant or staff scope.
- Every route is documented in OpenAPI and `docs/PLAY_ROUTE_POLICY_MANIFEST.json` in the same change.
- Do not expose internal staff IDs, private evidence references, reporter contact fields or moderation-only states in public API schemas.
- Notifications are asynchronous, retryable and audited; no private evidence or internal notes are embedded in notification payloads.

## 11. Staff Review Console acceptance

The console is a dedicated privileged operations surface, not a developer portal extension or Payload CMS admin page. It must provide:
- separate listing, appeal, user-report, copyright/IP, takedown/recovery queues;
- case detail with permission-filtered public/internal sections;
- assignment, reassignment, priority, SLA aging and escalation history;
- structured findings, reason codes, evidence references and decision confirmation;
- explicit conflict-of-interest and four-eyes warnings enforced again server-side;
- TOTP step-up flow for configured high-risk actions;
- append-only audit history and evidence-access history;
- safe handling of expired sessions, revoked staff roles, rate limits and unavailable audit/database services;
- responsive accessible layout, keyboard operation and clear action-result states.

No UI control may imply success before the server transaction commits. A hidden/disabled button is not an authorization control.

## 12. Database, Worker and cost boundaries

- Preserve one Marketplace transactional source of truth and the existing canonical identity model.
- Keep the Staff Review Worker and its dedicated NOLOGIN/least-privilege DB role separate from Developer Worker credentials.
- Grant only required SELECT/INSERT and narrowly scoped column updates. Never grant broad Marketplace write, DDL, snapshot mutation or event UPDATE/DELETE privileges.
- Review events, appeal events, report events, assignment history and staff audit events are append-only. Corrections are new events.
- Do not add a generic workflow engine or new database/provider without a source-level mature-code evaluation and explicit approval.
- Reuse the existing staff RBAC, action-bound TOTP, access governance, route policy, no-store and audit foundations.
- Avoid per-view Neon writes; queue reads must be bounded and indexed. Evidence downloads use direct restricted object access, not large database payloads.
- No production/shared Neon migration, real staff role assignment, Worker deployment or secret provisioning is authorized by this contract.

## 13. Required verification and launch gates

### Automated
- strict TypeScript, lint/format and unit tests;
- PostgreSQL integration tests for each state transition, transaction rollback, unique active assignment, idempotent replay/conflict, append-only events, tenant isolation and privilege denial;
- explicit four-eyes tests for listing decisions, appeal decisions, takedown and restoration;
- action-bound TOTP success, replay, expiry and wrong-action tests;
- private/no-store and origin/rate-limit tests for every private route;
- reporter/claimant privacy tests, including negative assertions that private fields never appear in publisher/public responses;
- evidence access audit and cross-case denial tests;
- outbox atomicity, sanitized payload, aggregate-version, deletion tombstone, stale-event non-resurrection and rebuild tests;
- OpenAPI, route manifest and contract guard;
- Staff Worker dry-run and least-privilege SQL assertions.

### Runtime / Staging (separate approval required)
- staff role provisioning/revocation and MFA;
- actual DB grants and privilege-denial evidence;
- queue, SLA, notification and evidence access behavior;
- synchronous download revocation on takedown;
- projection relay, cache purge and stale-cache behavior;
- counter-notice and restoration rehearsal;
- end-to-end publisher/report/appeal/staff journeys;
- audit export and incident-response drill.

CI success alone does not prove Staging behavior, legal compliance, operational staffing, cache purge, download revocation or launch readiness.

## 14. Current implementation evidence and known gaps

The Round 7 implementation branch/PRs provide a partial backend foundation: listing approval/release permission separation, immutable listing review queue/events, dedicated Staff Review Worker foundation, reviewer claim/findings/decisions, listing appeals, report intake/service operations and a takedown outbox path.

These artifacts are not equivalent to acceptance of this contract. In particular, the following remain unproven or incomplete until separately verified:
- complete case priority/SLA/escalation and assignment history;
- full staff console and all required queues;
- counter-notice and legal review workflow;
- approved evidence retention/access policy and complete access audit;
- synchronous download authorization revocation;
- deployed projection relay, confirmed CDN purge and safe rebuild/restoration;
- real staff provisioning/revocation and Staging privilege isolation;
- full Staging E2E and operational/legal approval.

The code must not claim that an outbox deletion event proves public removal or download revocation.

## 15. Exit criteria

Round 7 may be marked **CLOSED** only when:
1. this workflow contract and all required policy decisions are approved by their owners;
2. every workflow and permission boundary above is implemented or explicitly excluded by approved V1 scope;
3. all automated tests and contract guards pass on the exact merge commit;
4. the staff console and end-to-end journeys pass;
5. synchronous takedown authorization, projection deletion and approved restoration are demonstrated in Staging;
6. evidence access, retention/legal hold, audit and staff revocation are verified;
7. remaining launch blockers are explicitly accepted by Product, Security, Legal and Operations.

Until then, track the round as **IN_PROGRESS** or **BLOCKED**, never complete based on code volume or a green subset of CI.
