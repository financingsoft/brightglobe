# Globe Play Backup and Restore Runbook

**Status:** Recovery procedure drafted; backup configuration and restore rehearsal not yet verified  
**Scope:** Existing Neon PostgreSQL data, Cloudflare Workers configuration and R2 object references used by Globe Play  
**Important:** This document does not assert that PITR, a particular backup retention period, R2 versioning or an automated backup schedule is currently enabled.

## 1. Recovery objectives

**Proposed planning targets (not guarantees; pending owner approval and capability verification):** transactional Neon data RPO ≤ 15 minutes and RTO ≤ 4 hours. These are planning objectives only. Read-only metadata inspection on 2026-12-11 found the connected Neon account's only project (project ID `plain-queen-39689119`; its association with this repository is inferred from the `production`/`staging` branch names and still requires explicit environment-binding confirmation) on the Free plan with `history_retention_seconds=21600` (6 hours), the Free-plan maximum. This confirms the configured six-hour PITR history window, not a 15-minute RPO guarantee or a measured restore capability. No PITR restore was performed; restore permissions and measured RTO remain unverified. R2 artifact/object recovery has no numeric RPO/RTO target until its versioning, retention and recovery capabilities are confirmed. Do not publish these proposals as an SLA or promise them to customers.

## 2. Before an incident

Operations must maintain and periodically verify:

- Neon project/branch identifiers, plan capabilities, PITR window and restore permissions in the approved secret store. Current read-only observation: the connected account's only project is on Free with a 6-hour history window; the `production` root/default branch and `staging` child branch were both `archived` and `protected=false` at observation time. Neon documents automatic archiving for branches older than 14 days and not accessed within 24 hours; first access automatically unarchives a branch, with possible slower first query. Archived does not mean deleted. Branch protection is a paid-plan feature and is unavailable on the current Free plan. Confirm this project is the intended Globe Play environment before any operational action.
- A documented owner for database restore and a separate reviewer for production cutover.
- R2 bucket names, object key conventions, lifecycle/retention settings and any available versioning or replication protection. Read-only Cloudflare inspection on 2026-12-11 found four account buckets (`fanshut`, `globe`, `luckread-w01-assets-placeholder`, `openthem`); none of the four Globe Play artifact bucket names declared in `backend/wrangler.marketplace.jsonc` exists (`globe-play-artifacts-quarantine`, `globe-play-artifacts-quarantine-preview`, `globe-play-artifacts-quarantine-staging`, `globe-play-artifacts-quarantine-staging-preview`). The existing `globe` bucket is bound to the active custom domain `static.openthem.com`, has no bucket-lock rules, and has only a multipart-abort lifecycle plus a 30-day `tombstone/` purge rule; it is not a safe substitute for Globe Play quarantine or backup storage. The four `globe-play*` Worker scripts are tagged `provisioned-not-activated`; the top-level script list has empty `deployment_id` fields, while the deployments API lists one upload-triggered percentage deployment (one version) for each. Their current script settings report no bindings and the script inventory reports no configured routes. This is evidence of an uploaded Worker version, not an activated, routable service or a verified R2 connection. No R2 bucket or Worker setting was changed.
- Worker configuration, bindings, migration inventory and rollback references without copying secret values into the runbook.
- Cloudflare account alerting: read-only inspection on 2026-12-11 found only two enabled default policies (image-resizing notice and billing-budget alert), no configured webhooks, no PagerDuty service, and no alert history. The default email delivery is not a Globe Play incident escalation roster. Email and webhook destinations are eligible, but no application-specific alert thresholds, escalation contacts or notification routes are configured. These require owner-approved thresholds and a verified on-call roster before setup.
- A current inventory of data dependencies: canonical identity, marketplace transactions, audit chain, notification deliveries, app artifacts and object metadata.
- A tested method to restore to an isolated recovery branch without overwriting the active branch.

## 3. Restore procedure

1. **Declare and authorize.** Open an incident and record the recovery decision, data-loss window and approving owners. Require two-person review for production cutover.
2. **Contain writes.** Use the existing approved operational controls to pause affected write paths and scheduled consumers. Do not delete Workers, databases, buckets or branches as an improvised containment step.
3. **Select recovery point.** Confirm the target timestamp against the incident timeline and the actual available Neon PITR window. Record the expected data-loss interval.
4. **Restore to isolation.** Create a new recovery branch using Neon’s supported restore procedure. Never restore over the active Production branch during initial validation.
5. **Apply schema only when required.** Compare the restored schema with the repository migration inventory. Apply only reviewed, ordered migrations to the isolated branch; do not replay unreviewed draft migrations.
6. **Validate data integrity.** Run schema/constraint checks, foreign-key checks, ledger invariants, identity mapping checks, marketplace artifact-reference checks and HMAC staff-audit-chain verification. Reconcile counts and high-value records against known checkpoints.
7. **Validate R2 objects.** Separately verify that referenced object keys exist and are readable, that metadata matches the restored database and that required artifacts are not silently replaced by empty placeholders. A Neon restore does not restore R2 object bytes.
8. **Run Staging smoke tests.** Point only an authorized Staging Worker at the isolated recovery branch. Verify sign-in, canonical identity, developer portal, listing reads, download authorization, support cases, audit verification and notification state.
9. **Approve cutover.** A designated database owner and service owner review the evidence, data-loss window, R2 status and rollback plan. Production cutover requires a separate explicit authorization.
10. **Record results.** Capture actual RPO/RTO, validation evidence, failed checks, approvals and follow-up actions in the incident record.

## 4. Integrity checks

At minimum, verify:

- canonical user and Better Auth identity links remain consistent;
- BG/BD ledger invariants and transaction idempotency remain valid;
- marketplace app, release, artifact and distribution references remain consistent;
- support cases and incident histories remain readable;
- staff audit HMAC chain verifies through the expected sequence;
- notification delivery leases are not left permanently processing and dead-letter counts are understood;
- object metadata references resolve to the expected R2 objects.

Do not manually edit audit hashes, ledger rows or idempotency records to make checks pass. Stop and escalate if a validation fails.

## 5. Rollback and safety

- Keep the original Production branch unchanged until restore validation and cutover approval complete.
- Keep the recovery branch isolated if validation fails; preserve it for investigation.
- Do not repoint DNS or Worker routes as part of the restore rehearsal.
- Do not use production secrets in an unapproved test environment.
- Do not apply draft migrations to shared Neon as part of documentation or tabletop exercises.

## 6. Rehearsal status and blockers

**Staging restore rehearsal: BLOCKED / NOT PERFORMED.** The configured Neon history window is now observed as 6 hours (Free-plan maximum), but this is not proof of an achievable 15-minute RPO or 4-hour RTO. Production and Staging branch records were archived and unprotected at observation time; automatic unarchive on first access is documented, but no branch was accessed or awakened during this inspection. Branch protection requires a paid-plan decision. The repository-to-project binding still needs owner confirmation, as do R2 access/protection details, creation and protection of the missing artifact buckets, authorized recovery-branch creation, approved Staging Worker bindings/deployment and an approved test window. The proposed Neon RPO/RTO remain unapproved and unmeasured until a controlled rehearsal and owner review are complete. No Production restore, shared Neon migration, DNS change or Worker deployment was performed by this runbook work.
