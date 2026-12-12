import assert from "node:assert/strict";
import test from "node:test";
import { inArray } from "drizzle-orm";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { BetterAuthInstance } from "./auth.js";
import type { Database } from "./db/client.js";
import {
  staffPrincipals,
  staffRoles,
  staffPermissions,
  staffRolePermissions,
  staffRoleAssignments,
  staffAuditEvents,
  schema
} from "./db/schema.js";
import { marketplaceAnalyticsEvents, marketplaceSchema } from "./db/marketplace-schema.js";
import { createUuidV7 } from "./identity/ids.js";
import { createStaffReviewApp } from "./marketplace-staff-review-app.js";

const connectionString = process.env.LOCAL_DATABASE_URL;

test("staff platform analytics enforces read/export permissions and returns only privacy-minimized aggregates", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  const rootDb = drizzle(client, { schema: { ...schema, ...marketplaceSchema } });
  const now = new Date();
  const rollback = new Error("rollback staff analytics audit fixture");
  const utcDate = now.toISOString().slice(0, 10);
  const authUserIds = {
    read: "staff-analytics-read-" + createUuidV7(now.getTime()),
    export: "staff-analytics-export-" + createUuidV7(now.getTime() + 1),
    exportOnly: "staff-analytics-export-only-" + createUuidV7(now.getTime() + 2)
  };
  const principalIds = {
    read: createUuidV7(now.getTime() + 3),
    export: createUuidV7(now.getTime() + 4),
    exportOnly: createUuidV7(now.getTime() + 5)
  };
  const roleIds = {
    read: createUuidV7(now.getTime() + 6),
    export: createUuidV7(now.getTime() + 7),
    exportOnly: createUuidV7(now.getTime() + 8)
  };
  const assignmentIds = {
    read: createUuidV7(now.getTime() + 9),
    export: createUuidV7(now.getTime() + 10),
    exportOnly: createUuidV7(now.getTime() + 11)
  };
  const eventId = createUuidV7(now.getTime() + 12);

  try {
    await rootDb.transaction(async (tx) => {
      const db = tx as unknown as Database;
      for (const [key, authUserId] of Object.entries(authUserIds)) {
      await client.query(
        'INSERT INTO public."user" (id, name, email) VALUES ($1, $2, $3)',
        [authUserId, "CI analytics " + key, authUserId + "@example.invalid"]
      );
    }
    await db.insert(staffPrincipals).values((Object.keys(authUserIds) as Array<keyof typeof authUserIds>).map((key) => ({
      id: principalIds[key],
      authUserId: authUserIds[key],
      status: "active" as const,
      displayLabel: "CI analytics " + key,
      createdAt: now,
      updatedAt: now
    })));
    await db.insert(staffRoles).values((Object.keys(roleIds) as Array<keyof typeof roleIds>).map((key) => ({
      id: roleIds[key],
      roleKey: "ci_staff_analytics_" + key.toLowerCase() + "_" + roleIds[key].slice(-8),
      displayName: "CI Staff Analytics " + key,
      status: "active" as const,
      createdAt: now
    })));

    const permissions = await db.select({
      id: staffPermissions.id,
      permissionKey: staffPermissions.permissionKey
    }).from(staffPermissions).where(inArray(staffPermissions.permissionKey, [
      "globe.play.analytics.read",
      "globe.play.analytics.export"
    ]));
    const readPermission = permissions.find((item) => item.permissionKey === "globe.play.analytics.read");
    const exportPermission = permissions.find((item) => item.permissionKey === "globe.play.analytics.export");
    assert.ok(readPermission, "analytics read permission must be registered by the 0043 draft");
    assert.ok(exportPermission, "analytics export permission must be registered by the 0043 draft");

    await db.insert(staffRolePermissions).values([
      { roleId: roleIds.read, permissionId: readPermission.id, createdAt: now },
      { roleId: roleIds.export, permissionId: readPermission.id, createdAt: now },
      { roleId: roleIds.export, permissionId: exportPermission.id, createdAt: now },
      { roleId: roleIds.exportOnly, permissionId: exportPermission.id, createdAt: now }
    ]);
    await db.insert(staffRoleAssignments).values((Object.keys(assignmentIds) as Array<keyof typeof assignmentIds>).map((key) => ({
      id: assignmentIds[key],
      staffPrincipalId: principalIds[key],
      roleId: roleIds[key],
      status: "active" as const,
      validFrom: new Date(now.getTime() - 60_000),
      validUntil: new Date(now.getTime() + 5 * 60_000),
      createdAt: now
    })));
    await db.insert(marketplaceAnalyticsEvents).values({
      eventId,
      eventName: "impression",
      schemaVersion: 1,
      occurredAt: now,
      receivedAt: now,
      sessionId: null,
      canonicalUserId: null,
      appId: null,
      appVersionId: null,
      platform: "unknown",
      locale: "und",
      coarseRegion: null,
      sourceSurface: "unknown",
      campaign: null,
      requestId: null,
      botClassification: "unknown",
      verificationEvidenceId: null
    });

    const auth = {
      api: {
        getSession: async ({ headers }: { headers: Headers }) => {
          const authUserId = headers.get("X-Test-Auth-User");
          return authUserId ? {
            user: { id: authUserId },
            session: { id: "ci-session-" + authUserId }
          } : null;
        }
      }
    } as unknown as BetterAuthInstance;
    const app = createStaffReviewApp({
      db,
      auth,
      allowedOrigins: ["https://staff.example.invalid"],
      rateLimiter: { limit: async () => ({ success: true }) },
      auditKeyring: {
        activeKeyId: "integration-test",
        keys: { "integration-test": btoa("01234567890123456789012345678901") }
      }
    });
    const request = (path: string, authUserId?: string) => app.request(path, {
      headers: {
        Origin: "https://staff.example.invalid",
        ...(authUserId ? { "X-Test-Auth-User": authUserId } : {})
      }
    });
    const noAuditApp = createStaffReviewApp({
      db,
      auth,
      allowedOrigins: ["https://staff.example.invalid"],
      rateLimiter: { limit: async () => ({ success: true }) },
      auditKeyring: null
    });
    const noAuditRead = await noAuditApp.request(
      `/api/v1/staff/play/analytics?from=${utcDate}&to=${utcDate}`,
      { headers: { Origin: "https://staff.example.invalid", "X-Test-Auth-User": authUserIds.read } }
    );
    assert.equal(noAuditRead.status, 503, "staff analytics reads must fail closed when audit signing is unavailable");

    const throttledKeys: string[] = [];
    const throttledApp = createStaffReviewApp({
      db,
      auth,
      allowedOrigins: ["https://staff.example.invalid"],
      rateLimiter: {
        limit: async ({ key }) => {
          throttledKeys.push(key);
          return { success: !key.startsWith("staff-analytics:") };
        }
      },
      auditKeyring: {
        activeKeyId: "integration-test",
        keys: { "integration-test": btoa("01234567890123456789012345678901") }
      }
    });
    const throttledRead = await throttledApp.request(
      `/api/v1/staff/play/analytics?from=${utcDate}&to=${utcDate}`,
      { headers: { Origin: "https://staff.example.invalid", "X-Test-Auth-User": authUserIds.read } }
    );
    assert.equal(throttledRead.status, 429, "staff analytics reads must be throttled by canonical staff principal");
    assert.ok(throttledKeys.includes("staff-analytics:" + principalIds.read), "analytics throttle key must use canonical staff principal ID");
    const throttledExport = await throttledApp.request(
      `/api/v1/staff/play/analytics/export?from=${utcDate}&to=${utcDate}`,
      { headers: { Origin: "https://staff.example.invalid", "X-Test-Auth-User": authUserIds.export } }
    );
    assert.equal(throttledExport.status, 429, "staff analytics exports must use the same principal-level throttle");

    const unavailableThrottleApp = createStaffReviewApp({
      db,
      auth,
      allowedOrigins: ["https://staff.example.invalid"],
      rateLimiter: {
        limit: async ({ key }) => {
          if (key.startsWith("staff-analytics:")) throw new Error("rate limit unavailable");
          return { success: true };
        }
      },
      auditKeyring: {
        activeKeyId: "integration-test",
        keys: { "integration-test": btoa("01234567890123456789012345678901") }
      }
    });
    const unavailableThrottle = await unavailableThrottleApp.request(
      `/api/v1/staff/play/analytics?from=${utcDate}&to=${utcDate}`,
      { headers: { Origin: "https://staff.example.invalid", "X-Test-Auth-User": authUserIds.read } }
    );
    assert.equal(unavailableThrottle.status, 503, "staff analytics must fail closed when principal-level throttling is unavailable");

    const unauthenticated = await request("/api/v1/staff/play/analytics/capabilities");
    assert.equal(unauthenticated.status, 401);

    const exportOnlyCapabilities = await request("/api/v1/staff/play/analytics/capabilities", authUserIds.exportOnly);
    assert.equal(exportOnlyCapabilities.status, 200);
    assert.deepEqual((await exportOnlyCapabilities.json() as { data: unknown }).data, {
      analyticsRead: false,
      analyticsExport: true
    });
    const forbiddenRead = await request(`/api/v1/staff/play/analytics?from=${utcDate}&to=${utcDate}`, authUserIds.exportOnly);
    assert.equal(forbiddenRead.status, 403);
    const exportOnlyDenied = await request(`/api/v1/staff/play/analytics/export?from=${utcDate}&to=${utcDate}`, authUserIds.exportOnly);
    assert.equal(exportOnlyDenied.status, 403);

    const readCapabilities = await request("/api/v1/staff/play/analytics/capabilities", authUserIds.read);
    assert.deepEqual((await readCapabilities.json() as { data: unknown }).data, {
      analyticsRead: true,
      analyticsExport: false
    });
    const readResponse = await request(`/api/v1/staff/play/analytics?from=${utcDate}&to=${utcDate}`, authUserIds.read);
    assert.equal(readResponse.status, 200);
    assert.equal(readResponse.headers.get("Cache-Control"), "private, no-store, max-age=0");
    const readBody = await readResponse.json() as { data: {
      totals: Record<string, number | null>;
      daily: Array<{ date: string; impression: number | null }>;
      unavailableMetrics: string[];
    } };
    assert.equal(readBody.data.totals.impression, null);
    assert.equal(readBody.data.totals.detail_view, 0);
    assert.equal(readBody.data.daily[0]?.date, utcDate);
    assert.equal(readBody.data.daily[0]?.impression, null);
    assert.equal(readBody.data.unavailableMetrics.includes("download_completed"), true);
    const serializedReadBody = JSON.stringify(readBody);
    for (const authUserId of Object.values(authUserIds)) assert.equal(serializedReadBody.includes(authUserId), false);
    assert.equal(serializedReadBody.includes("canonicalUserId"), false);
    assert.equal(serializedReadBody.includes("sessionId"), false);

    const deniedExport = await request(`/api/v1/staff/play/analytics/export?from=${utcDate}&to=${utcDate}`, authUserIds.read);
    assert.equal(deniedExport.status, 403);

    const exportCapabilities = await request("/api/v1/staff/play/analytics/capabilities", authUserIds.export);
    assert.deepEqual((await exportCapabilities.json() as { data: unknown }).data, {
      analyticsRead: true,
      analyticsExport: true
    });
    const exportResponse = await request(`/api/v1/staff/play/analytics/export?from=${utcDate}&to=${utcDate}`, authUserIds.export);
    assert.equal(exportResponse.status, 200);
    assert.match(exportResponse.headers.get("Content-Type") ?? "", /text\/csv/i);
    assert.match(exportResponse.headers.get("Content-Disposition") ?? "", /attachment; filename=/i);
    assert.equal(exportResponse.headers.get("Cache-Control"), "private, no-store, max-age=0");
    const csvBytes = new Uint8Array(await exportResponse.arrayBuffer());
    assert.deepEqual([...csvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
    const csv = new TextDecoder().decode(csvBytes);
    assert.match(csv, /SUPPRESSED/);
    assert.match(csv, /NOT_INSTRUMENTED/);
    for (const authUserId of Object.values(authUserIds)) assert.equal(csv.includes(authUserId), false);
    assert.doesNotMatch(csv, /canonicalUserId|sessionId/);

    const accessAudit = await db.select({
      actorStaffId: staffAuditEvents.actorStaffId,
      action: staffAuditEvents.action,
      metadata: staffAuditEvents.metadata,
      chainSequence: staffAuditEvents.chainSequence,
      eventHash: staffAuditEvents.eventHash
    }).from(staffAuditEvents);
    const analyticsReadAudit = accessAudit.find((event) =>
      event.action === "globe.play.analytics.read" && event.actorStaffId === principalIds.read
    );
    const analyticsExportAudit = accessAudit.find((event) =>
      event.action === "globe.play.analytics.export" && event.actorStaffId === principalIds.export
    );
    assert.ok(analyticsReadAudit, "successful analytics reads must append a signed access audit event");
    assert.ok(analyticsExportAudit, "successful analytics exports must append a signed access audit event");
    assert.ok(analyticsReadAudit.chainSequence);
    assert.ok(analyticsExportAudit.chainSequence);
    assert.ok(analyticsReadAudit.eventHash);
    assert.ok(analyticsExportAudit.eventHash);
    assert.deepEqual(analyticsReadAudit.metadata, {
      from: utcDate,
      to: utcDate,
      scope: "all_tenants_aggregate"
    });
    assert.deepEqual(analyticsExportAudit.metadata, {
      from: utcDate,
      to: utcDate,
      scope: "all_tenants_aggregate",
      format: "csv"
    });
    const auditJson = JSON.stringify([analyticsReadAudit, analyticsExportAudit]);
    for (const authUserId of Object.values(authUserIds)) assert.equal(auditJson.includes(authUserId), false);
    assert.equal(auditJson.includes("canonicalUserId"), false);
    assert.equal(auditJson.includes("sessionId"), false);

    const invalidRange = await request("/api/v1/staff/play/analytics?from=2026-01-01&to=2026-04-01", authUserIds.read);
    assert.equal(invalidRange.status, 400);
    const duplicateRange = await request(`/api/v1/staff/play/analytics?from=${utcDate}&from=2026-12-11&to=${utcDate}`, authUserIds.read);
    assert.equal(duplicateRange.status, 400);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    client.release();
    await pool.end();
  }
});
