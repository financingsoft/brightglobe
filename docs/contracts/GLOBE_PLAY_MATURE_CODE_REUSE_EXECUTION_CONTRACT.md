# Globe Play 1.0 — Mature Code Reuse & Development Execution Supplementary Contract

**Status:** Proposed supplementary contract; pending independent review and explicit approval  
**Scope:** Globe Play 1.0 implementation planning and execution governance  
**Parent / authority:** `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` (authoritative delivery contract), with `docs/contracts/GLOBE_PLAY_MATURE_MARKETPLACE_CONTRACT.md` as capability benchmark  
**Revision:** 1.0 · 2026-11-29

> This document supplements, and does not supersede or conflict with, the primary Globe Play implementation contract. If requirements conflict, the primary implementation contract and approved architecture/technical/security contracts take precedence. This contract does not authorize code implementation, resource provisioning, deployment, migration, PR merging, or production release by itself.

## 1. Purpose and outcomes

Globe Play must be implemented as a complete, secure, maintainable marketplace operating loop—not a collection of disconnected screens or demo APIs. This supplement introduces **Mature Code First** as a development method: inspect Globe's existing code, official capabilities and mature projects before custom implementation; reuse or adapt suitable code with provenance and validation; build custom code only when justified.

Objectives:
- Reduce duplicate implementation and avoid reinventing mature infrastructure.
- Reduce unsupported AI assumptions and scope drift.
- Preserve the approved Globe architecture and security boundaries.
- Deliver cohesive implementation rounds with evidence, independent review, and testable acceptance.
- Improve V1 reliability without claiming reuse alone guarantees defect-free or vulnerability-free software.

## 2. Contract precedence and scope boundaries

1. The primary implementation plan remains the sole delivery, scope, sequence and acceptance authority.
2. This supplement defines the reuse investigation, decision, implementation, verification and evidence rules that support the primary plan.
3. The existing 12-round delivery sequence is retained. This document does not create a competing sequence.
4. Globe Play V1 exclusions remain in force: commerce checkout, subscriptions, payouts, ads, BG incentives/token ledger and other P2 extensions are not enabled unless the primary contract is formally amended and approved.
5. Production actions—including DNS changes, deployment, production migrations, public R2 exposure and reward activation—require separate explicit approval.
6. PR merges require explicit user authorization. This supplement is not merge authorization.

## 3. Mature Code First hierarchy

Before implementing any foundational, generic, infrastructure or domain capability, investigate in this order:

1. Existing Globe implementation and reusable modules.
2. Approved architecture and official capabilities of the current stack (Payload CMS, Better Auth, Cloudflare, Neon, Expo/React Native).
3. Already-installed and maintained dependencies.
4. Mature, actively maintained GitHub projects.
5. Composable standalone libraries.
6. Custom implementation only when the preceding options are unsuitable or unacceptable.

Do not install or introduce a dependency simply because it appears in this list. Investigation and evidence are required.

## 4. Mandatory candidate evaluation

For every candidate that could materially affect implementation, record:

- Project name, repository, upstream URL, version/commit/tag and date reviewed.
- Exact capability being considered and scope of reuse.
- Source code inspected (not README-only evaluation).
- License and obligations for commercial use, modification, distribution and attribution.
- Maintenance evidence: recent releases/commits, maintainers, issue/PR health, release practices.
- Security: advisories, vulnerable dependencies, security process, attack surface, suspicious or unsafe code.
- Quality: test suite, CI, coverage limitations, error handling, architecture and documentation.
- Dependency footprint and transitive dependency risks.
- Compatibility with Globe runtimes, deployment constraints and existing architecture.
- Integration cost, performance and operational implications.
- Data ownership, identity, tenant, permission and privacy implications.
- Upstream updateability and whether local modifications would create a hard-to-maintain fork.
- Decision, rationale, known limitations, validation plan and maintenance ownership.

Stars, screenshots, README claims or popularity alone are not sufficient evidence.

## 5. Reuse decision classifications

Each reviewed candidate must be classified:

- **A — Direct reuse:** use a package, official module or isolated component with minimal configuration and no core fork.
- **B — Adapted reuse:** integrate through a limited adapter or boundary layer, with documented changes and upgrade path.
- **C — Architectural reference only:** study workflow, data model, algorithms, design or security controls; do not import code.
- **D — Reject:** unacceptable license, security, maintenance, compatibility, cost, architectural or operational risk.

The reuse ledger must include rejected candidates when they materially informed a decision, especially for security-sensitive or foundational modules.

## 6. Initial discovery shortlist (not approved dependencies)

This shortlist is an investigation starting point, not an adoption decision:

| Candidate | Investigation focus | Preliminary classification |
|---|---|---|
| F-Droid / fdroidserver / fdroiddata | Repository metadata, indexing, build/signing/provenance, release integrity and distribution | C; investigate isolated components before any B |
| App Fair | Independent build, package verification, signing and publishing workflow | C; assess specific components |
| Fenfa | Upload, versioning, distribution pages, download and install flow | B/C, subject to environment and security review |
| Open VSX | Registry metadata, versioning, publication controls and ecosystem governance | C |
| GitLab | CI, artifacts, workflow, audit and release automation | C; no wholesale platform adoption |
| OpenProject | Workflow, approvals, state and activity tracking | C |
| Payload official plugins/ecosystem | Admin/content/search/workflow/notifications/analytics and other compatible capabilities | A/B only after fit and source review |
| Typesense / Payload integration | Search indexing, filters, ranking and search performance | B/C; only if PostgreSQL/Payload baseline is insufficient |
| Expo official ecosystem | App framework, SDK, router, build, update and test capabilities | A/B, favor official maintained packages |
| Mature file-processing/scanning solutions | Quarantine, archive safety, validation, scan orchestration and failure handling | B/C; for Globe Play V1 prefer external commercial scan APIs called by the existing Worker; no standalone VPS/self-hosted scanner |
| VirusTotal, Koodous, OPSWAT MetaDefender Cloud and equivalent provider APIs | Android/APK reputation, multi-engine malware verdicts and provider reports | C until current API, commercial rights, sample confidentiality, region, quotas, pricing, callback and size/streaming behavior are verified; never assume a provider can fetch an R2 URL |
| Mature testing libraries | Unit, integration, API, mobile/browser E2E, accessibility and CI | A/B where compatible |

Candidates must be re-evaluated at implementation time. Repository names or descriptions are not guarantees of current maintenance, security, licensing or compatibility.

## 7. Domain-specific reuse investigation

### 7.1 Marketplace catalogue and discovery
Investigate existing Globe catalog/listing code, Payload collections/hooks, locale support, PostgreSQL full-text search and index/projection approaches. Start with a simple measurable search solution; avoid a dedicated search cluster unless evidence supports it. Validate relevance, filtering, sorting, pagination, caching, privacy and latency.

### 7.2 Publisher identity and permissions
Reuse canonical identity and approved Better Auth integration; reuse existing organization, membership and role systems where present. Do not create a duplicate account system or modify Better Auth core. Verify object-level authorization, tenant boundaries, invitation, revocation, ownership transfer and privileged operations.

### 7.3 Submission and review workflow
Investigate existing state-machine, workflow and audit components. Review, publisher verification, listing, artifact security and release approval must have explicit, separate states, transition guards, reason codes, evidence and privilege boundaries. No generic workflow package may weaken domain-specific gates.

### 7.4 Upload, artifact and security
Investigate reusable upload libraries, object storage SDKs, provider APIs and package inspection tools. For Globe Play V1, the existing Globe Play Worker is the scan orchestrator and calls approved external commercial scanning APIs; do not add a separate VPS, self-hosted MobSF/ClamAV/YARA service, extra Worker or new infrastructure by default. Evaluate VirusTotal, Koodous, OPSWAT MetaDefender Cloud and alternatives from their current official API docs and contracts; verify commercial-use permission, privacy/sample sharing, retention/deletion, region, rate/size limits, cost, report access, callback/polling, streaming upload and whether private URL ingestion is explicitly supported. A GitHub project is not automatically a hosted API service. Do not use public/free tiers whose terms prohibit commercial use. Prefer SHA-256 report lookup before resubmission where legally and technically valid. Default to streaming the exact private R2 object to the provider; a short-lived, scoped URL may be used only when the provider documents private URL import. Never make quarantine public or leak permanent R2 URLs. Required controls include size limits, MIME/magic-byte validation, archive traversal/zip-bomb protections, checksum, metadata extraction, provider identity, per-provider timeout/retry/circuit breaker and fail-closed handling, exact object-version/SHA-256 binding, callback authentication/replay protection, normalized evidence, signer continuity/provenance, immutable approved artifacts, short-lived authorized downloads, revocation and cache invalidation. A scan verdict is evidence, not security or release approval. Never expose an unscanned/unapproved artifact. See `docs/contracts/GLOBE_PLAY_EXTERNAL_APK_SCAN_PROVIDER_CONTRACT.md`.

### 7.5 Release, distribution and rollback
Investigate F-Droid, App Fair and Fenfa components for isolated reuse or design reference. Validate artifact identity, approval, release tracks, staged rollout, pause/halt, withdrawal, rollback, version history, download authorization and incident/takedown propagation. Platform/legal distribution eligibility must be checked; do not promise unsupported iOS sideloading.

### 7.6 Reviews, library, reports and moderation
Investigate reusable moderation, anti-abuse, report queue and review components. Ensure rating/review eligibility, spam/manipulation detection, developer replies, user reports, moderation reason codes, appeals and aggregation rules. No reward for positive sentiment, ratings, clicks, downloads or unverified installs.

### 7.7 Admin, operations, support and notifications
Inspect Payload Admin and official/community plugins before building custom dashboards, notification pipelines, support workflows, logging or metrics. Admin permissions must be separated (support, reviewer, security, editorial and system roles); privileged actions require audit and appropriate approvals.

### 7.8 Analytics
Use versioned event schemas, outbox/deduplication where needed, bot filtering, privacy minimization and metric definitions. Distinguish impressions, clicks, download authorization, download start/completion and verified install. Do not fabricate or imply reliable install telemetry where it is unavailable.

### 7.9 Mobile UI and performance
Reuse Globe's existing UI foundation and compatible Expo components. Evaluate candidate UI kits against accessibility, license, maintenance, performance, platform behavior, localization, dependency footprint and design-system consistency. Do not wholesale replace the UI or introduce a second design system without approved rationale.

## 8. Custom development exception

Custom implementation is allowed only when documented evidence shows that reuse is unavailable, incompatible, unsafe, unlicensed, too costly, or unable to meet critical requirements.

The exception record must include:
1. Capability and requirements.
2. Candidates investigated and their decisions.
3. Why reuse is not suitable.
4. Custom design and boundary.
5. Security and failure-mode analysis.
6. Tests and acceptance criteria.
7. Maintenance owner and future migration/reuse strategy.

## 9. Twelve-round execution alignment

Retain the primary contract's 12 rounds. This table supplements each round with reuse and evidence expectations; it does not alter the primary contract scope or sequence.

| Round | Work package | Mature-code-first requirement | Exit evidence |
|---|---|---|---|
| R1 | Repository/contract/runtime audit and candidate discovery | Inventory existing modules, stack capabilities, dependencies and candidate projects; evaluate source, license, security and fit | Audit inventory, reuse ledger, gaps, risk and decision records; no implementation is inferred |
| R2 | Product/domain/technical architecture reconciliation | Reconcile approved contracts, official integrations and candidate boundaries; avoid duplicate systems | Consistent approved architecture, domain ownership, contract checks and decisions |
| R3 | Technical foundation | Reuse approved SDKs, validation, logging, testing, migration and observability; inspect resources read-only unless provisioning approved | Foundation design, migration/rollback rehearsal evidence, CI and isolation checks; no cloud action implied |
| R4 | User/developer identity and tenancy | Reuse canonical identity, existing organization/role capability and official auth integration | Tenant/permission negative tests, revocation and audit evidence |
| R5 | Marketplace core/catalog/search | Reuse catalog components, Payload features, search libraries only after fit review | Functional, search-quality, cache, localization, accessibility and performance evidence |
| R6 | Developer publishing/listing submission | Reuse Payload admin/forms/media validation and mature upload/metadata tools | Immutable submission snapshots, validation, media and authorization tests |
| R7 | Review, policy, trust and moderation | Reuse workflow/queue/audit components without bypassing review gates | State-transition, privilege separation, appeal, policy and audit tests |
| R8 | User library, ratings, reviews and reports | Reuse mature moderation and anti-abuse libraries where suitable | Eligibility, privacy, abuse, moderation and aggregation tests |
| R9 | Distribution, package security, release, update, rollback and takedown | Review F-Droid/App Fair/Fenfa and scanning components; use adapters and upstreamable integration | Quarantine/scanning/provenance, approved distribution, rollout, withdrawal, recovery and security tests |
| R10 | Operations, support, notifications and analytics | Reuse Payload/admin, notification, metrics, support and workflow modules where compatible | RBAC, operational metrics, notification, audit, support and incident drill evidence |
| R11 | Integrated testing and independent audit | Reuse mature test tooling; review both custom code and integrated upstream components | E2E, security, performance, accessibility, localization, privacy, recovery and defect closure evidence |
| R12 | Release readiness and V1 acceptance | Verify versions, provenance, licenses, operational tooling and rollback; no automatic production approval | Readiness evidence, signed acceptance and separately approved release/deployment |

Each round remains a cohesive, phase-sized deliverable. Avoid artificial micro-task fragmentation. A round must not be marked complete based on PR creation alone.

## 10. Engineering quality and testing gates

The actual CI and environment must be audited in R1; this contract does not claim that any gate already exists.

Required gate categories, adapted to the real repository:
- Formatting, lint, typecheck and build.
- Unit, integration and API contract tests.
- Database schema/migration validation and isolated rehearsal.
- Object-level authorization and tenant isolation negative tests.
- State-machine concurrency, idempotency and event replay tests.
- Dependency and vulnerability scanning, license review and provenance.
- Upload fuzzing, archive safety, MIME mismatch, scanner timeout/failure and quarantine-bypass tests.
- Signed URL expiry, revocation, throttling and cache invalidation.
- E2E workflows for consumer, publisher, reviewer, support and administrator.
- Performance measurements in a representative Staging environment.
- Accessibility, localization, privacy retention/export/deletion and backup/restore.
- Release pause/halt, rollback, withdrawal and incident drills.

Never delete or weaken tests solely to pass CI. If a gate is unavailable, report it as an unresolved gap rather than inventing a pass. High/critical risks must be resolved or explicitly accepted through a documented risk decision; acceptance is not equivalent to resolution.

## 11. Independent review and verification

For each cohesive round, separate responsibilities where practical:
- Implementer: deliver code and evidence.
- Independent auditor: inspect actual code, architecture, authorization, edge cases, dependencies and risks.
- Acceptance verifier: execute user workflows and tests independently.

AI role separation alone is not proof of independence. Reviewers must inspect source and test evidence rather than rely solely on implementer summaries. Findings must be tracked, fixed and retested.

## 12. PR, merge and post-merge rules

- Create PRs with the round, scope, reuse ledger, custom-development exceptions, tests, audit, risks and acceptance evidence.
- Do not merge any PR without explicit user authorization.
- Never merge another engineer's PR unless the user expressly authorizes that action.
- CI green is not equivalent to Staging verification, production deployment or product/legal acceptance.
- After merge (only when authorized), verify the merged commit, affected tests and runtime state as permitted; report each state separately.
- No deployment, production migration, DNS change, public storage exposure or production release without separate explicit approval.

## 13. Evidence and status reporting

Use precise status terms:
- **Implemented / partial / not implemented**
- **Tested / not tested / failed**
- **Audited / not audited**
- **PR opened / merged / not merged**
- **Staging verified / not verified**
- **Deployed / not deployed**
- **Accepted / not accepted**

Every round report must include:
- Scope and contract references.
- Existing code and reusable components inspected.
- Candidate reuse decisions with source and versions.
- Custom-development exceptions.
- Changed files and PR.
- Tests executed and exact outcomes.
- Independent audit findings and remediation.
- Residual risks, blocked items and evidence.
- Merge/deployment status, clearly separated.

Do not claim completion, test success, audit success, merge or deployment without evidence.

## 14. V1 scope and prohibited drift

Preserve primary contract P0/P1/P2 scope. V1 must not automatically expand into payment, subscriptions, payouts, ad network, BG incentives, token ledger or unrelated platform work. Any scope change must be proposed, impact-assessed and approved through the primary contract change process.

Prohibited without approval:
- Replacing Payload, Better Auth, Neon, Cloudflare Workers or Expo architecture.
- Modifying Payload or Better Auth core.
- Adding redundant auth, search, CMS, database, monitoring or infrastructure.
- Introducing a candidate dependency without source, license, security and compatibility review.
- Bulk copying or forking mature projects without an update strategy.
- Bypassing server-side authorization, moderation, package safety or release approval.
- Removing tests or faking test, audit or runtime evidence.
- Merging PRs or performing production actions without authorization.

## 15. Contract change and approval

This supplement is **proposed** until reviewed and approved. Its adoption requires:
- Consistency check against the primary implementation plan and all relevant contracts.
- Independent review for scope, architecture, security and acceptance conflicts.
- Explicit user approval and merge authorization.
- After merge, use this supplement as the reuse/governance reference while the primary implementation plan remains authoritative.

## 16. Definition of success

Globe Play V1 is not declared complete by the number of packages reused, lines of code reduced, PRs merged or screens created. Success requires a complete P0 business loop, secure and maintainable integration, verified tests, independent audit, documented residual risks, operational readiness and explicit launch approval under the primary contract.
