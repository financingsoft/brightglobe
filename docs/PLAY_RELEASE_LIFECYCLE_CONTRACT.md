# Globe Play — Submission, Review & Release Lifecycle Contract

**Status:** Draft · V1 required

## 1. Lifecycle model

Separate three lifecycles: listing content, app submission and binary/artifact release. A listing can be published while a new version is under review; a package approval must never implicitly approve changed listing content or vice versa.

### Listing revision
draft → validation_failed | ready_for_submission → submitted → approved → published  
Published revisions may be superseded, suspended or withdrawn. Every revision has immutable content snapshot and reviewer decision.

### App submission
draft → submitted → triage → in_review → changes_requested | approved | rejected  
Changes requested returns to a new submission revision. Rejection includes policy code, evidence and appeal path. Reviewer actions are attributable and auditable.

### Artifact
upload_pending → uploaded_quarantined → metadata_extracted → scanning → security_review → approved | rejected | quarantined  
Only approved artifact can be attached to a release candidate.

### Release
draft → validation → submitted → review_pending → approved → scheduled → staged_rollout → active → paused | halted | withdrawn  
Rollback creates a new release event referencing a previously approved artifact; it does not rewrite history.

## 2. Release tracks

V1 supports:
- Internal preview: invited testers only; no public indexing.
- Beta: opt-in test access and explicit preview label.
- Production: public availability.
- Emergency hotfix: expedited operational path with mandatory post-incident review, never a bypass of signature/security checks.

Track and region eligibility are explicit. Test access tokens are short-lived and revocable.

## 3. Staged rollout

A release may target a percentage cohort or defined region/platform cohort. Assignment must be deterministic and privacy-minimized. Rollout controls: start, increase, pause, halt and complete. Define minimum observation window and health guardrails before increasing exposure. If crash/error/security signals breach thresholds, automatically halt where reliable telemetry exists and alert operators.

V1 may implement manual percentage rollout first; schema and events must support automated rollout later.

## 4. Compatibility and availability

Every release declares platform, package/bundle identifier, version/build number, minimum OS, supported architectures/device requirements, region availability, language availability and dependencies. Validate monotonic version/build rules per platform and prevent package identity changes without explicit ownership review.

## 5. Approval gates

- Publisher authorization and developer verification.
- Metadata/content policy checks.
- Privacy policy and data disclosure completeness.
- Package ID and signing identity verification.
- Malware scan and archive safety.
- Permissions and sensitive capability declaration.
- License/copyright and distribution rights.
- Age/content rating and region restrictions.
- Accessibility and listing asset checks where applicable.
- Manual review for risk signals or policy-required cases.

Automated scan is evidence, not the final approval. Scanner success cannot approve a release by itself.

## 6. Rollback and takedown

Rollback restores a prior approved artifact through a new release operation. Takedown immediately disables new download authorization and public distribution where required, invalidates cached metadata and signed URL issuance, preserves forensic evidence and notifies affected parties. Existing signed URLs must have short expiry. Emergency action requires reason, actor and incident ID.

## 7. V1 APIs and events

Provide operations for create submission, submit snapshot, request changes, approve/reject, upload init/complete, scan result, approve artifact, create release, schedule, start rollout, pause/halt, complete, withdraw and rollback. Each transition validates expected current state and revision. Use idempotency keys and optimistic concurrency/version columns.

## 8. Acceptance tests

- Invalid transitions are rejected.
- Duplicate submissions and scanner callbacks are idempotent.
- Submitted snapshots cannot be mutated.
- Unapproved or withdrawn artifacts cannot be downloaded.
- Rollback preserves full release history.
- Tenant ownership and reviewer separation are enforced.
- Emergency takedown disables authorization immediately and is auditable.


---

## 9. V1 submission aggregate and state-machine reconciliation — proposed amendment

**Status:** Proposed · Product, Security and Engineering approval required  
**No source-code, schema, migration or deployment change is authorized.**

This section reconciles this lifecycle document with `PLAY_V1_PRODUCT_DECISIONS.md` D3 and `PLAY_LISTING_SUBMISSION_V1_DECISIONS.md` D1/D2.

### 9.1 Submission subject

For V1, one immutable listing revision for one locale is the submission subject and stable reviewer reference. Each locale is independently submitted, reviewed and published. A separate `app_submissions` aggregate/table is not required by default.

The phrase “app submission” in this contract describes the submission workflow, not a second aggregate that duplicates listing revision state. Review cases may reference the revision and own operational assignment/SLA/appeal data, but cannot mutate the revision snapshot.

A grouped multi-locale submission is outside this proposed default and requires explicit product approval, including partial approval, retry and locale publication semantics.

### 9.2 Canonical listing revision states

Proposed durable states:

`draft → submitted → in_review → changes_requested | approved | rejected`

- `changes_requested` and `rejected` preserve the submitted snapshot unchanged.
- A publisher correction always creates a new draft revision.
- `approved` is not public publication; a separate authorized publication operation transitions the approved revision to `published`.
- A prior published locale remains public until its replacement is approved and published; then the prior revision becomes `superseded`.
- `validation_failed` is a rejected command with structured validation errors, not a durable lifecycle state.
- `ready_for_submission` is a derived validation result, not a persisted lifecycle state.
- Every transition validates expected current state/version, records actor/reason and is idempotent where applicable.

### 9.3 Independent lifecycle boundaries

- App lifecycle governs stable app identity and platform-level suspension/archive.
- Listing revision lifecycle governs one localized listing snapshot.
- Review case lifecycle governs queue, assignment, SLA, evidence references, decisions and appeal linkage.
- Artifact lifecycle governs upload, immutable object identity, scan evidence and human security approval.
- Release lifecycle governs candidate approval, scheduling, rollout, pause, withdrawal and rollback.
- Distribution-source lifecycle governs link verification, region policy and active/withdrawn availability.

No approval in one lifecycle implicitly approves another. In particular, listing approval does not approve an APK, scanner success does not approve a release, and public projection/cache state never grants download authorization.

### 9.4 Required contract consistency

Before implementation, reconcile:
- source-schema revision status and locale uniqueness;
- developer submission/status API and reviewer queue subject;
- Admin Operations case/assignment/decision model;
- audit actor and staff membership linkage;
- release candidate references to approved listing revision and approved artifact;
- public projection events and authoritative download revocation.

This proposed amendment does not supersede the master implementation plan or authorize a migration.
