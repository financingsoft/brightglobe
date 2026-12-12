import assert from "node:assert/strict";
import test from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { BetterAuthInstance } from "./auth.js";
import { issueStaffStepUpGrant } from "./auth/staff-step-up.js";
import type { Database } from "./db/client.js";
import {
  schema,
  staffAuditEvents,
  staffPrincipals,
  staffRoles,
  staffPermissions,
  staffRolePermissions,
  staffRoleAssignments
} from "./db/schema.js";
import { marketplaceIncidentEvents, marketplaceIncidents, marketplaceSchema } from "./db/marketplace-schema.js";
import { createUuidV7 } from "./identity/ids.js";
import {
  createMarketplaceIncident,
  getMarketplaceIncident,
  MarketplaceIncidentError,
  updateMarketplaceIncident
} from "./marketplace-incident-service.js";
import { parseStaffAuditKeyring } from "./staff-audit-chain.js";
import { createStaffReviewApp } from "./marketplace-staff-review-app.js";

const connectionString = process.env.LOCAL_DATABASE_URL;
const testAuditKeyring = parseStaffAuditKeyring(
  JSON.stringify({ "integration-test": btoa("01234567890123456789012345678901") }),
  "integration-test"
)!;

test("incident create/update enforce idempotency, optimistic versioning and signed audit in one transaction", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  const rootDb = drizzle(client, { schema: { ...schema, ...marketplaceSchema } });
  const now = new Date();
  const rollback = new Error("rollback incident integration fixture");
  const actorId = createUuidV7(now.getTime());
  const commanderId = createUuidV7(now.getTime() + 1);
  const routeActorId = createUuidV7(now.getTime() + 2);
  const actorAuthId = "incident-actor-" + actorId;
  const commanderAuthId = "incident-commander-" + commanderId;
  const routeActorAuthId = "incident-route-actor-" + routeActorId;

  try {
    await rootDb.transaction(async (tx) => {
      const db = tx as unknown as Database;
      await client.query(
        'INSERT INTO public."user" (id, name, email) VALUES ($1, $2, $3), ($4, $5, $6), ($7, $8, $9)',
        [
          actorAuthId, "CI incident actor", actorAuthId + "@example.invalid",
          commanderAuthId, "CI incident commander", commanderAuthId + "@example.invalid",
          routeActorAuthId, "CI incident route actor", routeActorAuthId + "@example.invalid"
        ]
      );
      await tx.insert(staffPrincipals).values([
        { id: actorId, authUserId: actorAuthId, status: "active", displayLabel: "CI incident actor", createdAt: now, updatedAt: now },
        { id: commanderId, authUserId: commanderAuthId, status: "active", displayLabel: "CI incident commander", createdAt: now, updatedAt: now },
        { id: routeActorId, authUserId: routeActorAuthId, status: "active", displayLabel: "CI incident route actor", createdAt: now, updatedAt: now }
      ]);

      const roleId = createUuidV7(now.getTime() + 3);
      const assignmentId = createUuidV7(now.getTime() + 4);
      await tx.insert(staffRoles).values({
        id: roleId,
        roleKey: "ci_incident_manage_" + roleId.slice(-8),
        displayName: "CI Incident Manager",
        status: "active",
        createdAt: now
      });
      const [managePermission] = await tx.select({
        id: staffPermissions.id
      }).from(staffPermissions).where(eq(staffPermissions.permissionKey, "globe.play.incident.manage")).limit(1);
      assert.ok(managePermission, "incident manage permission must be registered by the incident draft migration");
      await tx.insert(staffRolePermissions).values({
        roleId,
        permissionId: managePermission.id,
        createdAt: now
      });
      await tx.insert(staffRoleAssignments).values({
        id: assignmentId,
        staffPrincipalId: routeActorId,
        roleId,
        status: "active",
        validFrom: new Date(now.getTime() - 60_000),
        validUntil: new Date(now.getTime() + 5 * 60_000),
        createdAt: now
      });

      const auth = {
        api: {
          getSession: async ({ headers }: { headers: Headers }) => {
            const authUserId = headers.get("X-Test-Auth-User");
            return authUserId ? {
              user: { id: authUserId },
              session: { id: "ci-incident-session-" + authUserId }
            } : null;
          }
        }
      } as unknown as BetterAuthInstance;
      const staffApp = createStaffReviewApp({
        db,
        auth,
        allowedOrigins: ["https://staff.example.invalid"],
        rateLimiter: { limit: async () => ({ success: true }) },
        auditKeyring: testAuditKeyring
      });
      const createRequest = (authUserId: string, token?: string) => staffApp.request("/api/v1/staff/play/incidents", {
        method: "POST",
        headers: {
          Origin: "https://staff.example.invalid",
          "CF-Connecting-IP": "192.0.2.20",
          "Content-Type": "application/json",
          "Idempotency-Key": "incident-rbac-step-up-test-001",
          "X-Test-Auth-User": authUserId,
          ...(token ? { "X-BG-Staff-Step-Up": token } : {})
        },
        body: JSON.stringify({
          title: "Route authorization test incident",
          summary: "This request verifies staff permission and step-up boundaries.",
          incidentType: "security",
          severity: "sev2",
          reasonCode: "authorization_test"
        })
      });
      const missingPermission = await createRequest(commanderAuthId);
      assert.equal(missingPermission.status, 403);
      assert.equal((await missingPermission.json() as { error: { code: string } }).error.code, "STAFF_PERMISSION_REQUIRED");

      const missingStepUp = await createRequest(routeActorAuthId);
      assert.equal(missingStepUp.status, 403);
      assert.equal((await missingStepUp.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_REQUIRED");

      const invalidStepUp = await createRequest(routeActorAuthId, "not-a-valid-step-up-grant");
      assert.equal(invalidStepUp.status, 403);
      assert.equal((await invalidStepUp.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_INVALID");

      const expectedSessionId = "ci-incident-session-" + routeActorAuthId;
      const wrongSessionGrant = await issueStaffStepUpGrant(db, {
        staffPrincipalId: routeActorId,
        authUserId: routeActorAuthId,
        sessionId: "different-session",
        operation: "globe.play.incident.manage"
      }, now);
      const wrongSession = await createRequest(routeActorAuthId, wrongSessionGrant.token);
      assert.equal(wrongSession.status, 403);
      assert.equal((await wrongSession.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_INVALID");

      const wrongOperationGrant = await issueStaffStepUpGrant(db, {
        staffPrincipalId: routeActorId,
        authUserId: routeActorAuthId,
        sessionId: expectedSessionId,
        operation: "globe.play.release.approve"
      }, now);
      const wrongOperation = await createRequest(routeActorAuthId, wrongOperationGrant.token);
      assert.equal(wrongOperation.status, 403);
      assert.equal((await wrongOperation.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_INVALID");

      const validGrant = await issueStaffStepUpGrant(db, {
        staffPrincipalId: routeActorId,
        authUserId: routeActorAuthId,
        sessionId: expectedSessionId,
        operation: "globe.play.incident.manage"
      }, now);
      const authorizedCreate = await createRequest(routeActorAuthId, validGrant.token);
      assert.equal(authorizedCreate.status, 201);
      const authorizedBody = await authorizedCreate.json() as { data: { incident: { id: string; status: string }; replayed: boolean } };
      assert.equal(authorizedBody.data.incident.status, "investigating");
      assert.equal(authorizedBody.data.replayed, false);

      const replayedStepUp = await createRequest(routeActorAuthId, validGrant.token);
      assert.equal(replayedStepUp.status, 403, "a consumed step-up grant must not authorize a second route mutation");
      assert.equal((await replayedStepUp.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_INVALID");

      const [routeIncident] = await tx.select({ id: marketplaceIncidents.id })
        .from(marketplaceIncidents).where(eq(marketplaceIncidents.idempotencyKey, "incident-rbac-step-up-test-001"));
      assert.ok(routeIncident?.id, "a valid step-up grant must create one incident");

      const updateRequest = (token?: string) => staffApp.request(`/api/v1/staff/play/incidents/${routeIncident.id}`, {
        method: "PATCH",
        headers: {
          Origin: "https://staff.example.invalid",
          "CF-Connecting-IP": "192.0.2.20",
          "Content-Type": "application/json",
          "Idempotency-Key": "incident-update-step-up-test-001",
          "X-Test-Auth-User": routeActorAuthId,
          ...(token ? { "X-BG-Staff-Step-Up": token } : {})
        },
        body: JSON.stringify({
          expectedVersion: 1,
          status: "identified",
          reasonCode: "investigation_complete",
          note: "Update route step-up integration assertion."
        })
      });
      const updateMissingStepUp = await updateRequest();
      assert.equal(updateMissingStepUp.status, 403);
      assert.equal((await updateMissingStepUp.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_REQUIRED");

      const updateGrant = await issueStaffStepUpGrant(db, {
        staffPrincipalId: routeActorId,
        authUserId: routeActorAuthId,
        sessionId: expectedSessionId,
        operation: "globe.play.incident.manage"
      }, now);
      const authorizedUpdate = await updateRequest(updateGrant.token);
      assert.equal(authorizedUpdate.status, 200);
      const updateBody = await authorizedUpdate.json() as { data: { incident: { id: string; status: string; version: number } } };
      assert.equal(updateBody.data.incident.id, routeIncident.id);
      assert.equal(updateBody.data.incident.status, "identified");
      assert.equal(updateBody.data.incident.version, 2);

      const replayedUpdateGrant = await updateRequest(updateGrant.token);
      assert.equal(replayedUpdateGrant.status, 403, "a consumed step-up grant must not authorize a second incident update");
      assert.equal((await replayedUpdateGrant.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_INVALID");

      const routeAudit = await tx.select({ action: staffAuditEvents.action })
        .from(staffAuditEvents).where(and(
          eq(staffAuditEvents.actorStaffId, routeActorId),
          inArray(staffAuditEvents.action, ["globe.play.incident.created", "globe.play.incident.updated"])
        ));
      assert.equal(routeAudit.filter((event) => event.action === "globe.play.incident.created").length, 1);
      assert.equal(routeAudit.filter((event) => event.action === "globe.play.incident.updated").length, 1,
        "only the successful step-up-authorized update may append an incident update audit event");

      const createInput = {
        actorStaffPrincipalId: actorId,
        commanderStaffPrincipalId: commanderId,
        title: "Marketplace security incident",
        summary: "A security signal requires investigation and coordinated response.",
        incidentType: "security" as const,
        severity: "sev1" as const,
        impactSummary: "A bounded integration fixture; no real user impact.",
        reasonCode: "security_signal_detected",
        note: "Opened by the integration test.",
        idempotencyKey: "incident-create-idempotency-001",
        requestId: "ci-incident-create",
        auditKeyring: testAuditKeyring,
        now
      };
      const created = await createMarketplaceIncident(db, createInput);
      assert.equal(created.replayed, false);
      assert.equal(created.incident.status, "investigating");
      assert.equal(created.incident.version, 1);
      const replayedCreate = await createMarketplaceIncident(db, createInput);
      assert.equal(replayedCreate.replayed, true);
      assert.equal(replayedCreate.incident.id, created.incident.id);
      await assert.rejects(
        () => createMarketplaceIncident(db, { ...createInput, title: "Changed title with same idempotency key" }),
        (error: unknown) => error instanceof MarketplaceIncidentError && error.code === "CONFLICT"
      );

      const updateInput = {
        incidentId: created.incident.id,
        actorStaffPrincipalId: actorId,
        expectedVersion: 1,
        status: "identified" as const,
        severity: "sev2" as const,
        reasonCode: "root_cause_identified",
        note: "Root cause identified and impact bounded.",
        idempotencyKey: "incident-update-idempotency-001",
        requestId: "ci-incident-update",
        auditKeyring: testAuditKeyring,
        now: new Date(now.getTime() + 1_000)
      };
      const updated = await updateMarketplaceIncident(db, updateInput);
      assert.equal(updated.replayed, false);
      assert.equal(updated.incident.status, "identified");
      assert.equal(updated.incident.severity, "sev2");
      assert.equal(updated.incident.version, 2);
      const replayedUpdate = await updateMarketplaceIncident(db, updateInput);
      assert.equal(replayedUpdate.replayed, true);
      assert.equal(replayedUpdate.incident.version, 2);
      await assert.rejects(
        () => updateMarketplaceIncident(db, { ...updateInput, note: "Different content reuses the same key." }),
        (error: unknown) => error instanceof MarketplaceIncidentError && error.code === "CONFLICT"
      );
      await assert.rejects(
        () => updateMarketplaceIncident(db, { ...updateInput, expectedVersion: 1, status: "monitoring", idempotencyKey: "incident-stale-version-001" }),
        (error: unknown) => error instanceof MarketplaceIncidentError && error.code === "CONFLICT"
      );
      await assert.rejects(
        () => updateMarketplaceIncident(db, { ...updateInput, expectedVersion: 2, status: "closed", idempotencyKey: "incident-skip-lifecycle-001" }),
        (error: unknown) => error instanceof MarketplaceIncidentError && error.code === "INVALID_TRANSITION"
      );

      const detail = await getMarketplaceIncident(db, created.incident.id);
      assert.equal(detail.status, "identified");
      assert.equal(detail.version, 2);
      assert.equal(detail.events.length, 2);
      const events = await tx.select({ eventType: marketplaceIncidentEvents.eventType, idempotencyKey: marketplaceIncidentEvents.idempotencyKey })
        .from(marketplaceIncidentEvents).where(eq(marketplaceIncidentEvents.incidentId, created.incident.id));
      assert.deepEqual(events.map((event) => event.eventType).sort(), ["created", "updated"]);
      assert.equal(events.length, 2, "idempotent replays must not append duplicate incident events");
      const audit = await tx.select({ action: staffAuditEvents.action, actorStaffId: staffAuditEvents.actorStaffId, eventHash: staffAuditEvents.eventHash })
        .from(staffAuditEvents).where(eq(staffAuditEvents.actorStaffId, actorId));
      assert.deepEqual(audit.map((event) => event.action).sort(), ["globe.play.incident.created", "globe.play.incident.updated"]);
      assert.equal(audit.length, 2, "replayed and rejected mutations must not append audit events");
      assert.ok(audit.every((event) => event.eventHash));
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    client.release();
    await pool.end();
  }
});
