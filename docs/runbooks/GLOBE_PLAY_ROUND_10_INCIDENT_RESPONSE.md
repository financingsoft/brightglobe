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
- open and escalated support cases;
- notification email deliveries in dead-letter state;
- notification delivery leases that have expired while still marked processing.

Its status is `critical` when any SEV1 is open, `degraded` when a SEV2, notification dead-letter, expired notification lease or escalated support case exists, and otherwise `healthy`. This is an operational signal, not a substitute for external uptime monitoring, database alerts or security detection.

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
