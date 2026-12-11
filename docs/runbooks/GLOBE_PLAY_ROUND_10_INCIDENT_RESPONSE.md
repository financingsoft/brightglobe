# Globe Play Incident Response Runbook

**Status:** Implementation runbook; operational rehearsal pending  
**Scope:** Globe Play marketplace and its existing BrightGlobe/Cloudflare Workers, Neon PostgreSQL and R2 dependencies  
**Owner:** BrightGlobe operations / incident commander

## 1. Severity classification

| Severity | Meaning | Examples |
|---|---|---|
| SEV1 | Critical user impact, active compromise, data-integrity risk or broad service outage | Confirmed account/security compromise, corrupted ledger or marketplace-wide unavailability |
| SEV2 | Major degradation or material subset impact | Core download or publishing workflow unavailable across a region |
| SEV3 | Limited impact with a safe workaround | One marketplace capability degraded |
| SEV4 | Minor issue or low-risk defect | Non-critical display or reporting issue |

Severity is an operational classification, not a public statement. Do not include credentials, tokens, private moderation evidence, personal data or exploit details in incident titles, summaries, impact summaries or notes.

## 2. Incident command record

Use the privileged Staff Review API:

- `GET /api/v1/staff/play/operations/health` — current incident, support and notification dead-letter signals.
- `GET /api/v1/staff/play/incidents` — list incidents.
- `POST /api/v1/staff/play/incidents` — create an incident.
- `GET /api/v1/staff/play/incidents/{incidentId}` — inspect its timeline.
- `PATCH /api/v1/staff/play/incidents/{incidentId}` — update severity, commander, impact summary or lifecycle status.

Read access requires `globe.play.incident.read`. Mutations require `globe.play.incident.manage` and a fresh, session-bound staff step-up grant. The API rejects missing audit signing configuration. Every create/update/note/resolve/close mutation writes a tamper-evident staff audit event in the same PostgreSQL transaction.

The allowed lifecycle is:

`investigating → identified → monitoring → resolved → closed`

An incident cannot move backwards or be reopened through this API. Create a new linked incident if a resolved issue recurs. Use an idempotency key for every mutation and the returned version for optimistic concurrency.

## 3. Response procedure

1. **Detect and declare.** Confirm the signal from operational health, monitoring, support reports or a trusted security report. Create an incident with the correct type and severity.
2. **Assign command.** Name one incident commander. The commander coordinates technical response, status updates and handoffs; the commander does not automatically receive production access.
3. **Assess scope.** Identify affected products, regions, user cohorts, data classes and dependencies. Record only safe summaries in the incident record.
4. **Contain.** Use the existing service-specific runbook and authorized controls. Do not make unreviewed production changes, disable security controls, or run destructive database operations from the incident console.
5. **Investigate and preserve evidence.** Use existing restricted evidence storage and access governance. Record evidence references, not raw secrets or private evidence, in incident notes. Keep access auditable.
6. **Mitigate and monitor.** Record the mitigation and the evidence that the signal has returned to an acceptable state. Move to `monitoring` only after a mitigation is in place.
7. **Resolve and close.** Resolve only after the service owner confirms recovery and data-integrity checks pass. Close after follow-up owners and post-incident actions are recorded.
8. **Review.** Produce a blameless post-incident review for SEV1/SEV2 and any incident involving security, privacy, data integrity or financial records.

## 4. Operational health interpretation

The health endpoint currently aggregates:

- open incidents by severity;
- open and escalated support cases, including cases past their SLA due time;
- notification email deliveries in dead-letter state;
- notification delivery leases that have expired while still marked processing.

Its status is `critical` when any SEV1 is open, `degraded` when a SEV2, notification dead-letter, expired notification lease, overdue support SLA or escalated support case exists, and otherwise `healthy`. This is an operational signal, not a substitute for external uptime monitoring, database alerts or security detection.

## 5. Communications and evidence

- Only approved communications owners may issue customer, regulator, partner or public statements.
- Separate confirmed facts, current impact, mitigation and unknowns.
- Never promise a recovery time that has not been validated.
- Never place secrets, private moderation evidence, authentication data, exploit instructions or sensitive security findings in notification emails or incident summaries.
- Preserve relevant staff audit records and restricted evidence references. Do not delete or rewrite incident events to make a timeline appear cleaner.

## 6. Post-incident review template

- Incident ID, severity, commander and affected services
- Detection source and first confirmed impact
- Timeline of decisions and mitigations
- User/data impact and regions affected
- Root cause and contributing conditions
- Recovery evidence and integrity checks
- What worked / what did not
- Corrective actions, owners and due dates
- Whether security, privacy, legal or customer notification review is required

## 7. Rehearsal status

**Not yet rehearsed in Staging.** Before production reliance, run a tabletop for SEV1 and SEV2, verify staff permissions and step-up grants, verify HMAC audit-chain integrity after incident mutations, and test the operational health signal against seeded incident/support/dead-letter records. Do not simulate incidents by modifying Production data.


## 8. Scenario playbooks

The following are response checklists, not automated remediation. The incident commander assigns a service owner and security reviewer. Use only existing approved controls; do not expose raw evidence in this incident record.

### 8.1 Malicious artifact or unsafe publication
- **Trigger:** credible scanner finding, signature/provenance mismatch, confirmed malicious behavior or trusted abuse report.
- **Contain:** pause the affected release/publication through the existing authorized review workflow; revoke new download authorization for the affected artifact; preserve already-published evidence references.
- **Evidence:** artifact ID, release ID, scanner/provider job IDs, immutable object version/reference, signature and manifest comparison results.
- **Recover:** independent security review, verify replacement artifact provenance and scan evidence, re-approve through the normal release workflow, then restore distribution. Scanner output alone never approves a release.

### 8.2 Signing key or certificate change
- **Trigger:** unexpected signer fingerprint/certificate rotation, signer discontinuity or unrecognized signing authority.
- **Contain:** quarantine the affected release and block new distribution; do not automatically trust a new signer because the publisher requests it.
- **Evidence:** prior and observed certificate fingerprints, package identity, version lineage, publisher authorization record and trusted out-of-band confirmation reference.
- **Recover:** verify the change through the established publisher ownership process, require independent security approval, record the signer continuity decision and issue a newly reviewed release.

### 8.3 Compromised publisher or staff account
- **Trigger:** credible account takeover, suspicious session activity or unauthorized privileged action.
- **Contain:** invoke existing session revocation and staff access-governance controls; suspend affected publishing/privileged actions using approved controls; preserve sessions and audit references. Do not directly edit staff role tables.
- **Evidence:** account/principal IDs, session and audit event references, affected app/release IDs, time window and actions performed. Avoid copying tokens or personal secrets.
- **Recover:** verify account ownership through approved recovery, rotate exposed credentials/secrets through their owners, review all actions since compromise, restore only the minimum required capabilities and require fresh step-up.

### 8.4 Unauthorized privileged action
- **Trigger:** audit-chain anomaly, action without expected capability/step-up, or a privileged change lacking its expected business record.
- **Contain:** stop further use of the affected capability using access-governance procedures; preserve the audit chain and related domain events; require a second reviewer for any corrective mutation.
- **Evidence:** staff principal, capability, request ID, target record, chain sequence/hash verification output and expected-vs-observed state.
- **Recover:** correct state only through the owning domain workflow, verify audit-chain continuity, review possible lateral actions and document independent approval.

### 8.5 Private evidence exposure
- **Trigger:** restricted evidence returned to an unauthorized principal, public cache, email, log or object URL.
- **Contain:** revoke the exposed access path/object grant, disable affected public response or link through existing controls, and prevent further cache reuse with targeted invalidation. Do not purge unrelated zones.
- **Evidence:** object key/version, route and cache headers, access log references, principal scope and exposure interval. Do not copy the evidence payload into the incident.
- **Recover:** validate authorization and cache isolation with negative tests, rotate any exposed credentials, review access history and obtain privacy/security owner approval before restoring access.

### 8.6 Data or privacy incident
- **Trigger:** unauthorized disclosure, cross-tenant data access, destructive mutation, unexpected export or integrity mismatch.
- **Contain:** stop the affected write/export path using existing controls; preserve database/audit checkpoints; do not run improvised repair SQL.
- **Evidence:** affected table/tenant/object references, transaction or request IDs, integrity-check output and bounded impact window.
- **Recover:** restore or reconcile in an isolated branch, validate tenant and ledger invariants, obtain data-owner and privacy/security review, then use the separately approved cutover process. Notification decisions belong to the authorized privacy/legal owner.

### 8.7 Abusive review or report campaign
- **Trigger:** coordinated review manipulation, spam/report flooding, targeted harassment or automated abuse.
- **Contain:** apply existing rate-limit and moderation workflows; preserve original review/report events; do not bulk-delete content or infer abuse solely from sentiment.
- **Evidence:** affected app/review/report IDs, bounded time window, abuse signals and moderation decision references.
- **Recover:** restore mistakenly hidden content through the appeal/restore workflow, recalibrate only reviewed controls and verify rating projections against canonical eligible reviews.

### 8.8 Distribution or download outage
- **Trigger:** elevated authorization failures, artifact delivery errors, broken release metadata or regional distribution degradation.
- **Contain:** distinguish authorization/API, Worker, CDN and R2 failure domains; pause unsafe releases if integrity is uncertain. Do not bypass live download authorization with cached links.
- **Evidence:** region, route/status, release/artifact IDs, Worker trace references, CDN cache state and R2 object metadata.
- **Recover:** verify the approved artifact and object availability, restore only affected route/configuration through change control, and test authorization plus delivery from multiple regions.

### 8.9 Provider outage or scanning cost runaway
- **Trigger:** scanner/provider timeout, growing durable job backlog, unexpected provider spend or repeated polling/submission failures.
- **Contain:** use the existing provider circuit-breaker/disabled controls; stop new submissions to the affected provider and cap polling/retries. Do not silently mark jobs clean or switch to an unapproved paid provider.
- **Evidence:** provider job IDs, request/response classifications with secrets removed, retry counts, queue/backlog age and approved cost ceiling.
- **Recover:** reconcile provider job state before retrying, preserve idempotency, verify spend and provider health, then re-enable only after separate approval and a bounded canary.

### 8.10 Erroneous takedown or restoration
- **Trigger:** credible appeal, mistaken target, incorrect legal/policy classification or a takedown affecting the wrong release/app.
- **Contain:** keep the disputed distribution state stable while the independent appeal owner reviews; prevent automated re-publication or irreversible deletion.
- **Evidence:** app/release/artifact IDs, original decision and reason code, appeal record, notification references and affected cache URLs.
- **Recover:** restore only after an authorized independent decision, verify artifact integrity and publication eligibility, invalidate only affected cache tags/URLs, and confirm the public projection matches the decision.

## 9. Escalation and communications ownership

Maintain a role-based on-call roster outside this repository for: incident commander, marketplace service owner, database owner, security lead, privacy/legal contact and customer communications owner. The roster must include an alternate and an escalation channel. Do not put personal phone numbers, private emails or credentials in this runbook. Until the roster is verified, escalation contacts are **BLOCKED** and the incident commander must use the organization's approved on-call directory.
