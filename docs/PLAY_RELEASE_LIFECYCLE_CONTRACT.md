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

## 9. V1 submission aggregate and state-machine reconciliation — superseding amendment

**Status:** Reconciled with PR #84 implementation shape · contract approval/merge required  
**No source-code, schema, migration or deployment change is authorized.**

This section reconciles this lifecycle document with `PLAY_V1_PRODUCT_DECISIONS.md` D3 and `PLAY_LISTING_SUBMISSION_V1_DECISIONS.md` D1/D2.

### 9.1 Submission subject

For V1, the submission command creates one immutable submission envelope per app submission request. The envelope contains the exact set of localized listing revisions included in that request, with one revision per locale, revision number and checksum. This is the shape implemented by the open, unmerged PR #84 (`app_listing_submissions` plus immutable `app_listing_submission_revisions` membership).

The submission envelope is a workflow aggregate, not a replacement for listing revisions. Each locale revision remains independently addressable and immutable after submission. The grouped envelope provides one idempotency boundary and one review intake operation; it does not imply that every locale must receive the same decision or be published simultaneously. Until partial-locale decisions and publication semantics are implemented, the V1 reviewer decision applies to the whole envelope atomically. Partial approval is not supported in V1.

Review cases reference the immutable submission envelope and its revision membership, and own operational assignment/SLA/appeal data. They cannot mutate submitted revision snapshots. The former default of independently submitting each locale and avoiding a submission aggregate is superseded by this explicit grouped-envelope decision.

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

## 10. Contract closeout — binding clarifications

- The PR #84 grouped submission envelope is the chosen V1 model. It is still branch-only until PR #84 is merged; the contract choice does not imply implementation acceptance.
- One submission envelope contains one or more localized listing revisions, at most one per locale, with exact immutable membership and checksums. Retry uses the envelope idempotency key.
- V1 decisions apply to the complete envelope. Partial locale approval, independent locale publication, and partial retry are deferred; do not imply support in API/UI.
- `approved` remains distinct from `published`. Publication requires a separate authorized operation and public projection update.
- Review case, listing revision, artifact, release and distribution source remain separate lifecycle aggregates.
- The Staff Review Worker and database role must be separate from the Developer Worker. The staff role cannot modify submitted revision content; the developer role cannot write review decisions.
- The PR #83 role seed currently gives `globe.play.listing.approve` to `globe_play_release_approver`. This is a role-boundary mismatch: listing approval and release approval must be separately assignable. Add a dedicated listing-approver role/capability mapping before review workflow acceptance; do not use release approver membership as an implicit listing approval grant.
- TOTP step-up is necessary for high-risk decisions but does not replace two-person approval where the Admin Operations contract requires four-eyes control.


## 11. Round 9 source rebaseline and release acceptance gates — 2026-12-11

The historical implementation branch `round-9-artifact-security-release` is a reuse candidate, not an accepted release implementation. Against current `main` it is 73 commits ahead and 42 behind. Its former migration `0048_marketplace_artifact_security_and_releases.sql` predates current main's `0049_marketplace_artifact_security_release_gate.sql` and `0050_marketplace_apk_scanner_artifact_grants.sql`; it must not be merged or applied wholesale. Release tables, security-review tables and their grants require a new forward-only draft after the current sequence.

The source audit also found that the old release code does not append to the shared HMAC staff-audit chain for release mutations, lacks aggregate-version/expected-version concurrency, and does not implement the complete scheduled/halted lifecycle. Its public Worker allows a public beta track and does not verify the full app publication state, exact signer-verification provenance or actual R2 custom metadata. These are blocking defects, not accepted limitations.

### 11.1 Signer verification is a hard gate

The current APK poller explicitly records `signer_fingerprint_not_verified` and states that no production-grade APK signature verifier is approved. A 64-character fingerprint field, a provider manifest response, a human-entered value or a scanner verdict is not cryptographic signer verification. No release approval or download may proceed until a separately reviewed verifier produces authenticated signer evidence bound to the exact APK SHA-256 and original quarantine object version, including verifier version, signature scheme and any required proof-of-rotation lineage. Never synthesize `signerVerification.verified=true` from unverified data.

The accepted evidence object must include all of the following fields and bind them to the exact artifact: `verified: true`, `verifierVersion`, `signatureScheme`, `signerFingerprint`, `artifactSha256`, `quarantineStorageObjectVersionId`, `evidenceSha256`, and a valid `verifiedAt` timestamp. If the verifier claims rotation, it must also include `proofOfRotationVerified: true` and a validated `signerLineage` containing both the prior approved signer and current signer. The artifact row, scan-run row and signer-verification object must agree on the signer fingerprint, APK hash and original quarantine object version. A 64-character fingerprint alone must never yield a clean scan verdict. Signer continuity compares only the latest prior **approved + clean** artifact, not rejected or unreviewed uploads.

The current `0049` draft was malformed and was not included in the existing Backend CI PostgreSQL draft chain. The Round 10 rebaseline repair closes the syntax/duplicate-tail defect, asserts unchanged-signer and proof-of-rotation semantics, preserves the original quarantine object version through approved-storage promotion, and adds sequential ephemeral-PostgreSQL execution of drafts `0041–0050`. These files remain draft-only; CI execution does not authorize a shared Neon migration.

### 11.2 Release integration requirements before app-update events

Any reintroduced release implementation must:
- use the current mainline schema, scan evidence, staff RBAC and Worker boundaries; do not copy the stale `0048` migration;
- require real signer verification and a clean scan receipt for the exact original quarantine object version and SHA-256;
- preserve immutable approved-object provenance and verify R2 object metadata (`artifactId`, `sha256`, size, MIME and ETag) at download time;
- enforce app/publisher publication and withdrawal state on every latest-release, URL-issuance and download request;
- keep internal and beta releases private; beta requires a separately authorized, short-lived tester entitlement and must never fall through to public production discovery;
- use expected aggregate versions and idempotency for every transition, including schedule, staged rollout, pause, emergency halt, complete, withdraw and rollback;
- append each privileged state mutation to the shared HMAC audit chain in the same PostgreSQL transaction;
- emit publication/update events only from an accepted release activation transaction. App-update recipient eligibility (for example, explicit app subscriptions) must be defined by product contract; do not infer notification recipients from bookmarks or developer follows.



### 11.3 Mature signer-verifier reuse candidate

Source-level evaluation identified [`avast/apkverifier`](https://github.com/avast/apkverifier) as a candidate for reuse rather than writing APK signature verification from scratch. The repository is a Go implementation covering APK Signature Scheme v1/v2, with source for v3/v3.1, downgrade protection and proof-of-rotation lineage; its latest repository commits were published in April/May 2026. Its license is LGPL-3.0, and it depends on `apkparser` and a seekable APK reader (`io.ReadSeeker`).

Cloudflare's current Workers documentation confirms precompiled WebAssembly modules can run in Workers, but threading is unavailable, WASI support is experimental, the per-isolate memory limit is 128 MB (shared by JavaScript and Wasm), and the uncompressed Worker bundle limit is 64 MiB. These are separate limits: 64 MiB is not the isolate-memory limit. The verifier's seekable-reader requirement remains the key integration constraint; a bounded R2 range-backed reader may be evaluated, but it must be proven not to buffer whole APKs or exceed subrequest, CPU and memory budgets.

This is **NOT APPROVED / NOT INTEGRATED**. Before adoption, evaluate license obligations, supported APK algorithms and SDK-version behavior against Android's official `apksig` test vectors, malicious ZIP/size limits, Go/WASM compatibility with the existing Cloudflare Worker runtime, bundle size, CPU and memory use, and whether the verifier can operate within the existing Worker limits without buffering an unbounded APK. Do not add a new Worker, VPS, paid service or external execution dependency without a separate architecture amendment. If the existing Worker cannot safely host the verifier, keep Globe-hosted distribution blocked rather than downgrade the check.

Until all gates above are implemented and verified on the current mainline, status remains **ROUND_9_RELEASE_NOT_ACCEPTED / APP_UPDATE_NOTIFICATION_BLOCKED**. No Staging or Production migration, Worker activation, R2 provisioning or release dispatch is authorized by this contract amendment.


The verifier must currently report only APK Signature Schemes v1, v2, v3 or v3.1. Scheme v4 is explicitly rejected until a separately evaluated verifier validates its external `.idsig` evidence and binds it to the exact APK; do not accept a claimed v4 result from a verifier that does not implement it.



### 11.4 Signer-verifier source audit and selection gate — 2026-12-11

The current private APK scanner already buffers each APK into a JavaScript `ArrayBuffer` (hard cap 32 MiB) before submitting it to the configured providers. Any in-Worker verifier must reuse that buffer without an additional whole-file copy where possible, remain within the 128 MB isolate-memory limit and 64 MiB uncompressed bundle limit, and be measured under concurrent Worker load. Do not confuse the bundle cap with isolate memory.

Source-level comparison:

- **Primary POC candidate — [avast/apkverifier](https://github.com/avast/apkverifier):** long-lived Go verifier with extensive tests against Android's official apksig test resources, v1/v2/v3/v3.1 verification, downgrade protection and proof-of-rotation lineage. It uses `io.ReadSeeker`, which can be adapted over the existing JavaScript `Uint8Array` without copying the entire APK into Go memory. Blockers: LGPL-3.0 obligations require legal review; it has no v4/.idsig support; source review found a v3 max-SDK comparison typo in `signingblock/schemev3.go` (`parsedMaxSdkVersion != parsedMaxSdkVersion`) that must be patched and regression-tested before adoption. **POC only / not integrated.**
- **Rejected for production — [agusibrahim/apksig-go](https://github.com/agusibrahim/apksig-go):** Apache-2.0 and Go/Wasm/ReaderAt are attractive, but source review found that v2 public-key mismatch handling compares the certificate key serialization to itself rather than the parsed signer-record key; v3 lineage decode errors are ignored and the latest lineage certificate is not bound to the active signer; its v4 helper does not recompute the APK Merkle root from APK bytes; and the repository contains no committed APK fixture corpus for its optional cross-validation test. Its ZIP reader also allocates from untrusted entry sizes without a strict resource ceiling. These are release-blocking defects, not wrapper-only issues.
- **Research candidate only — [droidsaw-apk](https://github.com/droidsaw/droidsaw-apk):** BSD-3-Clause, typed verified-result boundaries, v1/v2/v3/v4 and rotation-lineage code, plus fuzz/Kani work are promising. However, it is a small project, the full crate pulls a broad analysis dependency stack including YARA-X, its verifier consumes the whole APK in memory, v1 verification is RSA-only, and there is no demonstrated Cloudflare Worker Wasm build. Do not adopt the full crate without isolating and benchmarking the signing module.
- **Conformance oracle — [Android apksig](https://android.googlesource.com/platform/tools/apksig):** official Java implementation and test resources remain the independent reference for fixture expectations; it is not directly executable in the existing Worker JavaScript runtime.

**Decision:** proceed with an isolated POC of Avast's verifier first, using the official Android apksig test corpus and a bounded JS-backed `io.ReadSeeker`. Patch the max-SDK defect and prove malformed ZIP handling, v1/v2/v3/v3.1 signature and digest checks, lineage binding, WASM startup, bundle size, CPU and peak memory. Keep the LGPL decision explicit. If license approval is not obtained, evaluate the BSD-3-Clause droidsaw signing module as the fallback. Do not ship or enable any candidate until all checks pass; v4 remains blocked until a verifier validates the separate .idsig sidecar against the APK's computed Merkle root.


### 11.3 Isolated verifier Wasm POC — 2026-12-12

An experiment-only harness is implemented at `backend/tools/apk-verifier-poc/`. It pins Avast source, applies the one-line v3 max-SDK correction only when the exact vulnerable expression occurs once, runs upstream Android apksig tests, builds Go js/wasm and smoke-tests a v3 rotation fixture from Node using a bounded JS-backed ReadSeeker. It is not imported by the backend Worker and writes no marketplace scan evidence. Cloudflare workerd, full Worker size, CPU, peak isolate memory, concurrency, malformed ZIP limits and LGPL legal approval remain open. No production integration, migration, Worker deployment or provider activation is authorized.


### 11.4 Local workerd runtime validation experiment — PR #185 scope

A local-only Wrangler/workerd fixture is now part of the isolated verifier POC (PR #185 merged). It is not a deployed Worker and does not alter the marketplace private Worker. CI verified Wasm initialization, two overlapping client requests for the v3 fixture and a generated 16 MiB v1-signed APK, while recording startup time, verification duration, Wasm linear-memory bytes and complete local bundle size. The verifier executes synchronously in one isolate; overlapping requests do not prove parallel CPU execution or sustained concurrency. Wasm linear memory is not total isolate memory; local timings do not establish production CPU or memory limits. No deployment, production integration or signer-evidence activation is authorized.


### 11.5 Local workerd runtime results — PR #185 merged (2026-12-12)

PR #185 (`3ba48cd092a1937e0195ebd7bfc8a06c83df94e4`) passed all four exact-head CI checks. Local Wrangler/workerd ran the Go/Wasm verifier successfully: 20 ms startup, 159 ms for the generated 16 MiB v1-signed sample, 8 MiB Wasm linear memory and 7,005,605-byte full local Worker dry-run bundle; two concurrent v3 rotation requests passed. These do not establish total isolate memory or production CPU performance. Continue with Malformed/truncated input rejection, oversize intake rejection, ZIP expanded-size/decompression-bomb limits, sustained load, hosted CPU/memory limits and LGPL-3.0 legal review remain required before runtime integration. No production release is authorized by this POC.


### 11.6 APK ZIP metadata resource preflight — POC implementation

The isolated verifier POC now performs a ZIP end-of-central-directory and central-directory metadata preflight before invoking the signature verifier. Experiment-only ceilings are 10,000 entries, 64 MiB declared expanded bytes per entry and 128 MiB total declared expanded bytes; encrypted and multi-disk ZIPs are rejected. ZIP64 entry count is read before constructing the central-directory file list. These are POC safety values only, not approved Marketplace product policy. CI fixtures include a 10,001-entry archive and a small archive whose central directory falsely declares more than 128 MiB expanded data. This metadata fixture does not prove runtime decompression-bomb behavior. PR #189 (b71037ad06da483d672ae171239bbc2cbc6ebb16) passed all four exact-head checks. Local workerd rejected the 10,001-entry and declared-expanded-size-over-limit fixtures before signature verification; normal v3/v1 fixtures and malformed/oversized request tests remained green. ZIP64 compatibility, actual compressed expansion, parser differential behavior, hosted resource limits and legal review remain open.


### 11.7 Compressed APK expansion test evidence — PR #192 merged

PR #192 (81ca3e3e54c748047d8e3e0a48edcaa162302eac) passed all four exact-head checks. A valid v1-signed APK with one 64 MiB zero-filled entry compressed to 68,268 bytes verified in local workerd in 431 ms; Wasm linear memory remained 8 MiB. A valid signed APK containing two 64 MiB compressed entries was rejected by the 128 MiB total expanded-size POC ceiling before signature verification. This exercises actual compressed ZIP input but does not prove all decompression-bomb variants or hosted CPU/memory limits. Limits remain POC-only. ZIP64 edge cases, fuzzing and LGPL legal review remain open.


### 11.8 ZIP64 verifier compatibility evidence — PR #193 merged

PR #193 (8eb9241e1fca9d0827f87156ffcd78d9e0c07338) passed all four exact-head checks. A valid v1-signed APK converted to ZIP64 end-of-central-directory form remained verifiable in local workerd (144 ms observed); a ZIP64 archive declaring 10,001 entries was rejected by the POC entry-count ceiling before signature verification. This is bounded compatibility evidence only, not a full ZIP64 adversarial corpus. ZIP64 malformed offsets, comments, parser differential fuzzing, hosted CPU/memory and legal review remain open.


### 11.9 ZIP parser native tests and fuzz smoke — PR #196 merged

PR #196 (b0ca704c9ecd09303e7ea941ed7e53731827e25a) passed all four exact-head checks. The ZIP metadata parser is now shared between native Go tests and the Wasm POC. Native tests cover classic ZIP, ZIP64, trailing data and multi-disk rejection. A 3-second fuzz smoke completed 137,694 executions with 9 new interesting inputs and no crash. This is not exhaustive fuzzing or parser differential validation; those remain open with hosted CPU/memory and legal gates.


### 11.10 Independent JDK ZIP parser cross-check — PR #199 merged

PR #199 (60e782acb5542b7b3b8070316263aed1940e3aad) passed all four exact-head checks. JDK 21 ZipFile independently accepted classic ZIP, valid ZIP64 and compressed 64 MiB fixtures, and rejected the matching over-limit/invalid-offset fixtures. A known differential was observed: JDK ZipFile accepts the crafted multi-disk ZIP64 fixture while the Go POC preflight rejects it. The stricter Go rejection remains in place and is covered by local workerd regression. This is a bounded parser cross-check, not an Android apksig oracle or exhaustive ZIP security validation.
