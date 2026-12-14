# Marketplace SQL drafts

Files in this directory are non-executable design candidates. They are not part of Drizzle's normal migration journal and must not be applied to Neon.

The current candidate expects public.canonical_users(id UUID) from the existing BrightGlobe identity foundation. It creates only the isolated marketplace schema and does not create roles or grants.

The matching .assertions.sql file checks catalog-level structure. The .behavior.sql file exercises key state transitions and rejection paths against disposable PostgreSQL, including published slug immutability, locale publication uniqueness, review uniqueness/edit pointers, category limits, Android-only APK eligibility, distribution revocation safety, append-only audit and outbox tag validation.

The candidate is named 0022 because PR #9 independently reserves 0021 for the BG reward foundation. Before promoting this file into backend/drizzle:
1. Integrate and review the migration ordering with the BG reward branch.
2. Regenerate the Drizzle journal on the final integration branch.
3. Run the SQL against a disposable PostgreSQL database with the canonical identity prerequisite.
4. Run the SQL assertions and concurrency/state-transition tests.
5. Review all constraints, triggers, grants and rollback/forward-recovery behavior.

Never use this folder as a migration target in a deployment workflow.


## First-party review moderation data draft (0039)

`0039_globe_play_review_moderation_data.sql` is an unpromoted Marketplace SQL candidate. It depends on the Marketplace source schema and Staff Principal/RBAC foundation. Keep it out of the Drizzle production migration journal until the Marketplace base schema itself is formally promoted, its legacy-data preflight is resolved, and the review-specific assertions and behavior tests run against a disposable PostgreSQL database. Never apply it to shared Neon, Staging or Production as part of this PR.


## Review enforcement and publisher response draft (0040)

`0040_globe_play_review_enforcement_and_publisher_responses.sql` depends on the review moderation data candidate `0039_globe_play_review_moderation_data.sql`. It adds only the two-person published-review enforcement request model and the one-response-per-review publisher response/revision model. The backend CI applies both drafts to disposable PostgreSQL, then runs the 0040 catalog and behavior assertions. These remain unpromoted drafts; no shared database is modified.


## APK scan orchestration drafts (0041–0045)

These drafts add the scan-run record, durable per-provider job state, append-only provider evidence, integer-micro-unit cost accounting, and the least-privilege grants used by the existing `globe-play-private` Worker scheduled dispatcher. They follow the existing sequence after 0040; do not reuse earlier migration numbers.

- `0041_marketplace_artifact_scan_runs.sql` reconciles the Drizzle scan-run declaration and permits an explicit pending state until provider polling completes.
- `0042_marketplace_artifact_scan_provider_jobs.sql` persists provider job IDs, idempotency keys, bounded retry state and polling schedule.
- `0043_marketplace_artifact_scan_provider_evidence.sql` stores hashed normalized evidence; the scanner role receives no UPDATE or DELETE grant on this table.
- `0044_marketplace_artifact_scan_cost_accounting.sql` stores estimates and actual provider charges as integer micro-units.
- `0045_marketplace_apk_scanner_worker_grants.sql` grants only the read/lease/job/evidence operations needed by the scanner role. An operator must separately create the `brightglobe_play_scanner` LOGIN role and provision its credential; role creation is intentionally not automated.

All five files remain draft-only. The Worker scheduler is disabled unless an isolated scanner database URL, vendor key, commercial-use approval, private-processing approval, file-size limit, per-scan cost estimate and cost ceiling are explicitly configured. APKs above the bounded Worker-memory limit are held for manual review; no VPS or additional Worker is introduced. CI uses sanitized fixtures and never submits a real APK or calls a billable vendor.


## Provider health and kill switch drafts (0046–0047)

`0046_marketplace_apk_scan_provider_health.sql` adds a disabled-by-default provider health record and circuit-breaker state. `0047_marketplace_apk_scan_provider_health_worker_grants.sql` lets the scanner update only circuit telemetry; it cannot change the operator-controlled `enabled` kill switch. The provider remains inactive until a qualified vendor is approved and an operator explicitly enables it. These are draft-only and must be validated on disposable PostgreSQL before any environment rollout.


## APK scanning and security release-gate chain (0041–0050)

The Backend CI ephemeral-PostgreSQL job now executes the APK scan/security draft sequence in order: 0041 scan runs, 0042 provider jobs, 0043 immutable provider evidence, 0044 integer cost accounting, 0045 scanner Worker grants, 0046 provider health/kill switch, 0047 health telemetry grants, 0048 disabled provider seed, 0049 signer/security release gate plus catalog assertions, and 0050 artifact scanner grants. CI creates only a disposable `NOLOGIN` scanner role. This validates SQL syntax, dependencies, catalog assertions and grants; it does not promote any draft into the Drizzle migration journal or authorize Neon/Staging/Production changes.

The 0049 signer gate requires a real `signerVerification` provenance object. The current APK poller explicitly does not provide production-grade signer verification, so all hosted artifact release remains blocked. After approved-storage promotion, the scan receipt is matched to the immutable original quarantine object version recorded under `approvedStoragePromotion.sourceStorageObjectVersionId`, not to the approved-copy storage pointer.


## Google Play OAuth credential persistence draft (0056)

`0056_google_play_oauth_credential_persistence.sql` adds single-use OAuth attempt records and per-developer/app encrypted refresh-token records. OAuth state is stored only as a SHA-256 hash; the PKCE verifier and refresh token are stored only as versioned AES-GCM envelopes. The verifier envelope is bound to the attempt ID and the credential envelope must be bound to the developer, app, package name and credential ID by the application crypto layer. Credentials are unique per developer/app, scoped to Android Publisher, and revocable. The attempt consumer must use one atomic conditional UPDATE with `consumed_at IS NULL AND expires_at > now()` and return no row on replay or expiry.

This migration is an unpromoted draft. It is not in the Drizzle migration journal and must not be applied to shared Neon, Staging or Production. Before promotion, validate the SQL and concurrent single-use behavior against disposable PostgreSQL, add the least-privilege private Worker grants, and review the complete connect/callback/revoke lifecycle. Never store OAuth client secrets, plaintext PKCE verifiers, access tokens, or refresh tokens in Neon.


## Google Play sync job draft (0057)

`0057_google_play_sync_jobs.sql` adds idempotent, leaseable Google Play sync jobs and per-download generated APK metadata. It records Google targeting data and signer evidence while keeping binary transfer references limited to the private `quarantine/google-play/` R2 namespace. It extends the existing domain outbox event allowlist with `google_play.sync.requested.v1`; it does not introduce another queue or Worker. The draft is exercised only against disposable PostgreSQL in CI and must not be applied to shared Neon, Staging or Production. OAuth credentials remain in the encrypted credential table from 0056.
