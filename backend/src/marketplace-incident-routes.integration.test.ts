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
  staffPermissions,
  staffPrincipals,
  staffRoleAssignments,
  staffRolePermissions,
  staffRoles
} from "./db/schema.js";
import { marketplaceIncidents, marketplaceSchema } from "./db/marketplace-schema.js";
import { createUuidV7 } from "./identity/ids.js";
import { createStaffReviewApp } from "./marketplace-staff-review-app.js";
import { parseStaffAuditKeyring } from "./staff-audit-chain.js";

const connectionString = process.env.LOCAL_DATABASE_URL;
const auditKeyring = parseStaffAuditKeyring(
  JSON.stringify({ "integration-test": btoa("01234567890123456789012345678901") }),
  "integration-test"
)!;

test("incident create route requires incident permission and fresh session/action-bound single-use step-up", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  const rootDb = drizzle(client, { schema: { ...schema, ...marketplaceSchema } });
  const now = new Date();
  const rollback = new Error("rollback incident route step-up fixture");
  const actorId = createUuidV7(now.getTime());
  const commanderId = createUuidV7(now.getTime() + 1);
  const readOnlyId = createUuidV7(now.getTime() + 2);
  const actorAuthId = "incident-route-actor-" + actorId;
  const commanderAuthId = "incident-route-commander-" + commanderId;
  const readOnlyAuthId = "incident-route-readonly-" + readOnlyId;
  const manageRoleId = createUuidV7(now.getTime() + 3);
  const readRoleId = createUuidV7(now.getTime() + 4);
  const manageAssignmentId = createUuidV7(now.getTime() + 5);
  const readAssignmentId = createUuidV7(now.getTime() + 6);

  try {
    await rootDb.transaction(async (tx) => {
      const db = tx as unknown as Database;
      await client.query(
        'INSERT INTO public."user" (id, name, email) VALUES ($1, $2, $3), ($4, $5, $6), ($7, $8, $9)',
        [
          actorAuthId, "CI incident route actor", actorAuthId + "@example.invalid",
          commanderAuthId, "CI incident route commander", commanderAuthId + "@example.invalid",
          readOnlyAuthId, "CI incident route read only", readOnlyAuthId + "@example.invalid"
        ]
      );
      await db.insert(staffPrincipals).values([
        { id: actorId, authUserId: actorAuthId, status: "active", displayLabel: "CI incident route actor", createdAt: now, updatedAt: now },
        { id: commanderId, authUserId: commanderAuthId, status: "active", displayLabel: "CI incident route commander", createdAt: now, updatedAt: now },
        { id: readOnlyId, authUserId: readOnlyAuthId, status: "active", displayLabel: "CI incident route read only", createdAt: now, updatedAt: now }
      ]);
      await db.insert(staffRoles).values([
        { id: manageRoleId, roleKey: "ci_incident_manage_" + actorId.slice(-8), displayName: "CI Incident Manager", status: "active", createdAt: now },
        { id: readRoleId, roleKey: "ci_incident_read_" + readOnlyId.slice(-8), displayName: "CI Incident Reader", status: "active", createdAt: now }
      ]);
      const permissions = await db.select({
        id: staffPermissions.id,
        permissionKey: staffPermissions.permissionKey
      }).from(staffPermissions).where(inArray(staffPermissions.permissionKey, [
        "globe.play.incident.read",
        "globe.play.incident.manage"
      ]));
      const managePermission = permissions.find((item) => item.permissionKey === "globe.play.incident.manage");
      const readPermission = permissions.find((item) => item.permissionKey === "globe.play.incident.read");
      assert.ok(managePermission, "incident manage permission must be registered by the 0055 draft");
      assert.ok(readPermission, "incident read permission must be registered by the 0055 draft");
      await db.insert(staffRolePermissions).values([
        { roleId: manageRoleId, permissionId: managePermission.id, createdAt: now },
        { roleId: readRoleId, permissionId: readPermission.id, createdAt: now }
      ]);
      await db.insert(staffRoleAssignments).values([
        { id: manageAssignmentId, staffPrincipalId: actorId, roleId: manageRoleId, status: "active", validFrom: new Date(now.getTime() - 60_000), validUntil: new Date(now.getTime() + 5 * 60_000), createdAt: now },
        { id: readAssignmentId, staffPrincipalId: readOnlyId, roleId: readRoleId, status: "active", validFrom: new Date(now.getTime() - 60_000), validUntil: new Date(now.getTime() + 5 * 60_000), createdAt: now }
      ]);

      const auth = {
        api: {
          getSession: async ({ headers }: { headers: Headers }) => {
            const authUserId = headers.get("X-Test-Auth-User");
            if (!authUserId) return null;
            return {
              user: { id: authUserId },
              session: { id: headers.get("X-Test-Session") ?? "session-" + authUserId }
            };
          }
        }
      } as unknown as BetterAuthInstance;
      const app = createStaffReviewApp({
        db,
        auth,
        allowedOrigins: ["https://staff.example.invalid"],
        rateLimiter: { limit: async () => ({ success: true }) },
        auditKeyring
      });
      const idempotencyKey = "incident-route-stepup-0001";
      const body = {
        title: "Incident route step-up test",
        summary: "Verify action-bound staff step-up at the route boundary.",
        incidentType: "security",
        severity: "sev2",
        reasonCode: "step_up_route_test",
        commanderStaffPrincipalId: commanderId
      };
      const sendCreate = (authUserId: string, token?: string) => app.request("/api/v1/staff/play/incidents", {
        method: "POST",
        headers: {
          Origin: "https://staff.example.invalid",
          "CF-Connecting-IP": "192.0.2.20",
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
          "X-Test-Auth-User": authUserId,
          ...(token ? { "X-BG-Staff-Step-Up": token } : {})
        },
        body: JSON.stringify(body)
      });

      const missingPermission = await sendCreate(readOnlyAuthId);
      assert.equal(missingPermission.status, 403);
      assert.equal((await missingPermission.json() as { error: { code: string } }).error.code, "STAFF_PERMISSION_REQUIRED");

      const missingStepUp = await sendCreate(actorAuthId);
      assert.equal(missingStepUp.status, 403);
      assert.equal((await missingStepUp.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_REQUIRED");

      const invalidStepUp = await sendCreate(actorAuthId, "not-a-valid-step-up-grant");
      assert.equal(invalidStepUp.status, 403);
      assert.equal((await invalidStepUp.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_INVALID");

      const wrongSessionGrant = await issueStaffStepUpGrant(db, {
        staffPrincipalId: actorId,
        authUserId: actorAuthId,
        sessionId: "different-session",
        operation: "globe.play.incident.manage"
      }, now);
      const wrongSession = await sendCreate(actorAuthId, wrongSessionGrant.token);
      assert.equal(wrongSession.status, 403);
      assert.equal((await wrongSession.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_INVALID");

      const wrongOperationGrant = await issueStaffStepUpGrant(db, {
        staffPrincipalId: actorId,
        authUserId: actorAuthId,
        sessionId: "session-" + actorAuthId,
        operation: "globe.play.release.approve"
      }, now);
      const wrongOperation = await sendCreate(actorAuthId, wrongOperationGrant.token);
      assert.equal(wrongOperation.status, 403);
      assert.equal((await wrongOperation.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_INVALID");

      const validGrant = await issueStaffStepUpGrant(db, {
        staffPrincipalId: actorId,
        authUserId: actorAuthId,
        sessionId: "session-" + actorAuthId,
        operation: "globe.play.incident.manage"
      }, now);
      const created = await sendCreate(actorAuthId, validGrant.token);
      assert.equal(created.status, 201);
      const createdBody = await created.json() as { data: { incident: { id: string; status: string }; replayed: boolean } };
      assert.equal(createdBody.data.incident.status, "investigating");
      assert.equal(createdBody.data.replayed, false);

      const replayedGrant = await sendCreate(actorAuthId, validGrant.token);
      assert.equal(replayedGrant.status, 403, "a consumed step-up grant must not authorize a replayed route request");
      assert.equal((await replayedGrant.json() as { error: { code: string } }).error.code, "STAFF_STEP_UP_INVALID");

      const [incidentRows] = await db.select({ id: marketplaceIncidents.id })
        .from(marketplaceIncidents).where(eq(marketplaceIncidents.idempotencyKey, idempotencyKey));
      assert.ok(incidentRows?.id, "exactly one incident must be created after a valid step-up grant");
      const auditRows = await db.select({ action: staffAuditEvents.action })
        .from(staffAuditEvents).where(and(
          eq(staffAuditEvents.actorStaffId, actorId),
          eq(staffAuditEvents.action, "globe.play.incident.created")
        ));
      assert.equal(auditRows.length, 1, "denied requests and step-up replay must not append additional incident audit events");
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    client.release();
    await pool.end();
  }
});
