import { Hono } from "hono";
import type { BetterAuthInstance } from "./auth.js";
import type { Database } from "./db/client.js";
import { isUuidV7 } from "./identity/ids.js";
import { createRequireStaffPermission, createRequireStaffPermissionWithStepUp, type StaffAuthVariables } from "./middleware/require-staff-permission.js";
import {
  createMarketplaceIncident,
  getMarketplaceIncident,
  getMarketplaceOperationsHealth,
  listMarketplaceIncidents,
  MarketplaceIncidentError,
  updateMarketplaceIncident,
  type MarketplaceIncidentSeverity,
  type MarketplaceIncidentStatus,
  type MarketplaceIncidentType
} from "./marketplace-incident-service.js";
import type { StaffAuditKeyring } from "./staff-audit-chain.js";

function privateJson(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "Pragma": "no-cache",
      "Vary": "Origin, Cookie, Authorization"
    }
  });
}

function errorResponse(error: unknown) {
  if (!(error instanceof MarketplaceIncidentError)) throw error;
  const status = error.code === "NOT_FOUND" ? 404 :
    error.code === "CONFLICT" ? 409 :
    error.code === "INVALID_TRANSITION" ? 409 :
    error.code === "AUDIT_SIGNING_UNAVAILABLE" ? 503 : 400;
  return privateJson({ error: { code: error.code, message: "The incident operation could not be completed." } }, status);
}

export function createMarketplaceIncidentRoutes(options: {
  db: Database;
  auth: BetterAuthInstance;
  auditKeyring: StaffAuditKeyring | null;
}) {
  const routes = new Hono<{ Variables: StaffAuthVariables }>();

  routes.get("/operations/health",
    createRequireStaffPermission(options.db, options.auth, "globe.play.incident.read"),
    async () => {
      try {
        return privateJson({ data: await getMarketplaceOperationsHealth(options.db) });
      } catch {
        return privateJson({ error: { code: "OPERATIONS_HEALTH_UNAVAILABLE", message: "Operational health signals are temporarily unavailable." } }, 503);
      }
    }
  );

  routes.get("/incidents",
    createRequireStaffPermission(options.db, options.auth, "globe.play.incident.read"),
    async (context) => {
      const rawLimit = context.req.query("limit");
      const limit = rawLimit === undefined ? 50 : Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        return privateJson({ error: { code: "INVALID_LIMIT", message: "Limit must be an integer between 1 and 100." } }, 400);
      }
      const status = context.req.query("status");
      const severity = context.req.query("severity");
      const rawBefore = context.req.query("before");
      const before = rawBefore ? new Date(rawBefore) : undefined;
      if (before && Number.isNaN(before.getTime())) return privateJson({ error: { code: "INVALID_CURSOR", message: "The before cursor must be an ISO timestamp." } }, 400);
      if (status && !["investigating", "identified", "monitoring", "resolved", "closed"].includes(status)) {
        return privateJson({ error: { code: "INVALID_STATUS", message: "The incident status is invalid." } }, 400);
      }
      if (severity && !["sev1", "sev2", "sev3", "sev4"].includes(severity)) {
        return privateJson({ error: { code: "INVALID_SEVERITY", message: "The incident severity is invalid." } }, 400);
      }
      try {
        const data = await listMarketplaceIncidents(options.db, {
          limit,
          status: status as MarketplaceIncidentStatus | undefined,
          severity: severity as MarketplaceIncidentSeverity | undefined,
          before
        });
        return privateJson({ data });
      } catch {
        return privateJson({ error: { code: "INCIDENT_LIST_UNAVAILABLE", message: "Incidents could not be loaded." } }, 503);
      }
    }
  );

  routes.get("/incidents/:incidentId",
    createRequireStaffPermission(options.db, options.auth, "globe.play.incident.read"),
    async (context) => {
      const incidentId = context.req.param("incidentId");
      if (!isUuidV7(incidentId)) return privateJson({ error: { code: "NOT_FOUND", message: "The incident was not found." } }, 404);
      try {
        return privateJson({ data: await getMarketplaceIncident(options.db, incidentId) });
      } catch (error) {
        return errorResponse(error);
      }
    }
  );

  routes.post("/incidents",
    createRequireStaffPermissionWithStepUp(options.db, options.auth, "globe.play.incident.manage"),
    async (context) => {
      if (!options.auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
      const body = await context.req.json().catch(() => null) as Record<string, unknown> | null;
      const allowedKeys = new Set(["title", "summary", "incidentType", "severity", "reasonCode", "commanderStaffPrincipalId", "impactSummary", "note"]);
      if (!body || Array.isArray(body) || Object.keys(body).some((key) => !allowedKeys.has(key)) || typeof body.title !== "string" || typeof body.summary !== "string" ||
          typeof body.incidentType !== "string" || typeof body.severity !== "string" ||
          typeof body.reasonCode !== "string" ||
          (body.commanderStaffPrincipalId !== undefined && typeof body.commanderStaffPrincipalId !== "string") ||
          (body.impactSummary !== undefined && body.impactSummary !== null && typeof body.impactSummary !== "string") ||
          (body.note !== undefined && body.note !== null && typeof body.note !== "string")) {
        return privateJson({ error: { code: "INVALID_INPUT", message: "Incident title, summary, type, severity and reasonCode are required." } }, 400);
      }
      const staff = context.get("staffAuth");
      try {
        const result = await createMarketplaceIncident(options.db, {
          actorStaffPrincipalId: staff.staffPrincipalId,
          commanderStaffPrincipalId: body.commanderStaffPrincipalId as string | undefined,
          title: body.title,
          summary: body.summary,
          incidentType: body.incidentType as MarketplaceIncidentType,
          severity: body.severity as MarketplaceIncidentSeverity,
          impactSummary: body.impactSummary as string | null | undefined,
          reasonCode: body.reasonCode,
          note: body.note as string | null | undefined,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          requestId: context.req.header("CF-Ray") ?? undefined,
          auditKeyring: options.auditKeyring
        });
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        return errorResponse(error);
      }
    }
  );

  routes.patch("/incidents/:incidentId",
    createRequireStaffPermissionWithStepUp(options.db, options.auth, "globe.play.incident.manage"),
    async (context) => {
      if (!options.auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
      const incidentId = context.req.param("incidentId");
      if (!isUuidV7(incidentId)) return privateJson({ error: { code: "NOT_FOUND", message: "The incident was not found." } }, 404);
      const body = await context.req.json().catch(() => null) as Record<string, unknown> | null;
      const allowedKeys = new Set(["expectedVersion", "status", "severity", "commanderStaffPrincipalId", "title", "summary", "impactSummary", "reasonCode", "note"]);
      if (!body || Array.isArray(body) || Object.keys(body).some((key) => !allowedKeys.has(key)) || typeof body.expectedVersion !== "number" || typeof body.reasonCode !== "string" ||
          (body.status !== undefined && typeof body.status !== "string") ||
          (body.severity !== undefined && typeof body.severity !== "string") ||
          (body.commanderStaffPrincipalId !== undefined && typeof body.commanderStaffPrincipalId !== "string") ||
          (body.title !== undefined && typeof body.title !== "string") ||
          (body.summary !== undefined && typeof body.summary !== "string") ||
          (body.impactSummary !== undefined && body.impactSummary !== null && typeof body.impactSummary !== "string") ||
          (body.note !== undefined && body.note !== null && typeof body.note !== "string")) {
        return privateJson({ error: { code: "INVALID_INPUT", message: "expectedVersion and reasonCode are required; other incident fields must be valid strings." } }, 400);
      }
      try {
        const result = await updateMarketplaceIncident(options.db, {
          incidentId,
          actorStaffPrincipalId: context.get("staffAuth").staffPrincipalId,
          expectedVersion: body.expectedVersion,
          status: body.status as MarketplaceIncidentStatus | undefined,
          severity: body.severity as MarketplaceIncidentSeverity | undefined,
          commanderStaffPrincipalId: body.commanderStaffPrincipalId as string | undefined,
          title: body.title as string | undefined,
          summary: body.summary as string | undefined,
          impactSummary: body.impactSummary as string | null | undefined,
          reasonCode: body.reasonCode,
          note: body.note as string | null | undefined,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          requestId: context.req.header("CF-Ray") ?? undefined,
          auditKeyring: options.auditKeyring
        });
        return privateJson({ data: result });
      } catch (error) {
        return errorResponse(error);
      }
    }
  );

  return routes;
}
