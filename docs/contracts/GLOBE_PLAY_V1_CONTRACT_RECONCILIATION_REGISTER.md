# Globe Play V1 — Contract Reconciliation Register

**Revision:** 1.1 closeout proposal · 2026-11-29  
**Authority:** `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md`  
**Status:** Reconciled proposal pending review/merge. This register is not implementation acceptance.

## 1. Authority hierarchy

1. `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` — sole authority for V1 scope, exclusions, round order, exit gates and production authorization.
2. Domain contracts — define requirements for their domain; they cannot change the master scope or waive gates.
3. `docs/contracts/GLOBE_PLAY_V1_TRACEABILITY_REGISTER.json` — evidence/status ledger only; it does not grant scope or accept a feature.
4. OpenAPI, schemas, migrations, code and UI — implementation artifacts, not authoritative scope documents.
5. Mature marketplace benchmark — supporting reference, not a competing execution plan.

When a subordinate contract conflicts with the master plan, stop the affected implementation, record the conflict here, amend the subordinate contract and update the traceability register.

## 2. Contract inventory and reconciled status

| Contract | Authority / role | Reconciliation result | Remaining acceptance work |
|---|---|---|---|
| `PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` | Master V1 contract | Revision 1.1 defines authoritative 12 rounds, status semantics, exclusions and cross-round gates | Review/merge this amendment; continue evidence updates as work lands |
| `GLOBE_PLAY_MATURE_MARKETPLACE_CONTRACT.md` | Benchmark reference | Explicitly subordinate to master Rev 1.1 | No independent scope or completion claims |
| `GLOBE_PLAY_V1_TRACEABILITY_REGISTER.json` | Evidence ledger | G-01 updated to branch-only automated tests; G-02 records merged RBAC foundation; G-03 records missing workflow | Refresh every capability as merged code and tests change |
| `GLOBE_PLAY_V1_FRONTEND_BACKEND_ALIGNMENT_AUDIT.md` | Cross-layer audit | Refreshed to PR #84 head and clearly distinguishes branch-only code from mainline | Re-audit after Rounds 6–9; generated DTO/API/UI parity still open |
| `PLAY_RELEASE_LIFECYCLE_CONTRACT.md` | Listing/review/artifact/release state boundaries | Submission envelope reconciled to grouped immutable localized revisions in PR #84; partial-locale decisions explicitly deferred | Implement review and separate publication/artifact/release transitions |
| `PLAY_ADMIN_OPERATIONS_CONTRACT.md` | Staff operations and case management | Reuses canonical BrightGlobe staff identity/RBAC; no parallel staff identity; role mismatch called out | Add listing-approver grant, full queues, SLA, appeals, evidence access, four-eyes and audit |
| `PLAY_V1_SOURCE_SCHEMA_PROPOSAL.md` | Logical source schema only | Reconciled submission envelope and canonical staff principal; no DDL authorization | Verify every FK against Staging canonical identity; reconcile grants and role mappings before migration |
| `GLOBE_PLAY_STAFF_REVIEW_RBAC_CONTRACT.md` | Staff permission catalog | Records PR #83 as merged foundation; current role seed is provisional | Separate listing approval from release approval; negative permission tests |
| `GLOBE_PLAY_STAFF_REVIEW_WORKFLOW_CONTRACT.md` | Staff workflow | To be created/accepted with full Round 7 implementation | Do not treat an incomplete migration draft as accepted workflow |
| Product/Data/Domain Architecture/Developer Platform/Security & Trust/Discovery/Analytics/Commerce contracts | Domain requirement contracts | Must remain subordinate to master Rev 1.1; no conflicting override is authorized | Recheck contract guard and each domain's open decisions before its implementation round |

## 3. Decisions now closed at contract level

### 3.1 Submission aggregate

- One developer submission command creates one immutable submission envelope per app request.
- The envelope contains one or more localized listing revisions, at most one revision per locale, with immutable revision ID, locale, revision number and checksum membership.
- Envelope is the idempotency/review-intake boundary; listing revisions remain the locale-specific content snapshots.
- V1 review decision applies to the whole envelope atomically. Partial-locale approval/publication/retry is deferred.
- A correction creates a new draft revision and a new submission. Submitted snapshots and their membership are immutable.
- PR #84 implements this shape on an open/unmerged branch only; code is not yet merged/accepted.

### 3.2 Staff identity and authority

- Reuse the existing BrightGlobe staff principal, RBAC, access-governance and Better Auth session foundation.
- Staff permissions are separate from developer tenant membership and Payload editorial roles, but do not create a parallel identity system.
- PR #83 merged the initial Globe Play permission keys and role seeds.
- The current mapping of `globe.play.listing.approve` to `globe_play_release_approver` is provisional and must be corrected. Listing approval and release approval are distinct grants; step-up does not replace two-person approval.

### 3.3 State-machine boundaries

Listing revision, submission envelope, review case, artifact, release, and distribution source are distinct aggregates. No approval in one aggregate implies approval in another. Public projection/cache state never grants download authorization.

## 4. Open contract blockers (must not be marked closed)

| ID | Blocker | Owner domain | Closure evidence |
|---|---|---|---|
| C-01 | Round 6 artifact intake: PR #86 draft adds private resumable APK multipart upload, server-recorded part receipts, verified-publisher checks, size/MIME/object-metadata validation, audit/outbox and no artifact-approval shortcut. CI is pending. Scanner vendor, malware verdict, APK parsing/signature verification and Staging R2 evidence remain open | Developer Platform / Security | Exact-head CI + PostgreSQL behavior tests; scanner/provider decision; scanner failure tests; isolated Staging R2/Neon evidence under separate approval |
| C-02 | Listing-approval vs release-approval role mapping is coupled in PR #83 seed | Admin Operations / Security | Dedicated listing-approver grant/role; deny tests across listing/release permissions |
| C-03 | No complete Staff Review Worker and review lifecycle | Admin Operations | Queue, claim, findings, decisions, changes requested, approve/reject, transactional audit/outbox and E2E |
| C-04 | Four-eyes policy not equivalent to TOTP step-up | Admin Operations / Security | Independent second approver, immutable approval record, replay/concurrency tests |
| C-05 | Appeals, SLA, escalation, evidence-access audit and case management are not in listing review foundation | Admin Operations / Trust | Full case workflow and operations acceptance |
| C-06 | Developer UI does not yet provide full submission status/history/reviewer feedback experience | Developer Platform | UI-to-API contract and browser E2E |
| C-07 | Public catalogue/search/category/publisher/library and review mutations remain incomplete | Discovery / Consumer | API + DB + UI round-trip, PC/mobile parity, SEO/cache/locale E2E |
| C-08 | Artifact approval, release orchestration, distribution authorization/revocation and takedown remain incomplete | Release / Security | Full release-to-download-to-revocation E2E |
| C-09 | Physical canonical FK and role grants not verified against Staging schema | Data / Platform | Read-only Staging evidence and disposable PostgreSQL rehearsal; explicit Staging approval before any shared migration |
| C-10 | Generated DTO/API/frontend parity not established | API / Web | OpenAPI/Zod/client generation or automated parity tests |
| C-11 | Trusted artifact scanner provider and operating model not selected; upload objects must remain quarantined until an independently verified SHA-256, package identity, malware verdict and signature evidence are produced | Security / Platform | Select and approve scanner provider/hosting, callback authentication, timeout/retry/poison handling, verdict schema, signature policy, retention and Staging evidence |

## 5. Execution discipline

- Each round is a substantial stage and may span several commits, but should produce one coherent stage PR where practical.
- Do not manufacture micro-PRs or mark a round complete while any required exit criterion is open.
- Do not merge any PR without explicit user authorization. Never merge another engineer's PR.
- CI is reported against the exact commit. Branch-only CI is not merged-main evidence.
- Staging, Production, legal/product/security acceptance are separate gates.
- No shared Neon migration, Worker deployment, secrets, bindings, DNS, R2 public exposure, payout/reward activation or other production action is authorized by this register.

## 6. Snapshot

- PR #83: merged RBAC foundation.
- PR #84: open/unmerged immutable developer submission implementation; reported CI passed on head `595d53aa82b92903591c186e244f314cd9c73c73`.
- Round 6: artifact intake implementation is in draft PR #86; no merged/CI-accepted evidence yet. Scanner/provider and Staging evidence remain open.
- Round 7: incomplete because reviewer runtime and full workflow are missing.
- No Staging or Production acceptance is claimed.


## Round 6 artifact intake progress (2026-11-29)

Draft PR #86 adds the developer-side Android APK intake workflow: version metadata, private R2 multipart upload, 8 MiB parts, 2 GiB maximum object, 24-hour expiry, idempotency, server-recorded ETag receipts and true missing-part resume, tenant/uploader and verified-publisher checks, immutable upload-session provenance, transactional audit/outbox and PostgreSQL assertions. The Developer Console now creates versions, uploads APK parts, displays history, resumes missing parts and aborts incomplete uploads. The object remains in private quarantine; no trusted artifact row, scanner verdict, approval or download entitlement is created. CI and security review remain pending; no R2 resource, Neon migration or Worker deployment has occurred.
