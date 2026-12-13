# Globe Play Round 10 — Security and Operations Execution Contract

**Status:** Authorized implementation baseline · Round 10  
**Parent:** `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md` Round 10  
**Decision authority:** Product owner authorized the implementation agent to resolve conservative V1 defaults and submit them with implementation PRs. This authorization does not authorize production deployment, shared Neon migrations, vendor purchases, enabling billable scanners, changing Production DNS/Workers/R2, or legal/compliance claims.

## 1. Objective and boundaries

Complete the Round 10 operating foundation on top of the existing Globe Play modular monolith, canonical BrightGlobe identity, staff RBAC/access-governance workflow, Staff Review Worker, and existing marketplace Workers.

Round 10 includes:
1. security threat controls and least-privilege operations;
2. privileged access, break-glass, and four-eyes governance;
3. tamper-evident staff audit and sensitive-evidence access history;
4. support case workflow;
5. privacy-minimized analytics event definitions, ingestion safety, and operational metrics;
6. notification reliability and preference enforcement where existing infrastructure supports it;
7. operational health, alert signals, and incident response;
8. backup/restore and recovery runbooks.

Do not create a second identity provider, parallel staff principal, duplicate queue/Worker, new database, or independent marketplace backend. Do not modify Payload CMS core, Better Auth core, canonical identity ownership, BG/BD ledgers, or unrelated Globe production services.

## 2. Conservative decisions made under owner authorization

### 2.1 Staff authority

- The canonical BrightGlobe staff principal and existing RBAC/access-governance are the only staff identity and authority source.
- A Better Auth session proves authentication only; every privileged operation must resolve active staff principal, current capability grant, session freshness, and object-level scope server-side.
- Staff capabilities are distinct from developer-organization membership and Payload editorial roles.
- Role assignment, privilege escalation, and access revocation use existing dual-control governance; no direct role mutation endpoint is introduced.
- Assignment/claim never implies decision authority.
- Support agents are read-minimum and cannot approve listings, artifacts, releases, change trust state, or inspect restricted security evidence by default.
- Listing approval, artifact security review, release approval, distribution revocation, support, audit export, and system administration remain distinct capabilities.
- High-risk actions require action-bound step-up where supported and separate second-person approval where four-eyes applies. One person's MFA does not satisfy dual control.
- Break-glass is disabled by default unless a pre-existing approved mechanism is available. If implemented, it must have a bounded TTL, mandatory reason and incident reference, restricted capability scope, notification, automatic expiry, and retrospective independent review. No permanent emergency role.

### 2.2 Audit

- Append-only audit events record actor principal, effective capability, action, target type/ID, request/correlation ID, outcome, reason code, timestamp, and a minimal before/after digest where needed.
- Never log access tokens, credentials, full private evidence, identity documents, raw APK contents, or unrestricted personal data.
- Audit reads and exports are themselves audited.
- Audit integrity must be verifiable (stable canonical serialization plus hash chaining or an equivalent repository-approved tamper-evident mechanism); do not claim WORM immutability unless storage enforces it.
- Application-level append-only behavior is not a substitute for privileged database/storage controls. Database grants and triggers must deny ordinary UPDATE/DELETE where supported.
- The existing `public.staff_audit_events` table is the canonical log. New events use an HMAC-SHA-256 chain with stable canonical JSON, monotonic sequence, previous-event hash, event hash and key ID. A transaction-scoped advisory lock serializes writers across Worker isolates.
- Every new insert must carry valid chain fields; a database insert trigger rejects unchained new records. The existing append-only UPDATE/DELETE trigger remains in force.
- HMAC key material is held only in Worker secrets. Both the main `globe` Worker and `globe-play-staff-review` Worker use the same versioned keyring. Rotation retains historical keys for verification; no key material is committed.
- Staff access governance, treasury recovery, support mutations, restricted evidence access, and audit-read/verification events use the shared chained writer. Business mutation and audit append share one transaction.
- Verification is bounded to 10,000 chained events per online request. Legacy rows predating the chain remain visible as `legacyUnchainedEvents` and are explicitly excluded from the verified count.
- A database-only HMAC chain does not detect truncation of the entire tail if a privileged database operator can delete rows. External signed checkpoints or immutable off-database retention remain required before stronger tamper-evidence/retention claims. Do not call this WORM.
- This tranche chains staff access governance, treasury recovery, support mutations and restricted support access, listing review claims/findings/change requests/decisions, listing appeal and report actions, review moderation/appeals/enforcement, publisher-response decisions, restricted evidence access, audit-read/verification events, and (in Round 10 PR #172) incident create/update/resolve/close actions. Distribution changes remain OPEN for HMAC-chain integration. Incident HMAC integration is implemented on the PR branch but remains subject to exact-head CI and Staging verification.

### 2.3 Support cases

- Support cases use a dedicated typed domain model or extend an existing canonical case model; do not create a competing moderation case system.
- Minimum fields: case ID, requester reference, tenant/app reference where relevant, category, priority, status, created/updated timestamps, assigned team/agent, SLA due time, version, and privacy classification.
- Messages/notes are separated into requester-visible replies and staff-only notes. Attachments are private, bounded, content-validated, and access logged.
- Mutations use expected-version checks and idempotency keys. Assignment, status, priority, escalation, and response history are auditable.
- Support cannot mutate review, artifact, release, publisher verification, or staff authority state. Sensitive account/security changes route to existing authorized workflows.
- User-facing responses must not disclose internal risk signals or restricted evidence.

### 2.4 Analytics and privacy

- Define versioned, validated events and metric formulas before exposing dashboards.
- Keep impressions, detail views, clicks, download authorization, download completion, and verified installs distinct.
- Never infer an install from a click, redirect, download authorization, or download completion.
- Use transactional outbox for business-critical events and idempotent bounded consumers where the existing Queue topology supports them. Do not add a Queue/Worker solely for analytics without an approved architecture amendment.
- Event ingestion validates schema version, event name, payload size, timestamp bounds, tenant/app ownership, and event ID; deduplicate by stable event ID.
- Initial implementation adds the authenticated `/api/v1/play/analytics/events` endpoint, a 1–50 event bounded batch, UUID-based conflict-safe deduplication, server-assigned canonical identity/receipt time/bot classification, and app/app-version relationship checks. Client ingestion accepts only observable UI events (impression, detail view, search, result click, outbound-store click). Bookmarks, follows, download lifecycle, verified installs, reviews, reports and releases must be emitted by trusted server-side domain workflows; the client cannot inflate those metrics. Round 10's trusted-producer tranche now writes bookmark, developer-follow, review-submission and listing-report events inside the existing source transactions. Duplicate bookmark/follow attempts and idempotent report replays do not create duplicate analytics rows. Download lifecycle, verified installs and release publication remain OPEN until their trusted distribution/release state machines are integrated.
- Event rows are stored in `marketplace.marketplace_analytics_events`; the additive SQL is draft-only at `backend/drizzle-drafts/0043_marketplace_analytics_events.sql`. The endpoint is private no-store and its OpenAPI and route-policy entries are updated in the same change.
- Collect no precise location, raw IP in analytics, persistent device fingerprint, or unnecessary user attributes. Security telemetry may retain limited IP/network indicators only under a separately documented short retention and access policy.
- Apply coarse geography, minimum cohort thresholds, tenant isolation, retention/deletion policy, bot filtering, and export permission checks.
- Proposed online raw-event retention is 90 days from server receipt time. The existing private Worker's daily 03:00 UTC cleanup is bounded to 10 × 1,000 rows, ordered by received_at. `ANALYTICS_RETENTION_ENABLED` defaults false in base and Staging configuration and must remain disabled until the draft analytics migration, narrowly scoped database delete/retention permission, and an authorized Staging rehearsal are completed. This does not prove deletion from Neon PITR/backups or external archives.
- Dashboards must label estimated, observed, and verified metrics accurately. Unknown external store installs remain unknown.

### 2.5 Notifications

- Reuse the existing canonical identity, marketplace PostgreSQL schema, private Marketplace Worker five-minute scheduled trigger, and existing Resend credentials already used for developer invitation mail. Do not add a Queue, Worker, database, notification vendor, or provider dependency.
- Mature-code evaluation: Novu's maintained self-hosted implementation was reviewed. Its community deployment requires MongoDB, Redis, and separate API, Worker, WebSocket and Dashboard services ([official compose](https://github.com/novuhq/novu/blob/next/docker/community/docker-compose.yml)); that topology violates this round's no-new-database/queue/Worker boundary. Do not import or deploy it in this architecture.
- Persist the in-app inbox and email delivery state transactionally with the originating domain action. Notification idempotency keys are unique in PostgreSQL; provider sends use Resend's idempotency header ([Resend idempotency design](https://resend.com/blog/engineering-idempotency-keys)).
- Domain producers include requester-visible support responses, final listing-review decisions, final listing-appeal decisions, listing changes-requested outcomes, and publisher responses after staff moderation approves a new revision for public publication. The publisher-response producer notifies the canonical review author in the same transaction as the response/revision publication, public review projection and shared HMAC audit append; it uses a per-response-revision idempotency key and a safe summary without copying the publisher's response body. These support/review producers write the inbox record in the same transaction as the source mutation and shared HMAC audit append, use the canonical recipient from the locked domain record, and use a stable event idempotency key. Review messages are server-authored and do not expose staff notes or restricted evidence. A separate account-security producer covers user-initiated revocation of one or more other Better Auth sessions through the existing `/me/sessions` routes: session deletion and the mandatory canonical-user inbox notification share one PostgreSQL transaction, with a stable SHA-256-derived idempotency key and no session identifiers in notification content; this route does not append a staff HMAC audit event. These producers do not imply that the entire account/security, policy, or app-update notification catalog is live.
- In-app notifications are always available. Optional email is opt-in and disabled by default; immediate, daily, and weekly UTC delivery windows are supported. Mandatory security/account notices bypass optional email preferences and are never downgraded by this preference API.
- Use bounded delivery batches, atomic leases, a maximum of eight attempts, exponential retry backoff capped at one hour, explicit dead-letter state, and provider-submitted state. Submitted means the provider accepted the request, not that the recipient mailbox confirmed delivery.
- Render only safe, server-authored notification summaries with escaped HTML and validated same-origin relative links. Never place secrets, private moderation evidence, requester message contents from restricted cases, or sensitive security findings in email payloads.
- NOTIFICATION_DISPATCH_ENABLED remains false in base and Staging configuration until a separately approved Staging send rehearsal. No production dispatch is enabled by this implementation.

- This session-revocation producer is intentionally limited to the existing explicit session-management actions. Password reset, password/email/phone changes, two-factor enrollment/removal, suspicious-login detection and other Better Auth lifecycle events remain OPEN: do not add Better Auth core hooks or infer events from read-only session state. They require a separately reviewed integration boundary that preserves the Better Auth core constraint and transactional delivery semantics.

### Private developer analytics dashboard

The developer console includes a private, noindex `/organizations/{developerId}/analytics` page using the existing private aggregate analytics API. It supports UTC date filtering up to 90 days, an optional tenant-owned app filter, eight observed/download/verified metrics, and daily aggregates. Only active owner/admin/analyst memberships are authorized by the server-side analytics service. The UI renders cohort-suppressed `null` separately from a true zero and explicitly states that download completion is not a verified install. The API and page are registered as authenticated private-no-store routes. Aggregate-only CSV export is implemented from the same authorized dashboard data, preserves suppressed/uninstrumented markers, escapes spreadsheet formulas and excludes user/session identifiers. The staff-wide platform dashboard and separate CSV export are implemented behind the existing analytics read/export permissions; permission records are registered in draft 0043 but intentionally unassigned, so actual staff access remains BLOCKED pending access-governance approval. Since trusted download authorization/start/completion, verified-install and release event producers are not integrated, those metric cards explicitly show not instrumented rather than a false zero; the producers remain OPEN.

### Private notification inbox UI

The Globe Play web account surface consumes the existing authenticated notification APIs at `/[locale]/notifications` for both supported locales (`en`, `zh-CN`). The page is dynamic and noindex, uses the existing Better Auth client session and `playUserApi`, displays the canonical user's private inbox and unread count, supports marking only owned notifications as read, and exposes only optional-email preferences (enabled/disabled and immediate/daily/weekly frequency). Required account/security notices are clearly described as non-disableable. Requests are no-store; stale responses are ignored after account switches. This UI does not enable provider dispatch or change server-side notification classification, authorization or delivery rules.

## 2.6 Incidents and recovery

- Severity levels have explicit impact criteria, accountable incident commander, escalation contacts, containment steps, evidence preservation, communication approval, recovery verification, and post-incident review.
- Minimum playbooks: malicious artifact/publication, signer change, compromised publisher/staff account, unauthorized privileged action, private evidence exposure, data/privacy incident, abusive review/report campaign, distribution outage, provider outage/cost runaway, and erroneous takedown/restoration.
- Backup/restore documentation must identify data ownership, backup cadence/retention as configured, RPO/RTO targets as proposed targets (not guarantees), restore order, integrity checks, and a Staging-only rehearsal.
- No backup, retention, alerting, or restore capability may be claimed as operational until configuration and a successful drill are evidenced.

**Round 10 implementation evidence (partial):**
- Staff-only incident command API and operational health endpoint are implemented on the existing Staff Review Worker. Incident mutations require the incident-manage permission, fresh session-bound step-up, optimistic version checks, idempotency and HMAC audit-chain append in the same transaction. Incident events are append-only at the database layer.
- Incident response and backup/restore runbooks are drafted under `docs/runbooks/`. The health endpoint currently aggregates open incident severity, support backlog and notification dead-letter counts.
- Neon PITR/backup retention, R2 protection, approved RPO/RTO values, full scenario-specific playbooks and a Staging restore/tabletop rehearsal remain unverified or blocked. The analytics online-table cleanup code is present but its feature flag remains false; no deletion has been activated. This PR does not claim backup or recovery readiness.

## 3. Security invariants

1. Deny by default; server-side authorization on every request and object.
2. Tenant isolation is checked in the database transaction for every tenant-scoped read/write.
3. Staff actions are capability-specific and conflict-of-interest checked.
4. No self-review, no reviewer self-approval, and no scanner authority to approve.
5. Expected-state/version checks prevent stale or replayed workflow transitions.
6. Idempotency is mandatory for externally retried mutations and event consumption.
7. Rate limits and abuse controls are layered; CAPTCHA/Turnstile never replaces authorization.
8. Restricted evidence is never returned by generic list/detail APIs.
9. Private/authenticated/support/analytics data is never placed in shared public cache.
10. Secrets and sensitive payloads are excluded from logs and error responses.
11. Security controls fail closed when identity, permission, audit, or required evidence dependencies are unavailable.
12. No billable external service is enabled by default.

## 4. Data and API design constraints

- First inspect and reuse existing schema, audit event, case, notification, outbox, Queue, staff API and Worker modules.
- Prefer additive, backwards-compatible schema changes with explicit ownership, FK integrity, tenant scoping, indexes for queue/SLA access, and least-privilege DB grants.
- Do not add tables when an existing model can satisfy the use case without mixing incompatible lifecycle or privacy boundaries.
- Every API has an explicit actor/capability matrix, request/response schema, error envelope, rate limit, idempotency behavior, audit policy, and cache policy.
- OpenAPI and route-policy manifests are updated in the same change for every changed/new route.
- New user-facing strings use the existing localization mechanism; do not hardcode UI copy.
- Public SEO routes and public projections are out of scope unless explicitly required; private staff/support/analytics endpoints are always no-store/noindex.

## 5. Implementation sequence within Round 10

Deliver one coherent, reviewable round rather than artificial micro-PRs:
1. inventory existing modules and map each requirement to reuse/extend/defer;
2. resolve the minimum role/capability and support-case contract details in this document;
3. implement missing audit, privileged access, support workflow and event safety on existing runtimes;
4. add operational health signals, incident/recovery runbooks, and notification reliability where supported;
5. add unit, PostgreSQL integration, API contract, authorization-negative, idempotency, privacy, retention and Worker dry-run tests;
6. update traceability register, route policy, implementation plan and operator documentation;
7. open one Round 10 PR, wait for all required checks, remediate failures, then merge only when required checks are green and repository policy permits.

Mature-code-first requirement: search for and evaluate maintained, license-compatible GitHub implementations before adding new libraries or bespoke subsystems. Reuse only components whose maintenance, security posture, license, runtime compatibility, data handling, and integration cost are evidenced. Do not import an entire admin/helpdesk/analytics platform when the existing modular monolith can implement the bounded workflow safely.
## 6. Explicit non-goals and approval boundaries

- No Production Worker/DNS/R2/Neon mutation or deployment.
- No shared Neon migration application. SQL migrations remain draft until a separately approved Staging rehearsal and migration authorization.
- No vendor contract, paid API, new paid Cloudflare feature, external analytics processor, or new third-party notification provider without separate review.
- No activation of OPSWAT, VirusTotal, Ostorlab, or another scanner; preserve Round 9 disabled defaults and zero cost ceilings.
- No verified-install claims without trusted proof.
- No arbitrary support access to user accounts or private artifacts.
- No automated irreversible enforcement or account termination without explicit policy and appeal controls.
- No claim of compliance certification, WORM storage, guaranteed RPO/RTO, or legal approval without evidence.

## 7. Round 10 definition of done

Round 10 is complete only when:
- [ ] capability matrix and four-eyes rules are enforced server-side and negative-tested;
- [ ] privileged actions and sensitive evidence access have tamper-evident, access-controlled audit trails;
- [ ] support cases have complete lifecycle, assignment, SLA, private notes/replies, and permission boundaries;
- [ ] analytics events are versioned, validated, deduplicated, privacy-minimized, bot-filtered, and tenant-isolated;
- [ ] observed downloads and verified installs are not conflated;
- [ ] notifications honor preferences and have idempotent retry/failure visibility;
- [ ] security/operations health signals and incident playbooks are present;
- [ ] backup/restore process is documented and Staging rehearsal evidence exists, or the unverified portions are explicitly BLOCKED;
- [ ] route/API/OpenAPI/traceability docs and tests match implementation;
- [ ] required CI, migration validation on ephemeral PostgreSQL, Worker dry-runs and relevant E2E/authorization tests pass;
- [ ] all unresolved items have OPEN/IN_PROGRESS/BLOCKED status, owner and next action.

Passing a documentation-only change does not satisfy Round 10. Production deployment and shared Neon migration remain separately gated.


## Round 10 implementation evidence — PR #172 (2026-12-11)

**Branch evidence only; CI pending; not merged, deployed, or Staging-verified.**

- Added privileged incident APIs to the existing Staff Review Worker: operations health, bounded incident list, incident detail/timeline, create and update. Reads require `globe.play.incident.read`; mutations require `globe.play.incident.manage` and a fresh action-bound staff step-up grant.
- Incident mutations append the canonical HMAC staff-audit event in the same database transaction as the incident and event records. Incident event rows are append-only at the PostgreSQL trigger layer. Optimistic version checks, idempotency fingerprint checks, active commander validation and forward-only lifecycle transitions are implemented.
- Operations health aggregates open incidents by severity, support backlog and overdue SLA cases, notification dead letters and expired processing leases. The Staff Review Worker already applies shared origin controls, IP rate limiting and private no-store headers.
- OpenAPI and route-policy manifest entries are updated. Lifecycle unit tests and SQL/schema assertions cover the new constraints.
- The draft migration registers the two incident permission definitions only. It does not assign either permission to a staff role or principal; any operational grant must go through the existing dual-control staff access-governance workflow.
- The incident runbook now includes the ten minimum scenario playbooks and role-based escalation ownership. The backup/restore runbook proposes Neon RPO ≤15 minutes and RTO ≤4 hours strictly as planning targets pending approval and capability verification; R2 recovery targets remain unassigned.
- **OPEN/BLOCKED:** distribution HMAC audit integration; verified escalation roster; Neon PITR/retention and R2 protection; approved RPO/RTO; Staging restore/tabletop rehearsal; service-specific alert thresholds and external monitoring integration; exact-head CI results and authorization/idempotency integration tests.
- No shared Neon migration, Staging migration/deploy, Production deployment, secret change, DNS change, R2 exposure or external provider activation was performed.


## Post-merge evidence reconciliation — PR #172 (2026-12-11)

The earlier branch-only status above is historical and is superseded by this exact-head result:

- PR #172 was squash-merged to `main` at `98734ace5f49bcde388969b4031e72bb8392b792` on 2026-12-11.
- Exact PR head: `b323ae200911d810f4500c72416363c61096eb81`.
- All six required checks passed on that exact head: backend CI (including PostgreSQL migration validation, unit/integration tests, Drizzle draft generation, OpenAPI validation and three Worker dry-runs), contract/route-policy guard, public API validation, developer portal build/browser parity, staff console build/browser tests, and backend validation.
- This proves merged source and automated CI only. It does not prove Staging or Production readiness, migration application to shared Neon, Worker deployment, secret provisioning, R2 protection, alerting, or recovery capability.
- Incident create/update mutations now use the shared HMAC staff-audit chain in the same transaction. Incident event rows are database-enforced append-only.
- Still OPEN/BLOCKED: distribution state transitions do not yet use the HMAC staff-audit chain; external signed checkpoints/off-database immutable retention; Neon PITR/retention and R2 protection verification; approved escalation roster and alert thresholds; approved/measured RPO/RTO and Staging restore/tabletop rehearsal; key provisioning/rotation and Staging audit-chain rehearsal; and any owner-dependent privilege assignments.
- Distribution audit integration must be completed with the actual Round 9 release/distribution state machine, not simulated against artifact-upload intake. Round 9 remains NOT ACCEPTED; do not create a parallel distribution workflow in Round 10.

**Round 10 status: implementation tranche merged; overall round remains IN_PROGRESS / NOT ACCEPTED until remaining code, Staging and owner gates are evidenced.**

## Notification source-boundary audit — 2026-12-11

A source inspection of the current `main` tree confirms the remaining notification catalog must stay conservative:

- `backend/src/auth.ts` configures Better Auth email/password reset and verification delivery callbacks, the optional phone-number plugin (`SMS_ENABLED`), and the two-factor plugin. It does not configure Better Auth endpoint hooks or database hooks, and these outbound delivery callbacks are not successful password/email/phone/2FA lifecycle events. Do not treat a reset-email request or OTP send as proof that a credential or factor changed.
- Better Auth's documented database `after` hooks run after the database transaction commits; endpoint `after` hooks run after endpoint execution. They therefore do not provide the same transaction handle needed by `createMarketplaceNotificationInTransaction`. A post-commit best-effort callback is not an atomic producer and is not sufficient to close this contract gate. Any future adapter-boundary design must prove event coverage, idempotency, failure/retry behavior and transaction semantics without modifying Better Auth core.
- `backend/src/services/marketplace-artifacts.ts` creates app versions in `draft` and records `app.version.created`; upload completion records `artifact.upload.quarantined` and emits only `artifact.upload.quarantined.v1` to the existing outbox. `backend/src/marketplace/developer-artifact-routes.ts` explicitly reports `distributionEligible: false` after quarantine. These are not release publication or distribution activation events.
- `distributionSources` exists as a schema model, but the current `backend/src` tree has no release/distribution transition service or route. The outbox allowlist contains no release-published/distribution-activated event. Do not send app-update notifications from version creation, upload, quarantine or scan intake.
- The current backend source tree has no policy-version lifecycle producer or corresponding policy-change outbox event. Do not fabricate affected recipients or infer policy notices from static contract edits.

**Disposition:** password reset/change, email/phone change, two-factor lifecycle, suspicious-login, policy-change and app-update notification producers remain **OPEN / BLOCKED ON REAL EVENT SOURCE AND APPROVED TRANSACTIONAL INTEGRATION**. No code was added for these unsupported events. This source audit does not change the already implemented session-revocation producer, notification dispatch default, or Staging/Production approval boundaries.

### Publisher-response notification implementation evidence — PR #179 branch

The current implementation adds an optional `review.publisher_response.published` in-app notification only when `decidePublisherResponse` approves a pending response revision. It targets the locked review's canonical author, writes through the existing `createMarketplaceNotificationInTransaction` helper, and shares the same PostgreSQL transaction as the response state transition, review projection update and staff HMAC audit append. Each approved response revision has a distinct stable key; concurrent/replayed approvals cannot duplicate it. Rejected revisions do not notify. Notification content is server-authored and does not include the publisher response body. Optional email remains subject to the existing opt-in preference and disabled dispatch gate.

## Neon recovery capability evidence — read-only observation (2026-12-11)

The connected Neon account currently exposes one project. Its project metadata reports the Free plan and `history_retention_seconds=21600` (6 hours). Official Neon documentation confirms that Free plans are capped at a 6-hour history window; this is the configured PITR/Time Travel history horizon, not an RPO guarantee. The project contains a default root branch named `production` and a child branch named `staging`; both branch records were `current_state=archived` and `protected=false` at observation time. Neon documents automatic archival of idle branches and automatic unarchive on first access; archived does not mean deleted. Branch protection is a paid-plan feature and is unavailable on the current Free plan.

The project ID is `plain-queen-39689119`. Its association with this repository is inferred from the branch names (`production`, `staging`, `bg-blockchain-validation`) and is **not yet confirmed against the repository's active environment binding**. Do not treat this as definitive environment mapping until the owner confirms it. No branch was queried, unarchived, awakened or modified; no PITR restore, plan change or protection change was performed.

**Disposition:** observed six-hour history setting is **VERIFIED_METADATA_ONLY**; 15-minute RPO and 4-hour RTO remain **OPEN / NOT DEMONSTRATED**; production/staging branch protection remains **BLOCKED_BY_FREE_PLAN / OWNER_DECISION_REQUIRED**; Staging restore/tabletop rehearsal remains **BLOCKED / NOT PERFORMED**. R2 protection/versioning/retention remains unverified. This observation does not authorize project changes, plan upgrades, branch unarchive, restore or deployment.

## Cloudflare R2 and Worker activation evidence — read-only observation (2026-12-11)

The connected Cloudflare account lists only four R2 buckets: `fanshut`, `globe`, `luckread-w01-assets-placeholder`, and `openthem`. The four bucket names declared by `backend/wrangler.marketplace.jsonc` for Globe Play artifact quarantine and previews are absent: `globe-play-artifacts-quarantine`, `globe-play-artifacts-quarantine-preview`, `globe-play-artifacts-quarantine-staging`, and `globe-play-artifacts-quarantine-staging-preview`. The existing `globe` bucket is associated with the active `static.openthem.com` custom domain, has no R2 bucket-lock rules, and has only a 7-day incomplete multipart abort plus a 30-day `tombstone/` purge lifecycle. It is not the Globe Play artifact bucket and must not be repurposed.

Cloudflare's current Worker inventory marks `globe-play`, `globe-play-staging`, `globe-play-private`, and `globe-play-private-staging` with `provisioned-not-activated` tags. The top-level script list has empty `deployment_id` fields, while the deployments API lists one upload-triggered percentage deployment (one version) for each. Their current script settings report no bindings and the script inventory reports no configured routes. This is uploaded Worker version metadata, not an activated/routable service or a verified R2 connection.

**Disposition:** Globe Play R2 artifact storage/protection is **BLOCKED / NOT PROVISIONED**; no matching bucket, lock/retention evidence or active Worker binding exists in the inspected account. Staging/Production Worker activation remains **NOT VERIFIED**. Do not substitute the existing `globe` bucket, create buckets, change bindings, activate scripts, or expose objects without a separately approved environment/resource plan. No R2 or Worker configuration was changed during this read-only inspection.

## Cloudflare incident alerting evidence — read-only observation (2026-12-11)

The connected Cloudflare account currently has two enabled default notification policies only: an image-resizing notification and a billing-budget alert. It has no configured webhook destination, no PagerDuty service, and no alert history. Email and webhook delivery mechanisms are eligible/ready, but the existing email destination is attached only to generic defaults; it is not a verified Globe Play on-call or escalation roster. No application-specific Worker error, R2 storage, artifact quarantine, Neon recovery or incident-severity thresholds are configured.

**Disposition:** incident escalation roster, severity thresholds, alert policy routing and test delivery remain **OPEN / OWNER DECISION REQUIRED**. The owner must approve named on-call contacts, threshold values, quiet-hours/acknowledgement expectations and delivery channels before any policy or test notification is created. No alert policy, destination or notification was changed or sent during this inspection.

## Round 9 release-lifecycle integration dependency — source audit (2026-12-11)

The current `main` branch does not contain `backend/src/services/marketplace-releases.ts`, `backend/src/services/marketplace-artifact-promotion.ts`, `backend/src/marketplace-public-worker.ts`, `backend/wrangler.marketplace-public.jsonc`, or the `0048_marketplace_artifact_security_and_releases.sql` draft. A candidate branch named `round-9-artifact-security-release` contains these files and a 73-commit release/security implementation, but GitHub reports it as 73 commits ahead and 35 commits behind current `main`; it has no associated open PR. This branch is not an accepted or integrated release state machine.

The candidate branch's public/staff Worker configs also reference R2 artifact buckets that are absent from the connected Cloudflare account, and the corresponding Globe Play Worker scripts are currently provisioned-not-activated with no bindings. Therefore, do not connect app-update notifications to version creation, upload, quarantine, or this unintegrated branch. Preserve the candidate as a **MATURE REUSE CANDIDATE / NOT BASELINED**; any future integration requires a deliberate rebase against current `main`, full contract/schema/security review, exact-head CI, and separately approved resource provisioning/deployment. Do not cherry-pick the entire diverged branch or rebuild its lifecycle from scratch without first evaluating its reusable code.

**Disposition:** Round 9 release/distribution lifecycle remains **OPEN / NOT ACCEPTED**. App-update notification producer remains **BLOCKED ON MAINLINE RELEASE STATE MACHINE**. This source audit does not change Round 10 notification behavior or authorize a release deployment.

## Round 10 analytics bot-classification hardening — PR #191 merged evidence

The analytics ingestion path now derives a coarse bot classification from the transient request User-Agent header instead of trusting the client event payload. Known search/social crawlers are classified as bot; common command-line/headless automation clients are classified as suspected; ordinary browser signatures are human; missing headers remain unknown. The raw header is not persisted. Primary metric classification excludes both bot and suspected events, while unknown events remain separately identifiable and are not treated as verified installs. This is a low-cost heuristic, not a fraud detector or proof of human identity; it can be evaded or produce false positives and must not be used for authorization, enforcement or user-level risk decisions. Unit tests cover the classifier, metric exclusion and server ownership of the classification.

PR #191 was merged as 66bacf9782688c2ff076764e35d16bfd5891a938. Its exact-head checks and post-merge main push checks passed. Advanced bot detection, retention, aggregate reconciliation and dashboards remain separate open Phase 6 work.

## Round 10 current acceptance register — 2026-12-11

**Overall status: IN_PROGRESS / NOT ACCEPTED.** Code PRs are merged and their exact-head CI passed; this is not Staging or Production acceptance.

### Implemented on main; automated checks passed

- Staff capability/RBAC, step-up and four-eyes enforcement, including negative-path coverage.
- HMAC-chained staff audit writer, append-only event enforcement, audit read/verification and transactional audit coverage for the implemented staff workflows.
- Staff incident command API, health signals and incident/recovery runbooks.
- Support case lifecycle, requester-visible replies, staff-only notes, assignment/SLA/escalation and access controls.
- Privacy-minimized analytics event ingestion, validation, deduplication and bounded batch handling; basic server-side User-Agent bot classification and exclusion of known/suspected automation from primary metric counts (PR #191 merged; exact-head and post-merge CI passed).
- Developer analytics API/dashboard, minimum-cohort suppression, staff-wide aggregate dashboard and CSV export, HMAC access auditing, and canonical staff-principal query throttling (PRs #201, #202, #207, #208 and #210 merged; exact-head and post-merge CI passed). Staff analytics permissions remain unassigned; principal throttling is defense-in-depth, not complete differencing protection.
- Incident route RBAC/step-up authorization coverage, including missing-permission and missing-step-up denial plus invalid, wrong-session, wrong-operation and consumed-grant replay rejection; one valid grant creates exactly one incident and HMAC audit event (PRs #212 and #214 merged; exact-head and post-merge CI passed).
- Notification persistence, preference enforcement, idempotency/retry/dead-letter handling, the implemented support/listing/appeal/publisher-response/session-revocation producers, and the private localized notification inbox UI.
- Route/OpenAPI/policy documentation and required CI, ephemeral PostgreSQL validation, Worker dry-runs and relevant E2E tests for merged changes.

### Open / blocked gates and accountable owner roles

| Status | Work item | Accountable owner role (individual not yet assigned) | Next action |
|---|---|---|---|
| BLOCKED | Password reset/change, email/phone change, 2FA lifecycle and suspicious-login notifications | Identity/Auth owner | Approve a Better Auth integration boundary that proves source-event coverage, atomicity, retry and idempotency without modifying Better Auth core. |
| BLOCKED | Policy-version change notifications | Product/policy owner | Define a versioned policy lifecycle, effective time, affected-recipient resolution and transactional event/outbox source. |
| BLOCKED | App-update notifications | Marketplace release owner | Rebaseline and review the unintegrated Round 9 release branch against current main; merge and verify a real release/distribution state machine before emitting publication events. |
| BLOCKED | External signed audit checkpoints / immutable off-database retention | Security + database/storage owners | Select and approve checkpoint signing-key custody, external retention target and truncation-detection rehearsal. |
| BLOCKED | Neon restore capability and RPO/RTO | Database owner | Confirm the repository-to-Neon project binding, approve retention/plan decision and RPO/RTO, then perform an authorized Staging PITR restore/tabletop. |
| BLOCKED | Analytics raw-event retention activation | Database + Cloudflare Worker owners | Keep `ANALYTICS_RETENTION_ENABLED=false`; approve the draft 0043 migration, narrow delete/retention permission for the existing private Worker, and an authorized Staging retention rehearsal before enabling the daily 90-day cleanup. |
| BLOCKED | Staff platform analytics access | Staff access-governance owner | Approve a named least-privilege staff role assignment for `globe.play.analytics.read` and, separately, `globe.play.analytics.export`; draft 0043 intentionally creates permissions without assigning them. Export requires both read and export permissions. |
| OPEN | Analytics differencing-attack governance | Privacy + analytics owner | Review overlapping date/app filters and approve a formal query/privacy-budget policy. Five-user cohort suppression and staff-principal throttling are mitigations, not a complete defense. |
| BLOCKED | Globe Play R2 artifact storage and Worker bindings | Cloudflare resource owner | Approve the exact quarantine/approved bucket set, lifecycle/lock policy and Staging bindings; verify resources before Worker activation. |
| BLOCKED | Incident escalation roster and alert thresholds | Incident/on-call owner | Assign named on-call contacts and approve severity thresholds, acknowledgement/quiet-hours policy and delivery channels; then configure and test. |
| BLOCKED | Formal staff privilege assignments | Security/product owner | Approve individual staff principal grants through existing dual-control governance; catalog registration alone does not grant roles. |
| BLOCKED | Staging notification dispatch rehearsal | Release + messaging owners | After Staging resources/bindings are approved, run a controlled send to an approved test mailbox and verify opt-in, idempotency and failure handling. |

The owner roles above are not substitutes for named accountable individuals. Until those individuals are assigned and the listed gates are evidenced, the final definition-of-done item remains **OPEN** and Round 10 must not be marked CLOSED or ACCEPTED.

## Round 9 security/release rebaseline — new evidence (2026-12-11)

- The historical `round-9-artifact-security-release` branch is 73 commits ahead / 42 behind current main. Its `0048` schema draft is stale relative to current `0049` and `0050`; it is a source-reuse candidate only, not an accepted implementation.
- The mainline `0049_marketplace_artifact_security_release_gate.sql` was malformed (unterminated signer-fingerprint regex and duplicated/misaligned PL/pgSQL tail) and was not executed by Backend CI. This branch repairs it, adds assertions for signer continuity and post-promotion quarantine provenance, and extends Backend CI to execute the full `0041–0050` APK scan/security draft chain on disposable PostgreSQL. No shared Neon migration is performed.
- The current `backend/src/marketplace/apk-scan-poller.ts` explicitly records `signer_fingerprint_not_verified` and states that no production-grade APK signature verifier is approved. A syntactically valid 64-character fingerprint is not verified signer identity. Do not set `signerVerification.verified=true` or approve/activate/download any hosted artifact until a real verifier produces evidence bound to exact APK SHA-256 and the original quarantine object version.
- The historical release service has no shared HMAC audit-chain append for release mutations, no aggregate-version/expected-version concurrency, and incomplete scheduled/halted state transitions. Its public Worker does not enforce all app/publisher publication states, beta tester entitlement, or R2 custom metadata verification. It must not be ported wholesale.
- Promotion changes the artifact's current storage pointer to the approved copy; the 0049 scan gate must therefore resolve the original quarantine object version from immutable promotion provenance, not compare the scan receipt against the approved-copy pointer.

**Disposition:** release lifecycle integration remains **BLOCKED ON VERIFIED APK SIGNER IMPLEMENTATION + HMAC/CONCURRENCY/PUBLIC-DISTRIBUTION REWORK**. App-update notifications remain blocked until the accepted release activation transaction and product-approved recipient subscription model exist. No release dispatch, Staging/Production deployment, shared Neon migration or R2 provisioning is authorized.


### Mature APK signer verifier reuse candidate

Source-level reuse candidate: [`avast/apkverifier`](https://github.com/avast/apkverifier), a maintained Go APK signature verifier with v1/v2 verification, v3/v3.1 implementation, downgrade protection and v3 signing-lineage support. It is LGPL-3.0 and uses a seekable APK reader plus `apkparser`. This is not integrated or approved. License obligations, Android conformance vectors, hostile ZIP handling, Go/WASM runtime compatibility, Worker CPU/memory limits and bundle size must be evaluated before adoption. No unbounded APK buffering and no new Worker/VPS/provider dependency without a contract amendment. The release gate stays closed until a production-grade verifier is proven within the approved runtime boundary.

Cloudflare runtime check: official Workers docs state that Wasm is supported through precompiled modules, threading is unavailable, WASI remains experimental, isolate memory is 128 MB (shared by JS/Wasm), and the uncompressed Worker bundle cap is 64 MiB. Do not confuse the bundle-size cap with memory. A seekable R2 range-reader for `avast/apkverifier` may be evaluated, but no APK may be buffered wholesale; prove range request count, CPU, memory, bundle and hostile-archive behavior before approval.


## Signer evidence binding hardening — 2026-12-11

A clean provider verdict or 64-character signer fingerprint is not cryptographic APK signature verification. The poller must not mark a scan run clean unless a structured `signerVerification` object is verified and bound to the exact APK SHA-256, original quarantine storage-object version, artifact signer fingerprint and scan-run signer fingerprint. Required fields: `verified`, `verifierVersion`, `signatureScheme`, `signerFingerprint`, `artifactSha256`, `quarantineStorageObjectVersionId`, `evidenceSha256`, and valid `verifiedAt`. A claimed signer rotation additionally requires `proofOfRotationVerified=true` and a validated `signerLineage` containing the previous approved signer and current signer.

Signer continuity must compare against the latest previous artifact that is both `approval_status='approved'` and `scan_status='clean'`; rejected/pending uploads must not poison the publisher's signing lineage. The 0049 SQL gate, scan-run reconciliation trigger and application poller must enforce the same binding. Until the production-grade verifier is integrated, the result remains fail-closed/manual review; do not synthesize verified evidence.


The current gate accepts only APK Signature Schemes v1, v2, v3 and v3.1. APK Signature Scheme v4 is excluded until a verifier that validates its separate `.idsig` evidence is reviewed and integrated.



## APK signer verifier candidate audit — 2026-12-11

The private scanner already buffers APK bytes in a JavaScript ArrayBuffer up to 32 MiB. A Wasm verifier must reuse that buffer without an additional full APK copy where possible, and prove 128 MB isolate memory, 64 MiB uncompressed bundle, CPU and concurrency headroom.

Avast apkverifier is the primary POC candidate (mature AOSP apksig test coverage, v1/v2/v3/v3.1 and rotation lineage), but LGPL-3.0 needs legal review and source review found a v3 max-SDK comparison typo that must be patched. apksig-go is rejected for production due v2 public-key mismatch comparison, ignored v3 lineage decode errors/current-signer binding, incomplete v4 Merkle-root verification, missing committed APK fixtures and unbounded ZIP entry allocation. droidsaw-apk is a BSD-3-Clause research fallback with fuzz/Kani coverage but broad YARA-X dependencies, whole-APK memory use, RSA-only v1 and no demonstrated Worker Wasm build. Android's official apksig remains the test oracle.

Next step is an isolated Avast Wasm POC with a JS-backed bounded ReadSeeker, official AOSP fixture tests, patched max-SDK regression and measured memory/CPU/bundle size. No production integration, new Worker or v4 acceptance is authorized by this audit.


## Isolated Avast verifier Wasm POC — 2026-12-12

The experiment-only harness lives at `backend/tools/apk-verifier-poc/`. Its CI pins Avast source, applies the exact v3 max-SDK correction in a temporary checkout, runs upstream Android apksig fixtures, builds Go js/wasm and smoke-tests a v3 rotation APK from Node. The JS-backed ReadSeeker caps input at 32 MiB and copies only requested slices. Cloudflare workerd compatibility, full Worker bundle size, CPU, peak isolate memory, concurrency and malformed ZIP resource ceilings remain unverified. The POC is not a runtime dependency and cannot emit production signer evidence. LGPL legal review is required before any shipped use.


## Local workerd verifier experiment — PR #185 scope

The isolated verifier POC includes a local-only Wrangler/workerd fixture (PR #185 merged), not a deployed Worker. CI ran two overlapping client requests for the v3 rotation fixture and a generated 16 MiB v1-signed sample, recording startup time, verification duration, Wasm linear-memory allocation and full dry-run bundle size. The verifier is synchronous within one isolate; this does not prove parallel execution or sustained concurrency. Wasm linear memory excludes JS heap/request buffers and does not prove the 128 MB isolate limit; local timing is not production CPU evidence. No runtime integration, deployment or provider activation is included.


## Local workerd verifier evidence — PR #185 merged (2026-12-12)

PR #185 passed all four exact-head checks and ran the isolated Go/Wasm verifier in Wrangler local workerd. Two concurrent v3 rotation samples and a generated 16 MiB v1-signed APK passed. Observed local startup 20 ms, large APK verification 159 ms, Wasm linear memory 8 MiB and complete dry-run bundle 7,005,605 bytes. This does not measure total isolate memory or hosted Cloudflare CPU. Remain blocked on malformed/truncated and oversized-input tests, ZIP expanded-size/decompression-bomb ceilings, sustained load, hosted limits and LGPL-3.0 legal review; no production Worker integration or release evidence is authorized.


## POC ZIP archive metadata preflight

The isolated verifier POC now checks ZIP entry count and declared expanded sizes before calling Avast's signature verifier. Provisional experiment-only limits: 10,000 entries, 64 MiB per entry and 128 MiB total; encrypted and multi-disk archives are rejected. A ZIP64 entry-count scan precedes standard-library central-directory allocation. CI includes a 10,001-entry fixture and a small metadata-only ZIP declaring more than 128 MiB expanded content. This does not establish actual decompression-bomb safety, ZIP64 parser parity or approved Marketplace policy. Exact-head validation is pending; no production runtime dependency or release evidence is allowed.


## ZIP metadata preflight evidence — PR #189 merged

PR #189 (b71037ad06da483d672ae171239bbc2cbc6ebb16) passed the exact-head POC, Backend CI, Marketplace Contract Guard and backend validation checks. Local workerd rejected 10,001 entries and declared expanded size over 128 MiB before Avast verification. The 32 MiB streaming request-body ceiling, malformed/truncated APK rejection and valid-verification recovery tests also passed. Limits are experimental only; actual compressed expansion, ZIP64 edge cases, parser differential fuzzing, total isolate memory, hosted CPU and legal approval remain unverified.


## Compressed ZIP expansion evidence — PR #192 merged

PR #192 (81ca3e3e54c748047d8e3e0a48edcaa162302eac) passed the exact-head POC, Backend CI, Marketplace Contract Guard and backend validation checks. Local workerd verified a valid v1-signed APK with 64 MiB expanded payload from a 68,268-byte compressed APK in 431 ms; a two-entry APK with 128 MiB+ total declared expanded data was rejected before signature verification. This is a bounded fixture, not comprehensive decompression-bomb coverage or hosted resource evidence. ZIP64 adversarial cases, fuzzing, total isolate memory, hosted CPU and LGPL legal approval remain open.


## ZIP64 verification evidence — PR #193 merged

PR #193 (8eb9241e1fca9d0827f87156ffcd78d9e0c07338) passed the exact-head POC, Backend CI, Marketplace Contract Guard and backend validation checks. A ZIP64 v1 APK passed local workerd verification, while a ZIP64 10,001-entry archive was rejected by the POC count ceiling. This is a bounded compatibility check, not full adversarial ZIP64 validation. Parser fuzzing, total isolate memory, hosted CPU and LGPL legal approval remain outstanding.


## Native ZIP parser fuzz evidence — PR #196 merged

PR #196 (b0ca704c9ecd09303e7ea941ed7e53731827e25a) passed POC, Backend CI, Marketplace Contract Guard and backend validation. The shared Go ZIP preflight has native tests for classic ZIP, ZIP64, trailing data and multi-disk rejection; a 3-second fuzz smoke executed 137,694 cases and found 9 new interesting inputs without a crash. This is not exhaustive fuzzing or parser differential testing. Total isolate memory, hosted CPU and LGPL legal review remain open.


## Independent ZIP parser cross-check evidence — PR #199 merged

PR #199 (60e782acb5542b7b3b8070316263aed1940e3aad) passed the exact-head POC, Backend CI, Marketplace Contract Guard and backend validation checks. JDK 21 ZipFile agreed with Go preflight on valid classic/ZIP64/compressed fixtures and corresponding entry-count/expanded-size/invalid-offset rejection cases. JDK ZipFile accepted a crafted multi-disk ZIP64 fixture that Go preflight rejects; this known divergence is preserved as an explicit regression, not resolved by relaxing Go's stricter check. This is bounded cross-parser evidence only.


## Developer analytics minimum-cohort privacy hardening — PR #202 merged evidence

The private developer aggregate API now counts distinct non-null canonical users per event type for the requested total range and for each UTC daily bucket. Each bucket is disclosed only when at least five distinct signed-in canonical users contributed. A suppressed bucket is returned as `null`; an actual zero remains `0`. This prevents a single user or a very small signed-in cohort from being exposed through a low-volume event bucket. Anonymous-only events do not satisfy the minimum cohort. This is a conservative baseline, not a complete defense against differencing across overlapping date/app filters; query governance and further privacy review remain open. Duplicate query parameters are rejected to avoid ambiguous filter interpretation. PR #202 was merged as 0357eaaab111f99f0ded067f5f54cfd4b33d31b9; exact-head CI and post-merge main CI passed. No shared migration or environment change was performed.

## Round 10 analytics access-audit implementation — PR #208 merged (2026-12-12)

PR #208 was squash-merged to main as 3bf8f6e8583378e2bea2564f287bff6b9e8020b3 from exact head 72f06031f50f8c7e997a601ea8dab4a0b59a1862. Backend CI, Validate BrightGlobe backend and Globe Play Contract Guard passed on the exact head; the same three checks passed on the post-merge main push.

The staff-wide analytics read and CSV export endpoints now append globe.play.analytics.read and globe.play.analytics.export events to the existing HMAC staff-audit chain in the same database transaction as the aggregate query. Missing audit signing configuration returns 503 and withholds analytics data. Metadata is restricted to staff principal, action, UTC date range, aggregate scope and CSV format. No raw analytics rows, canonical user IDs or session IDs are included. PostgreSQL integration coverage verifies signed read/export events and fail-closed behavior. The test uses the shared integration-test HMAC key and an outer Drizzle transaction/savepoint so audit fixtures roll back without contaminating the append-only global test chain.

This closes automated implementation coverage for staff analytics access auditing only. It does not provision production HMAC keys, complete key rotation or Staging verification, add an external signed checkpoint, assign staff analytics permissions, or mitigate all analytics differencing attacks. No schema migration, new Worker, Queue, database, provider, shared Neon mutation or deployment was introduced.

Status: MERGED / EXACT-HEAD CI PASSED / POST-MERGE CI PASSED / STAGING_NOT_VERIFIED. Round 10 remains IN_PROGRESS / NOT ACCEPTED.

## Round 10 incident authorization and idempotency integration evidence — PR #209 merged (2026-12-12)

PR #209 was squash-merged to main as feec699582d65fde43cdf21b8f152e0462b7ad22 from exact head eab2a5da66be981556092cd8824048b457ce07de. Backend CI, Validate BrightGlobe backend and Globe Play Contract Guard passed on the exact head and on the post-merge main push.

PostgreSQL integration coverage now verifies incident create replay and idempotency-key payload conflict, update replay and payload conflict, optimistic version conflict, forward-only status transitions, and exactly one incident event/HMAC audit event per successful mutation. Route tests verify unauthenticated callers are denied access to operational health, incident list/detail, create and update endpoints. The integration fixture uses the shared integration-test audit key and an outer Drizzle transaction so append-only audit rows and test principals roll back.

This closes automated test coverage for the existing incident service and unauthenticated route boundary. It does not prove production staff permission grants, real step-up challenge acceptance, named commander/on-call coverage, alert delivery, audit key custody, restore RPO/RTO, or Staging tabletop/restore execution. No production environment or shared database was changed.

Status: MERGED / EXACT-HEAD CI PASSED / POST-MERGE CI PASSED / STAGING_NOT_VERIFIED. Round 10 remains IN_PROGRESS / NOT ACCEPTED.


## Round 10 staff analytics principal-level query throttling — implementation tranche

The staff-wide aggregate read and CSV export endpoints apply a second rate-limit key derived from the canonical active staff principal, in addition to the existing Staff Review Worker IP-level request limit. Both analytics endpoints share the principal key namespace. A denied query returns 429; an unavailable rate-limit binding returns 503 before aggregate data is read or exported. The implementation reuses the existing rate-limit binding and adds no service, Worker, database, table or migration.

This is defense-in-depth against high-volume query enumeration and overlapping-filter differencing attempts. It is not a complete differencing-attack defense: low-volume queries across time, roles or alternate authorized principals may still disclose inferences. Minimum-cohort suppression and separate governance remain required. Exact-head CI and PostgreSQL integration tests must verify read/export throttling and fail-closed behavior.

## Round 10 incident RBAC and Step-up route-gate evidence — PR #212 merged (2026-12-12)

PR #212 was squash-merged to main as 2d36c40e4db74f26a7b7589428e487342ce2b0de from exact head 0dc0fdec36137f79ddb8efd5cb6190efccba52a4. It replaced PR #211 after PR #210 advanced main. Backend CI, Validate BrightGlobe backend and Globe Play Contract Guard passed on the exact head and on the post-merge main push.

The incident PostgreSQL integration fixture now creates canonical staff principals, an active role, the registered globe.play.incident.manage permission and an active role assignment. Route requests prove that an active staff principal without the required permission is denied with STAFF_PERMISSION_REQUIRED, and a principal with the permission but without a fresh session-bound second-factor grant is denied with STAFF_STEP_UP_REQUIRED. Existing service integration coverage continues to verify idempotency, optimistic concurrency, forward-only transitions and signed audit append.

This closes automated coverage for missing-permission and missing-step-up denial paths. It does not demonstrate successful live TOTP enrollment/challenge, valid step-up grant consumption and replay rejection, production staff provisioning, or a Staging incident exercise. No production environment, shared database or schema was changed.

Status: MERGED / EXACT-HEAD CI PASSED / POST-MERGE CI PASSED / STAGING_NOT_VERIFIED. Round 10 remains IN_PROGRESS / NOT ACCEPTED.

## Round 10 acceptance register reconciliation — 2026-12-12

### Merged code evidence on main

- PR #191: server-owned coarse bot classification; exact-head and post-merge CI passed.
- PR #201: tenant-scoped private developer aggregate analytics API.
- PR #202: minimum distinct-user cohort suppression of five; exact-head and post-merge CI passed. This remains a baseline, not a complete differencing defense.
- PR #207: staff-wide aggregate analytics dashboard and separately gated CSV export.
- PR #208: HMAC audit events for successful staff analytics reads/exports; fail-closed when audit signing is unavailable.
- PR #209: incident create/update idempotency, version conflict, forward-only transition and signed-audit integration tests; unauthenticated route denial.
- PR #210: staff-principal analytics query throttling for reads and exports, reusing the existing rate-limit binding; 429 on quota denial and 503 on rate-limit dependency failure.
- PR #212: incident RBAC and missing-Step-up route-gate integration tests. A missing permission returns STAFF_PERMISSION_REQUIRED; an authorized principal without a fresh session-bound second-factor grant returns STAFF_STEP_UP_REQUIRED.

Exact-head required checks and post-merge main checks passed for the above latest PRs. These results prove source/automated test behavior only; they do not establish production or Staging operational readiness.

### Remaining owner and environment gates

- BLOCKED: assign named individuals for incident commander/on-call roster, severity thresholds, acknowledgement/quiet-hours and alert channels.
- BLOCKED: confirm Neon project/environment binding, approve retention/plan decision, RPO/RTO targets and perform an authorized Staging PITR restore/tabletop. Existing six-hour history metadata is not an RPO guarantee.
- BLOCKED: approve and rehearse R2 artifact bucket protection/bindings; do not repurpose the existing shared globe bucket.
- BLOCKED: approve the draft 0043 analytics migration, narrowly scoped retention DELETE privilege and Staging rehearsal; keep ANALYTICS_RETENTION_ENABLED=false.
- BLOCKED: approve named least-privilege staff assignments for analytics read and export; permission catalog registration is not a role grant.
- BLOCKED: provision/rotate staff audit HMAC keys, complete Staging verification and approve external signed checkpoints/off-database immutable retention.
- BLOCKED: perform a controlled Staging notification send rehearsal; keep NOTIFICATION_DISPATCH_ENABLED=false until approval.
- OPEN/BLOCKED: Better Auth password/email/phone/2FA lifecycle notifications, policy-version notices and app-update notices until real source events and atomic integration boundaries exist. Do not modify Better Auth core or infer lifecycle events.
- OPEN/BLOCKED: trusted download lifecycle, verified-install and release-published event producers; do not accept client-inflated metrics.
- OPEN/BLOCKED: full analytics differencing-attack governance, advanced bot/fraud detection, long-term aggregate reconciliation and retention/PITR deletion propagation.
- BLOCKED: Round 9 release/distribution state machine and its HMAC audit integration; do not create a parallel release workflow.

Round 10 remains IN_PROGRESS / NOT ACCEPTED. No shared Neon migration, production deployment, production secret change, DNS change, R2 provisioning, external provider activation, or staff role grant was performed.


## Round 10 incident route step-up single-use integration evidence — PR #214 merged

PR #214 was squash-merged to main as `20dfed4cea015b20cb5e6f4991cc8b80d98a93cb`. The PostgreSQL incident integration fixture exercises the actual Staff Review Worker create route. It verifies denial without `globe.play.incident.manage`, denial without step-up, denial of malformed, wrong-session and wrong-operation grants, successful creation with a fresh `globe.play.incident.manage` grant, and denial when the consumed grant is replayed. The route test uses a separate canonical staff principal and verifies exactly one incident and one HMAC audit event from the successful route mutation.

PR #216 was squash-merged to main as `7da23c32d96567c10acfbb4947818a8f9e9ae575` from exact head `e275a13817572a8b92986352f6f40965bf2a73db`. It adds the complementary PATCH update-route coverage: a missing fresh grant is denied, a valid session-bound `globe.play.incident.manage` grant permits one update, and replay of the consumed grant is denied with `STAFF_STEP_UP_INVALID`. The successful update advances the incident version once and appends exactly one `incident.updated` HMAC audit event.

For PR #216, Backend CI, Validate BrightGlobe backend and Globe Play Contract Guard passed on the exact PR head. The same three checks passed on the post-merge main push at `7da23c32d96567c10acfbb4947818a8f9e9ae575`.

This closes automated integration-test coverage for create and update route step-up grant single-use/replay behavior. It does not demonstrate live TOTP enrollment/challenge, production staff provisioning or grants, Staging incident exercises, alert delivery, audit-key custody or recovery readiness. No Better Auth core change, shared Neon migration, real staff grant, production deployment or shared environment mutation was included. Round 10 remains IN_PROGRESS / NOT ACCEPTED; Staging remains NOT VERIFIED.
