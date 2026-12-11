import { and, asc, desc, eq, gte, isNotNull, isNull, like, lte, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { BetterAuthInstance } from "../auth.js";
import type { Database } from "../db/client.js";
import { staffAccessChangeRequests, staffAuditEvents, staffPrincipals, staffRoles } from "../db/schema.js";
import { appendTamperEvidentStaffAuditEvent, verifyStaffAuditChain, type StaffAuditKeyring } from "../staff-audit-chain.js";
import {
  approveStaffAccessChange,
  executeStaffAccessChange,
  proposeStaffAccessChange,
  StaffAccessGovernanceError,
  type StaffAccessAction
} from "../auth/staff-access-governance.js";
import {
  createRequireStaffPermission,
  createRequireStaffPermissionWithStepUp,
  type StaffAuthVariables
} from "../middleware/require-staff-permission.js";

function normalizeAccessError(error: unknown): {
  status: 400 | 403 | 404 | 409 | 410;
  code: string;
  message: string;
} | null {
  if (!(error instanceof StaffAccessGovernanceError)) return null;
  const status: 400 | 403 | 404 | 409 | 410 =
    error.code === "INVALID_INPUT" ? 400
      : error.code === "STAFF_INACTIVE" ||
        error.code === "STAFF_PERMISSION_REVOKED" ||
        error.code === "SELF_TARGET" ||
        error.code === "SELF_APPROVAL" ||
        error.code === "NOT_APPROVER" ? 403
      : error.code === "TARGET_NOT_FOUND" ||
        error.code === "ROLE_NOT_FOUND" ||
        error.code === "REQUEST_NOT_FOUND" ? 404
      : error.code === "REQUEST_EXPIRED" ? 410
      : 409;
  return { status, code: error.code, message: error.message };
}

export function createStaffAccessGovernanceRoutes(db: Database, auth: BetterAuthInstance, auditKeyring: StaffAuditKeyring | null) {
  const routes = new Hono<{ Variables: StaffAuthVariables }>();

  routes.get(
    "/roles",
    createRequireStaffPermission(db, auth, "bg.staff.access.read"),
    async (context) => {
      const roles = await db.select({
        id: staffRoles.id,
        roleKey: staffRoles.roleKey,
        displayName: staffRoles.displayName,
        description: staffRoles.description
      }).from(staffRoles)
        .where(eq(staffRoles.status, "active"))
        .orderBy(staffRoles.roleKey);
      return context.json({ roles });
    }
  );

  routes.get(
    "/audit",
    createRequireStaffPermission(db, auth, "bg.staff.access.read"),
    async (context) => {
      const action = context.req.query("action");
      const actorStaffId = context.req.query("actorStaffId");
      const subjectStaffId = context.req.query("subjectStaffId");
      const requestId = context.req.query("requestId");
      const fromValue = context.req.query("from");
      const toValue = context.req.query("to");
      const limitValue = context.req.query("limit");
      const limit = limitValue ? Number(limitValue) : 50;
      const from = fromValue ? new Date(fromValue) : null;
      const to = toValue ? new Date(toValue) : null;
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

      if (
        (action && (!action.startsWith("bg.staff.") || action.length > 96)) ||
        (actorStaffId && !uuidPattern.test(actorStaffId)) ||
        (subjectStaffId && !uuidPattern.test(subjectStaffId)) ||
        (requestId && requestId.length > 128) ||
        !Number.isInteger(limit) || limit < 1 || limit > 100 ||
        (from && Number.isNaN(from.getTime())) ||
        (to && Number.isNaN(to.getTime())) ||
        (from && to && from.getTime() > to.getTime())
      ) {
        return context.json({ error: { code: "INVALID_AUDIT_FILTER", message: "The audit filters or limit are invalid." } }, 400);
      }

      const filters = [like(staffAuditEvents.action, "bg.staff.%")];
      if (action) filters.push(eq(staffAuditEvents.action, action));
      if (actorStaffId) filters.push(eq(staffAuditEvents.actorStaffId, actorStaffId));
      if (subjectStaffId) filters.push(eq(staffAuditEvents.subjectStaffId, subjectStaffId));
      if (requestId) filters.push(eq(staffAuditEvents.requestId, requestId));
      if (from) filters.push(gte(staffAuditEvents.createdAt, from));
      if (to) filters.push(lte(staffAuditEvents.createdAt, to));

      const events = await db.select().from(staffAuditEvents)
        .where(and(...filters))
        .orderBy(desc(staffAuditEvents.createdAt))
        .limit(limit);
      if (!auditKeyring) {
        return context.json({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
      }
      const staff = context.get("staffAuth");
      await db.transaction(async (tx) => appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
        actorStaffId: staff.staffPrincipalId,
        action: "bg.staff.audit.read",
        reason: "Staff access audit records were read.",
        requestId: context.req.header("x-request-id") ?? context.req.header("cf-ray") ?? undefined,
        metadata: { resultCount: events.length, actionFilter: action ?? null, actorFilter: actorStaffId ?? null, subjectFilter: subjectStaffId ?? null },
        now: new Date()
      }));
      return context.json({ events });
    }
  );
  routes.post("/audit/verify", createRequireStaffPermission(db, auth, "bg.staff.access.read"), async (context) => {
    if (!auditKeyring) {
      return context.json({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
    }
    const rows = await db.select({
      id: staffAuditEvents.id,
      actorStaffId: staffAuditEvents.actorStaffId,
      subjectStaffId: staffAuditEvents.subjectStaffId,
      action: staffAuditEvents.action,
      reason: staffAuditEvents.reason,
      metadata: staffAuditEvents.metadata,
      requestId: staffAuditEvents.requestId,
      chainSequence: staffAuditEvents.chainSequence,
      previousHash: staffAuditEvents.previousHash,
      eventHash: staffAuditEvents.eventHash,
      keyId: staffAuditEvents.keyId,
      createdAt: staffAuditEvents.createdAt
    }).from(staffAuditEvents)
      .where(isNotNull(staffAuditEvents.chainSequence))
      .orderBy(asc(staffAuditEvents.chainSequence))
      .limit(10001);
    if (rows.length > 10000) {
      return context.json({ error: { code: "AUDIT_CHAIN_TOO_LARGE", message: "The audit chain exceeds the bounded online verification window." } }, 413);
    }
    const legacyRows = await db.select({ count: sql<number>`count(*)::int` }).from(staffAuditEvents)
      .where(isNull(staffAuditEvents.chainSequence));
    const legacyUnchainedEvents = legacyRows[0]?.count ?? 0;
    const verification = await verifyStaffAuditChain(rows, auditKeyring);
    if (!verification.valid) {
      return context.json({ data: { valid: false, checked: verification.checked, lastSequence: verification.lastSequence, failure: verification.failure } }, 409);
    }
    const staff = context.get("staffAuth");
    await db.transaction(async (tx) => appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
      actorStaffId: staff.staffPrincipalId,
      action: "bg.staff.audit.chain.verified",
      reason: "Staff audit chain integrity verification completed.",
      requestId: context.req.header("x-request-id") ?? context.req.header("cf-ray") ?? undefined,
      metadata: { verifiedThroughSequence: verification.lastSequence, checkedEvents: verification.checked, legacyUnchainedEvents },
      now: new Date()
    }));
    return context.json({ data: { valid: true, checked: verification.checked, verifiedThroughSequence: verification.lastSequence, legacyUnchainedEvents, failure: null } });
  });

  routes.get(
    "/principals",
    createRequireStaffPermission(db, auth, "bg.staff.access.read"),
    async (context) => {
      const principals = await db.select({
        id: staffPrincipals.id,
        displayLabel: staffPrincipals.displayLabel,
        status: staffPrincipals.status,
        createdAt: staffPrincipals.createdAt,
        updatedAt: staffPrincipals.updatedAt
      }).from(staffPrincipals)
        .orderBy(desc(staffPrincipals.createdAt))
        .limit(100);
      return context.json({ principals });
    }
  );

  routes.get(
    "/requests",
    createRequireStaffPermission(db, auth, "bg.staff.access.read"),
    async (context) => {
      const status = context.req.query("status");
      const allowed = new Set(["pending", "approved", "expired", "consumed"]);
      if (status && !allowed.has(status)) {
        return context.json({ error: { code: "INVALID_STATUS_FILTER", message: "Unsupported request status filter." } }, 400);
      }
      const filters = [];
      if (status) filters.push(eq(staffAccessChangeRequests.status, status));
      const requests = await db.select().from(staffAccessChangeRequests)
        .where(and(...filters))
        .orderBy(desc(staffAccessChangeRequests.createdAt))
        .limit(100);
      return context.json({ requests });
    }
  );

  routes.get(
    "/requests/:requestId",
    createRequireStaffPermission(db, auth, "bg.staff.access.read"),
    async (context) => {
      const [request] = await db.select().from(staffAccessChangeRequests)
        .where(eq(staffAccessChangeRequests.id, context.req.param("requestId")))
        .limit(1);
      if (!request) {
        return context.json({ error: { code: "REQUEST_NOT_FOUND", message: "The staff access request does not exist." } }, 404);
      }
      return context.json({ request });
    }
  );

  routes.post(
    "/requests",
    createRequireStaffPermissionWithStepUp(db, auth, "bg.staff.access.propose"),
    async (context) => {
      const body = await context.req.json().catch(() => null) as Record<string, unknown> | null;
      const actions = new Set<StaffAccessAction>(["provision_principal", "assign_role", "revoke_role", "suspend_principal", "activate_principal"]);
      if (
        !body ||
        typeof body.action !== "string" ||
        !actions.has(body.action as StaffAccessAction) ||
        typeof body.reason !== "string" ||
        typeof body.idempotencyKey !== "string"
      ) {
        return context.json({
          error: { code: "INVALID_INPUT", message: "A supported action, reason, and idempotency key are required." }
        }, 400);
      }

      let validUntil: Date | null = null;
      if (body.validUntil !== undefined && body.validUntil !== null) {
        if (typeof body.validUntil !== "string") {
          return context.json({ error: { code: "INVALID_INPUT", message: "validUntil must be an ISO date string." } }, 400);
        }
        validUntil = new Date(body.validUntil);
        if (Number.isNaN(validUntil.getTime())) {
          return context.json({ error: { code: "INVALID_INPUT", message: "validUntil must be a valid ISO date string." } }, 400);
        }
      }

      try {
        if (!auditKeyring) return context.json({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
        const staff = context.get("staffAuth");
        const request = await proposeStaffAccessChange(db, {
          action: body.action as StaffAccessAction,
          targetAuthUserId: typeof body.targetAuthUserId === "string" && body.targetAuthUserId.trim() ? body.targetAuthUserId.trim() : null,
          targetStaffPrincipalId: typeof body.targetStaffPrincipalId === "string" && body.targetStaffPrincipalId.trim() ? body.targetStaffPrincipalId.trim() : null,
          roleId: typeof body.roleId === "string" && body.roleId.trim() ? body.roleId.trim() : null,
          displayLabel: typeof body.displayLabel === "string" && body.displayLabel.trim() ? body.displayLabel.trim() : null,
          validUntil,
          reason: body.reason,
          idempotencyKey: body.idempotencyKey,
          actor: { staffPrincipalId: staff.staffPrincipalId, authUserId: staff.authUserId },
          requestId: context.req.header("x-request-id") ?? context.req.header("cf-ray"),
          auditKeyring
        });
        return context.json({ request }, 201);
      } catch (error) {
        const failure = normalizeAccessError(error);
        if (!failure) throw error;
        return context.json({ error: { code: failure.code, message: failure.message } }, failure.status);
      }
    }
  );

  routes.post(
    "/requests/:requestId/approve",
    createRequireStaffPermissionWithStepUp(db, auth, "bg.staff.access.approve"),
    async (context) => {
      const body = await context.req.json().catch(() => null) as { reason?: unknown } | null;
      if (!body || typeof body.reason !== "string") {
        return context.json({ error: { code: "INVALID_INPUT", message: "An approval reason is required." } }, 400);
      }
      try {
        if (!auditKeyring) return context.json({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
        const staff = context.get("staffAuth");
        const request = await approveStaffAccessChange(db, {
          requestId: context.req.param("requestId"),
          reason: body.reason,
          actor: { staffPrincipalId: staff.staffPrincipalId, authUserId: staff.authUserId },
          requestIdHeader: context.req.header("x-request-id") ?? context.req.header("cf-ray"),
          auditKeyring
        });
        return context.json({ request });
      } catch (error) {
        const failure = normalizeAccessError(error);
        if (!failure) throw error;
        return context.json({ error: { code: failure.code, message: failure.message } }, failure.status);
      }
    }
  );

  routes.post(
    "/requests/:requestId/execute",
    createRequireStaffPermissionWithStepUp(db, auth, "bg.staff.access.execute"),
    async (context) => {
      const body = await context.req.json().catch(() => null) as { reason?: unknown } | null;
      if (!body || typeof body.reason !== "string") {
        return context.json({ error: { code: "INVALID_INPUT", message: "An execution reason is required." } }, 400);
      }
      try {
        if (!auditKeyring) return context.json({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
        const staff = context.get("staffAuth");
        const request = await executeStaffAccessChange(db, {
          requestId: context.req.param("requestId"),
          reason: body.reason,
          actor: { staffPrincipalId: staff.staffPrincipalId, authUserId: staff.authUserId },
          requestIdHeader: context.req.header("x-request-id") ?? context.req.header("cf-ray"),
          auditKeyring
        });
        return context.json({ request });
      } catch (error) {
        const failure = normalizeAccessError(error);
        if (!failure) throw error;
        return context.json({ error: { code: failure.code, message: failure.message } }, failure.status);
      }
    }
  );

  return routes;
}
