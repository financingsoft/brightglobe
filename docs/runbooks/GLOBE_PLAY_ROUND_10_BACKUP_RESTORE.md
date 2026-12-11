# Globe Play Backup and Restore Runbook

**Status:** Recovery procedure drafted; backup configuration and restore rehearsal not yet verified  
**Scope:** Existing Neon PostgreSQL data, Cloudflare Workers configuration and R2 object references used by Globe Play  
**Important:** This document does not assert that PITR, a particular backup retention period, R2 versioning or an automated backup schedule is currently enabled.

## 1. Recovery objectives

**Proposed planning targets (not guarantees; pending owner approval and capability verification):** transactional Neon data RPO ≤ 15 minutes and RTO ≤ 4 hours. These are planning objectives only. They are not currently demonstrated: the active Neon plan/PITR retention, restore permissions and measured restore duration have not been verified. R2 artifact/object recovery has no numeric RPO/RTO target until its versioning, retention and recovery capabilities are confirmed. Do not publish these proposals as an SLA or promise them to customers.

## 2. Before an incident

Operations must maintain and periodically verify:

- Neon project/branch identifiers, plan capabilities, PITR window and restore permissions in the approved secret store.
- A documented owner for database restore and a separate reviewer for production cutover.
- R2 bucket names, object key conventions, lifecycle/retention settings and any available versioning or replication protection.
- Worker configuration, bindings, migration inventory and rollback references without copying secret values into the runbook.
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

**Staging restore rehearsal: BLOCKED / NOT PERFORMED.** It requires confirmation of Neon PITR capability and retention, authorized recovery-branch creation, R2 access/protection details, a Staging Worker binding change and an approved test window. The proposed Neon RPO/RTO above remain unapproved and unmeasured until this rehearsal and owner review are complete. No Production restore, shared Neon migration, DNS change or Worker deployment was performed by this runbook work.
