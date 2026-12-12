import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "./db/client.js";
import { schema, staffAuditEvents, staffPrincipals } from "./db/schema.js";
import { marketplaceIncidentEvents, marketplaceIncidents, marketplaceSchema } from "./db/marketplace-schema.js";
import { createUuidV7 } from "./identity/ids.js";
import {
  createMarketplaceIncident,
  getMarketplaceIncident,
  MarketplaceIncidentError,
  updateMarketplaceIncident
} from "./marketplace-incident-service.js";
import { parseStaffAuditKeyring } from "./staff-audit-chain.js";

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
  const actorAuthId = "incident-actor-" + actorId;
  const commanderAuthId = "incident-commander-" + commanderId;

  try {
    await rootDb.transaction(async (tx) => {
      const db = tx as unknown as Database;
      await client.query(
        'INSERT INTO public."user" (id, name, email) VALUES ($1, $2, $3), ($4, $5, $6)',
        [actorAuthId, "CI incident actor", actorAuthId + "@example.invalid", commanderAuthId, "CI incident commander", commanderAuthId + "@example.invalid"]
      );
      await tx.insert(staffPrincipals).values([
        { id: actorId, authUserId: actorAuthId, status: "active", displayLabel: "CI incident actor", createdAt: now, updatedAt: now },
        { id: commanderId, authUserId: commanderAuthId, status: "active", displayLabel: "CI incident commander", createdAt: now, updatedAt: now }
      ]);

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
