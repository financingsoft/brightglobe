import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { BetterAuthInstance } from "./auth.js";
import { createRequireStaffPermission, createRequireStaffPermissionWithStepUp, type StaffAuthVariables } from "./middleware/require-staff-permission.js";
import { resolveStaffAuthorization } from "./auth/staff-authorization.js";
import { getStaffMarketplaceAnalytics, serializeStaffMarketplaceAnalyticsCsv } from "./services/marketplace-staff-analytics.js";
import type { Database } from "./db/client.js";
import { appListingAppealEvents, appListingAppeals, appListingReviewAssignments, appListingReviewEvents, appListingSubmissions, apps } from "./db/marketplace-schema.js";
import { createStaffStepUpRoutes } from "./routes/staff-step-up.js";
import { createMarketplaceIncidentRoutes } from "./marketplace-incident-routes.js";
import { reviewModerationAssignments, reviewRevisions, reviews, apps as marketplaceApps, publisherResponses, publisherResponseRevisions } from "./db/marketplace-schema.js";
import { claimReviewModeration, ReviewModerationAssignmentError, recordReviewModerationFinding, decideReviewModeration, ReviewModerationDecisionError, claimReviewAppeal, recordReviewAppealFinding, decideReviewAppeal, ReviewAppealError, requestReviewEnforcement, decideReviewEnforcement, ReviewEnforcementError, decidePublisherResponse } from "./marketplace-review-moderation-service.js";
import { staffAuditEvents } from "./db/schema.js";
import { createUuidV7, isUuidV7 } from "./identity/ids.js";
import { appendStaffSupportMessage, assignStaffSupportCase, getStaffSupportCase, listStaffSupportCases, SupportCaseServiceError, transitionStaffSupportCase } from "./marketplace-support-case-service.js";
import { appendTamperEvidentStaffAuditEvent, verifyStaffAuditChain, StaffAuditSigningUnavailableError, type StaffAuditKeyring } from "./staff-audit-chain.js";
import { claimListingReview, ListingReviewAssignmentError, recordListingReviewFinding, ListingReviewFindingError, requestListingChanges, ListingReviewChangesRequestedError, decideListingReview, ListingReviewDecisionError } from "./marketplace-listing-review-service.js";
import { claimMarketplaceListingAppeal, decideMarketplaceListingAppeal, MarketplaceAppealError, recordMarketplaceListingAppealFinding } from "./services/marketplace-appeals.js";
import {
  claimMarketplaceListingReport, dismissMarketplaceListingReport, executeMarketplaceListingTakedown,
  getMarketplaceListingReportForStaff, isMarketplaceListingReportAssignedToStaff, listMarketplaceListingReports, MarketplaceReportError,
  recordMarketplaceListingReportFinding
} from "./services/marketplace-reports.js";

export interface StaffReviewRateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

interface StaffReviewAppOptions {
  db: Database;
  auth: BetterAuthInstance;
  allowedOrigins: string[];
  rateLimiter: StaffReviewRateLimitBinding;
  auditKeyring?: StaffAuditKeyring | null;
}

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

const STAFF_ANALYTICS_DAY_MS = 24 * 60 * 60 * 1_000;

function parseStaffAnalyticsRange(requestUrl: string) {
  const url = new URL(requestUrl);
  const allowed = new Set(["from", "to"]);
  for (const key of url.searchParams.keys()) if (!allowed.has(key)) return null;
  const fromValues = url.searchParams.getAll("from");
  const toValues = url.searchParams.getAll("to");
  if (fromValues.length !== 1 || toValues.length !== 1) return null;
  const fromDate = fromValues[0]!;
  const toDate = toValues[0]!;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) return null;
  const from = new Date(fromDate + "T00:00:00.000Z");
  const to = new Date(toDate + "T00:00:00.000Z");
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) return null;
  if (from.toISOString().slice(0, 10) !== fromDate || to.toISOString().slice(0, 10) !== toDate) return null;
  if (to.getTime() < from.getTime() || to.getTime() - from.getTime() > 89 * STAFF_ANALYTICS_DAY_MS) return null;
  return { from, to, toExclusive: new Date(to.getTime() + STAFF_ANALYTICS_DAY_MS) };
}

async function limitStaffAnalyticsQueries(rateLimiter: StaffReviewRateLimitBinding, staffPrincipalId: string) {
  try {
    const result = await rateLimiter.limit({ key: "staff-analytics:" + staffPrincipalId });
    if (!result.success) {
      return privateJson({ error: { code: "RATE_LIMITED", message: "Too many staff analytics queries. Please try again later." } }, 429);
    }
  } catch {
    return privateJson({ error: { code: "RATE_LIMIT_UNAVAILABLE", message: "Staff analytics query protection is temporarily unavailable." } }, 503);
  }
  return null;
}

export function projectListingAssignmentHistory(
  assignments: Array<{ status: string; assignedAt: Date; completedAt: Date | null; reason: string }>,
  events: Array<{ eventType: string; reasonCode: string | null; createdAt: Date }>
) {
  return {
    assignments: assignments.map((assignment) => ({
      status: assignment.status,
      assignedAt: assignment.assignedAt.toISOString(),
      completedAt: assignment.completedAt?.toISOString() ?? null,
      reason: assignment.reason
    })),
    events: events.map((event) => ({
      eventType: event.eventType,
      reasonCode: event.reasonCode,
      createdAt: event.createdAt.toISOString()
    }))
  };
}

/** Dedicated privileged review surface. Never mount this app on the developer Worker. */
export function projectStaffReportDetail(report: object, permissions: ReadonlySet<string>): Record<string, unknown> {
  const source = report as Record<string, unknown>;
  const canReadCopyright = permissions.has("globe.play.copyright.read");
  const canReadEvidence = permissions.has("globe.play.evidence.read");
  const {
    reporterCanonicalUserId: _reporterCanonicalUserId,
    evidence,
    copyrightNotice,
    events: rawEvents,
    ...safeReport
  } = source;
  void _reporterCanonicalUserId;
  const events = Array.isArray(rawEvents) ? rawEvents : [];
  return {
    ...safeReport,
    ...(canReadEvidence ? { evidence } : {}),
    ...(canReadCopyright ? { copyrightNotice } : {}),
    events: events.map((entry) => {
      const event = entry as Record<string, unknown>;
      const {
        actorCanonicalUserId: _actorCanonicalUserId,
        actorStaffPrincipalId: _actorStaffPrincipalId,
        evidence: eventEvidence,
        ...safeEvent
      } = event;
      void _actorCanonicalUserId;
      void _actorStaffPrincipalId;
      return {
        ...safeEvent,
        ...(canReadEvidence ? { evidence: eventEvidence } : {})
      };
    })
  };
}

export function createStaffReviewApp(options: StaffReviewAppOptions) {
  const app = new Hono();
  const origins = new Set(options.allowedOrigins);

  app.use("*", async (context, next) => {
    context.header("Cache-Control", "private, no-store, max-age=0");
    context.header("Pragma", "no-cache");
    context.header("Vary", "Origin, Cookie, Authorization");
    await next();
  });

  app.use("*", cors({
    origin: (origin) => origin && origins.has(origin) ? origin : "",
    allowHeaders: ["Content-Type", "Authorization", "X-Requested-With", "X-BG-Staff-Step-Up", "Idempotency-Key"],
    allowMethods: ["GET", "POST", "PATCH", "OPTIONS"],
    credentials: true,
    maxAge: 300
  }));

  app.use("*", async (context, next) => {
    if (context.req.path === "/health/live") {
      await next();
      return;
    }
    const method = context.req.method.toUpperCase();
    const origin = context.req.header("Origin");
    if (method !== "GET" && (!origin || !origins.has(origin))) {
      return privateJson({ error: { code: "ORIGIN_NOT_ALLOWED", message: "The request origin is not allowed." } }, 403);
    }
    if (origin && !origins.has(origin)) {
      return privateJson({ error: { code: "ORIGIN_NOT_ALLOWED", message: "The request origin is not allowed." } }, 403);
    }
    const ip = context.req.header("CF-Connecting-IP") ?? "unknown";
    try {
      const result = await options.rateLimiter.limit({ key: "ip:" + ip + ":staff-review" });
      if (!result.success) {
        return privateJson({ error: { code: "RATE_LIMITED", message: "Too many staff review requests." } }, 429);
      }
    } catch {
      return privateJson({ error: { code: "RATE_LIMIT_UNAVAILABLE", message: "The staff review service is temporarily unavailable." } }, 503);
    }
    await next();
  });

  app.get("/health/live", (context) => context.json({ status: "ok", service: "globe-play-staff-review" }));
  app.get("/health/ready", async () => {
    try {
      await options.db.execute(sql`select 1`);
      return privateJson({ status: "ready", database: "reachable" });
    } catch {
      return privateJson({ status: "not_ready", database: "unavailable" }, 503);
    }
  });

  const supportRoutes = new Hono<{ Variables: StaffAuthVariables }>();

  supportRoutes.get("/support-cases", createRequireStaffPermission(options.db, options.auth, "globe.play.support.read"), async (context) => {
    const rawLimit = context.req.query("limit");
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return privateJson({ error: { code: "INVALID_LIMIT", message: "Limit must be an integer between 1 and 100." } }, 400);
    }
    const status = context.req.query("status");
    if (status && !["open", "in_progress", "waiting_requester", "waiting_internal", "escalated", "resolved", "closed"].includes(status)) {
      return privateJson({ error: { code: "INVALID_STATUS", message: "The support case status is invalid." } }, 400);
    }
    const staff = context.get("staffAuth");
    const canReadRestricted = staff.permissions.has("globe.play.evidence.read");
    const auditKeyring = options.auditKeyring;
    if (canReadRestricted && !auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
    const rawBefore = context.req.query("before");
    const before = rawBefore ? new Date(rawBefore) : undefined;
    if (before && Number.isNaN(before.getTime())) return privateJson({ error: { code: "INVALID_CURSOR", message: "The before cursor must be an ISO timestamp." } }, 400);
    const data = await listStaffSupportCases(options.db, { limit, status: status as never, before, canReadRestricted });
    if (canReadRestricted && auditKeyring) {
      await options.db.transaction(async (tx) => appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
        actorStaffId: staff.staffPrincipalId,
        action: "globe.play.support.restricted_queue.read",
        reason: "Read the support queue with restricted case visibility.",
        requestId: context.req.header("CF-Ray") ?? undefined,
        metadata: { returnedCases: data.length, statusFilter: status ?? null, before: before?.toISOString() ?? null },
        now: new Date()
      }));
    }
    return privateJson({ data });
  });

  supportRoutes.get("/support-cases/:caseId", createRequireStaffPermission(options.db, options.auth, "globe.play.support.read"), async (context) => {
    const auditKeyring = options.auditKeyring;
    if (!auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
    try {
      const staff = context.get("staffAuth");
      const data = await getStaffSupportCase(options.db, context.req.param("caseId"), {
        canReadRestricted: staff.permissions.has("globe.play.evidence.read"),
        staffPrincipalId: staff.staffPrincipalId,
        auditKeyring,
        requestId: context.req.header("CF-Ray") ?? undefined
      });
      return privateJson({ data });
    } catch (error) {
      if (error instanceof SupportCaseServiceError) return privateJson({ error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : error.code === "FORBIDDEN" ? 403 : 400);
      throw error;
    }
  });

  supportRoutes.post("/support-cases/:caseId/messages", createRequireStaffPermission(options.db, options.auth, "globe.play.support.respond"), async (context) => {
    const auditKeyring = options.auditKeyring;
    if (!auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
    const body = await context.req.json().catch(() => null) as { body?: unknown; visibility?: unknown } | null;
    if (!body || typeof body.body !== "string" || (body.visibility !== "requester" && body.visibility !== "internal")) {
      return privateJson({ error: { code: "INVALID_INPUT", message: "A message body and valid visibility are required." } }, 400);
    }
    try {
      const result = await appendStaffSupportMessage(options.db, {
        caseId: context.req.param("caseId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId,
        body: body.body, visibility: body.visibility, idempotencyKey: context.req.header("Idempotency-Key") ?? "",
        canReadRestricted: context.get("staffAuth").permissions.has("globe.play.evidence.read"),
        requestId: context.req.header("CF-Ray") ?? undefined,
        auditKeyring
      });
      return privateJson({ data: result }, result.replayed ? 200 : 201);
    } catch (error) {
      if (error instanceof SupportCaseServiceError) {
        const status = error.code === "NOT_FOUND" ? 404 : error.code === "FORBIDDEN" ? 403 : error.code === "CONFLICT" ? 409 : 400;
        return privateJson({ error: { code: error.code, message: error.message } }, status);
      }
      throw error;
    }
  });

  supportRoutes.post("/support-cases/:caseId/assignment", createRequireStaffPermission(options.db, options.auth, "globe.play.support.assign"), async (context) => {
    const auditKeyring = options.auditKeyring;
    if (!auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
    const body = await context.req.json().catch(() => null) as { assigneeStaffPrincipalId?: unknown; expectedVersion?: unknown } | null;
    if (!body || typeof body.assigneeStaffPrincipalId !== "string" || typeof body.expectedVersion !== "number") {
      return privateJson({ error: { code: "INVALID_INPUT", message: "An assignee staff principal and expectedVersion are required." } }, 400);
    }
    try {
      const result = await assignStaffSupportCase(options.db, {
        caseId: context.req.param("caseId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId,
        assigneeStaffPrincipalId: body.assigneeStaffPrincipalId, expectedVersion: body.expectedVersion,
        idempotencyKey: context.req.header("Idempotency-Key") ?? "",
        requestId: context.req.header("CF-Ray") ?? undefined,
        canReadRestricted: context.get("staffAuth").permissions.has("globe.play.evidence.read"),
        auditKeyring
      });
      return privateJson({ data: result }, result.replayed ? 200 : 201);
    } catch (error) {
      if (error instanceof SupportCaseServiceError) {
        const status = error.code === "NOT_FOUND" ? 404 : error.code === "FORBIDDEN" ? 403 : error.code === "CONFLICT" ? 409 : 400;
        return privateJson({ error: { code: error.code, message: error.message } }, status);
      }
      throw error;
    }
  });

  supportRoutes.post("/support-cases/:caseId/transitions", async (context, next) => {
    const body = await context.req.json().catch(() => null) as { action?: unknown } | null;
    if (body?.action === "start" || body?.action === "wait_for_requester" || body?.action === "wait_for_internal" || body?.action === "resolve") {
      return createRequireStaffPermission(options.db, options.auth, "globe.play.support.respond")(context, next);
    }
    return createRequireStaffPermission(options.db, options.auth, "globe.play.support.assign")(context, next);
  }, async (context) => {
    const auditKeyring = options.auditKeyring;
    if (!auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
    const body = await context.req.json().catch(() => null) as { action?: unknown; expectedVersion?: unknown; reasonCode?: unknown } | null;
    if (!body || typeof body.action !== "string" || typeof body.expectedVersion !== "number" || typeof body.reasonCode !== "string") {
      return privateJson({ error: { code: "INVALID_INPUT", message: "Action, expectedVersion and reasonCode are required." } }, 400);
    }
    try {
      const result = await transitionStaffSupportCase(options.db, {
        caseId: context.req.param("caseId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId,
        action: body.action as never, expectedVersion: body.expectedVersion,
        permissions: context.get("staffAuth").permissions, reasonCode: body.reasonCode,
        canReadRestricted: context.get("staffAuth").permissions.has("globe.play.evidence.read"),
        idempotencyKey: context.req.header("Idempotency-Key") ?? "", requestId: context.req.header("CF-Ray") ?? undefined,
        auditKeyring
      });
      return privateJson({ data: result });
    } catch (error) {
      if (error instanceof SupportCaseServiceError) {
        const status = error.code === "NOT_FOUND" ? 404 : error.code === "FORBIDDEN" ? 403 : error.code === "CONFLICT" ? 409 : 400;
        return privateJson({ error: { code: error.code, message: error.message } }, status);
      }
      throw error;
    }
  });

  supportRoutes.post("/audit/verify", createRequireStaffPermission(options.db, options.auth, "globe.play.audit.read"), async (context) => {
    const auditKeyring = options.auditKeyring;
    if (!auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
    const rows = await options.db.select({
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
      return privateJson({ error: { code: "AUDIT_CHAIN_TOO_LARGE", message: "The audit chain exceeds the bounded online verification window." } }, 413);
    }
    const legacyRows = await options.db.select({ count: sql<number>`count(*)::int` }).from(staffAuditEvents)
      .where(isNull(staffAuditEvents.chainSequence));
    const legacyUnchainedEvents = legacyRows[0]?.count ?? 0;
    const verification = await verifyStaffAuditChain(rows, auditKeyring);
    if (!verification.valid) {
      return privateJson({ data: { valid: false, checked: verification.checked, lastSequence: verification.lastSequence, failure: verification.failure } }, 409);
    }
    const staffPrincipalId = context.get("staffAuth").staffPrincipalId;
    await options.db.transaction(async (tx) => appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
      actorStaffId: staffPrincipalId,
      action: "globe.play.audit.chain.verified",
      reason: "Staff audit chain integrity verification completed.",
      requestId: context.req.header("CF-Ray") ?? undefined,
      metadata: { verifiedThroughSequence: verification.lastSequence, checkedEvents: verification.checked, legacyUnchainedEvents },
      now: new Date()
    }));
    return privateJson({ data: { valid: true, checked: verification.checked, verifiedThroughSequence: verification.lastSequence, legacyUnchainedEvents, failure: null } });
  });

  const listingRoutes = new Hono<{ Variables: StaffAuthVariables }>();
  listingRoutes.use("*", createRequireStaffPermission(options.db, options.auth, "globe.play.listing.read"));

  listingRoutes.get("/submissions", async (context) => {
    const rawLimit = context.req.query("limit");
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return privateJson({ error: { code: "INVALID_LIMIT", message: "Limit must be an integer between 1 and 100." } }, 400);
    }
    const rawAssignmentFilter = context.req.query("assignment") ?? "all";
    if (!["all", "mine", "assigned", "unassigned"].includes(rawAssignmentFilter)) {
      return privateJson({ error: { code: "INVALID_ASSIGNMENT_FILTER", message: "Assignment filter must be all, mine, assigned or unassigned." } }, 400);
    }
    const assignmentFilter = rawAssignmentFilter as "all" | "mine" | "assigned" | "unassigned";
    const activeAssignments = options.db.select({ submissionId: appListingReviewAssignments.submissionId })
      .from(appListingReviewAssignments).where(eq(appListingReviewAssignments.status, "active"));
    const assignmentCondition = assignmentFilter === "mine"
      ? inArray(appListingSubmissions.id, options.db.select({ submissionId: appListingReviewAssignments.submissionId }).from(appListingReviewAssignments).where(and(eq(appListingReviewAssignments.status, "active"), eq(appListingReviewAssignments.reviewerStaffPrincipalId, context.get("staffAuth").staffPrincipalId))))
      : assignmentFilter === "assigned"
        ? inArray(appListingSubmissions.id, activeAssignments)
        : assignmentFilter === "unassigned"
          ? notInArray(appListingSubmissions.id, activeAssignments)
          : undefined;
    const rows = await options.db.select({
      id: appListingSubmissions.id,
      appId: appListingSubmissions.appId,
      appSlug: apps.slug,
      appType: apps.appType,
      submissionNumber: appListingSubmissions.submissionNumber,
      status: appListingSubmissions.status,
      submittedAt: appListingSubmissions.submittedAt,
      submittedByCanonicalUserId: appListingSubmissions.submittedByCanonicalUserId,
      revisionCount: appListingSubmissions.revisionCount,
      snapshotChecksum: appListingSubmissions.snapshotChecksum
    }).from(appListingSubmissions)
      .innerJoin(apps, eq(appListingSubmissions.appId, apps.id))
      .where(and(inArray(appListingSubmissions.status, ["submitted", "in_review"]), assignmentCondition))
      .orderBy(desc(appListingSubmissions.submittedAt), desc(appListingSubmissions.id))
      .limit(limit);
    return privateJson({ data: rows.map((row) => ({ ...row, submittedAt: row.submittedAt.toISOString() })) });
  });

  listingRoutes.get("/submissions/:submissionId", async (context) => {
    const submissionId = context.req.param("submissionId");
    if (!isUuidV7(submissionId)) {
      return privateJson({ error: { code: "NOT_FOUND", message: "The listing submission was not found." } }, 404);
    }
    const [submission] = await options.db.select({
      id: appListingSubmissions.id,
      appId: appListingSubmissions.appId,
      appSlug: apps.slug,
      submissionNumber: appListingSubmissions.submissionNumber,
      status: appListingSubmissions.status,
      snapshot: appListingSubmissions.snapshot,
      snapshotChecksum: appListingSubmissions.snapshotChecksum,
      revisionCount: appListingSubmissions.revisionCount,
      submittedAt: appListingSubmissions.submittedAt,
      submittedByCanonicalUserId: appListingSubmissions.submittedByCanonicalUserId
    }).from(appListingSubmissions)
      .innerJoin(apps, eq(appListingSubmissions.appId, apps.id))
      .where(eq(appListingSubmissions.id, submissionId))
      .limit(1);
    if (!submission) {
      return privateJson({ error: { code: "NOT_FOUND", message: "The listing submission was not found." } }, 404);
    }
    const events = await options.db.select({
      id: appListingReviewEvents.id,
      actorStaffPrincipalId: appListingReviewEvents.actorStaffPrincipalId,
      eventType: appListingReviewEvents.eventType,
      reasonCode: appListingReviewEvents.reasonCode,
      note: appListingReviewEvents.note,
      evidence: appListingReviewEvents.evidence,
      createdAt: appListingReviewEvents.createdAt
    }).from(appListingReviewEvents)
      .where(eq(appListingReviewEvents.submissionId, submissionId))
      .orderBy(desc(appListingReviewEvents.createdAt))
      .limit(100);
    return privateJson({
      data: {
        ...submission,
        submittedAt: submission.submittedAt.toISOString(),
        events: events.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() }))
      }
    });
  });

  listingRoutes.get("/submissions/:submissionId/assignment-history", async (context) => {
    const submissionId = context.req.param("submissionId");
    if (!isUuidV7(submissionId)) {
      return privateJson({ error: { code: "NOT_FOUND", message: "The listing submission was not found." } }, 404);
    }
    const [submission] = await options.db.select({ id: appListingSubmissions.id })
      .from(appListingSubmissions).where(eq(appListingSubmissions.id, submissionId)).limit(1);
    if (!submission) {
      return privateJson({ error: { code: "NOT_FOUND", message: "The listing submission was not found." } }, 404);
    }
    const [assignments, events] = await Promise.all([
      options.db.select({
        status: appListingReviewAssignments.status,
        assignedAt: appListingReviewAssignments.assignedAt,
        completedAt: appListingReviewAssignments.completedAt,
        reason: appListingReviewAssignments.reason
      }).from(appListingReviewAssignments)
        .where(eq(appListingReviewAssignments.submissionId, submissionId))
        .orderBy(desc(appListingReviewAssignments.assignedAt)).limit(100),
      options.db.select({
        eventType: appListingReviewEvents.eventType,
        reasonCode: appListingReviewEvents.reasonCode,
        createdAt: appListingReviewEvents.createdAt
      }).from(appListingReviewEvents)
        .where(and(eq(appListingReviewEvents.submissionId, submissionId), eq(appListingReviewEvents.eventType, "assigned")))
        .orderBy(desc(appListingReviewEvents.createdAt)).limit(100)
    ]);
    return privateJson({ data: projectListingAssignmentHistory(assignments, events) });
  });

  listingRoutes.post(
    "/submissions/:submissionId/claim",
    createRequireStaffPermission(options.db, options.auth, "globe.play.listing.review"),
    async (context) => {
      const submissionId = context.req.param("submissionId");
      if (!isUuidV7(submissionId)) {
        return privateJson({ error: { code: "NOT_FOUND", message: "The listing submission was not found." } }, 404);
      }
      const body = await context.req.json().catch(() => null) as { reason?: unknown } | null;
      if (!body || typeof body.reason !== "string") {
        return privateJson({ error: { code: "INVALID_INPUT", message: "A claim reason is required." } }, 400);
      }
      try {
        const result = await claimListingReview(options.db, {
          submissionId,
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          reason: body.reason
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, 201);
      } catch (error) {
        if (error instanceof ListingReviewAssignmentError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "ALREADY_ASSIGNED" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );


  listingRoutes.post(
    "/submissions/:submissionId/findings",
    createRequireStaffPermission(options.db, options.auth, "globe.play.listing.review"),
    async (context) => {
      const submissionId = context.req.param("submissionId");
      if (!isUuidV7(submissionId)) {
        return privateJson({ error: { code: "NOT_FOUND", message: "The listing submission was not found." } }, 404);
      }
      const body = await context.req.json().catch(() => null) as {
        reasonCode?: unknown; note?: unknown; evidence?: unknown;
      } | null;
      const idempotencyKey = context.req.header("Idempotency-Key") ?? "";
      if (!body || typeof body.reasonCode !== "string" || typeof body.note !== "string" ||
          (body.evidence !== undefined && (!body.evidence || typeof body.evidence !== "object" || Array.isArray(body.evidence)))) {
        return privateJson({ error: { code: "INVALID_INPUT", message: "A reason code, finding note and optional evidence object are required." } }, 400);
      }
      try {
        const result = await recordListingReviewFinding(options.db, {
          submissionId,
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey,
          reasonCode: body.reasonCode,
          note: body.note,
          evidence: body.evidence as Record<string, unknown> | undefined
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof ListingReviewFindingError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "NOT_ASSIGNED" ? 403
            : error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );


  listingRoutes.post(
    "/submissions/:submissionId/decision",
    createRequireStaffPermissionWithStepUp(options.db, options.auth, "globe.play.listing.approve"),
    async (context) => {
      const submissionId = context.req.param("submissionId");
      if (!isUuidV7(submissionId)) {
        return privateJson({ error: { code: "NOT_FOUND", message: "The listing submission was not found." } }, 404);
      }
      const body = await context.req.json().catch(() => null) as {
        decision?: unknown; reasonCode?: unknown; note?: unknown;
      } | null;
      if (!body || (body.decision !== "approved" && body.decision !== "rejected") ||
          typeof body.reasonCode !== "string" || typeof body.note !== "string") {
        return privateJson({ error: { code: "INVALID_INPUT", message: "A supported decision, reason code and decision note are required." } }, 400);
      }
      try {
        const result = await decideListingReview(options.db, {
          submissionId,
          approverStaffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          decision: body.decision,
          reasonCode: body.reasonCode,
          note: body.note
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof ListingReviewDecisionError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "NOT_ASSIGNED" ? 403
            : error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );

  listingRoutes.post(
    "/submissions/:submissionId/request-changes",
    createRequireStaffPermission(options.db, options.auth, "globe.play.listing.review"),
    async (context) => {
      const submissionId = context.req.param("submissionId");
      if (!isUuidV7(submissionId)) {
        return privateJson({ error: { code: "NOT_FOUND", message: "The listing submission was not found." } }, 404);
      }
      const body = await context.req.json().catch(() => null) as { reasonCode?: unknown; note?: unknown } | null;
      if (!body || typeof body.reasonCode !== "string" || typeof body.note !== "string") {
        return privateJson({ error: { code: "INVALID_INPUT", message: "A reason code and change request note are required." } }, 400);
      }
      try {
        const result = await requestListingChanges(options.db, {
          submissionId,
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          reasonCode: body.reasonCode,
          note: body.note
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof ListingReviewChangesRequestedError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "NOT_ASSIGNED" ? 403
            : error.code === "IDEMPOTENCY_CONFLICT" || error.code === "DRAFT_EXISTS" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );

  const appealRoutes = new Hono<{ Variables: StaffAuthVariables }>();
  appealRoutes.use("*", createRequireStaffPermission(options.db, options.auth, "globe.play.appeal.read"));

  appealRoutes.get("/appeals", async (context) => {
    const rawLimit = context.req.query("limit");
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      return privateJson({ error: { code: "INVALID_LIMIT", message: "Limit must be an integer between 1 and 100." } }, 400);
    }
    const rawAssignmentFilter = context.req.query("assignment") ?? "all";
    if (!["all", "mine", "assigned", "unassigned"].includes(rawAssignmentFilter)) {
      return privateJson({ error: { code: "INVALID_ASSIGNMENT_FILTER", message: "Assignment filter must be all, mine, assigned or unassigned." } }, 400);
    }
    const assignmentFilter = rawAssignmentFilter as "all" | "mine" | "assigned" | "unassigned";
    const staffPrincipalId = context.get("staffAuth").staffPrincipalId;
    const assignmentCondition = assignmentFilter === "mine"
      ? eq(appListingAppeals.assignedToStaffPrincipalId, staffPrincipalId)
      : assignmentFilter === "assigned"
        ? isNotNull(appListingAppeals.assignedToStaffPrincipalId)
        : assignmentFilter === "unassigned"
          ? isNull(appListingAppeals.assignedToStaffPrincipalId)
          : undefined;
    const rows = await options.db.select({
      id: appListingAppeals.id,
      submissionId: appListingAppeals.submissionId,
      appId: appListingAppeals.appId,
      reason: appListingAppeals.reason,
      status: appListingAppeals.status,
      assigned: sql`${appListingAppeals.assignedToStaffPrincipalId} IS NOT NULL`,
      createdAt: appListingAppeals.createdAt
    }).from(appListingAppeals)
      .where(and(eq(appListingAppeals.status, "open"), assignmentCondition))
      .orderBy(desc(appListingAppeals.createdAt), desc(appListingAppeals.id))
      .limit(limit);
    return privateJson({ data: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })) });
  });

  appealRoutes.get("/appeals/:appealId", async (context) => {
    const appealId = context.req.param("appealId");
    if (!isUuidV7(appealId)) return privateJson({ error: { code: "NOT_FOUND", message: "The listing appeal was not found." } }, 404);
    const staff = context.get("staffAuth");
    const canReadEvidence = staff.permissions.has("globe.play.evidence.read");
    if (canReadEvidence) {
      const auditKeyring = options.auditKeyring;
      if (!auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
      const now = new Date();
      await options.db.transaction(async (tx) => appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
        actorStaffId: staff.staffPrincipalId,
        action: "globe.play.evidence.read",
        reason: "Read restricted appeal evidence metadata for an authorized appeal review.",
        metadata: { appealId },
        now
      }));
    }
    const [appeal] = await options.db.select({
      id: appListingAppeals.id,
      submissionId: appListingAppeals.submissionId,
      appId: appListingAppeals.appId,
      reason: appListingAppeals.reason,
      ...(canReadEvidence ? { evidence: appListingAppeals.evidence } : {}),
      status: appListingAppeals.status,
      assigned: sql`${appListingAppeals.assignedToStaffPrincipalId} IS NOT NULL`,
      assignedToStaffPrincipalId: appListingAppeals.assignedToStaffPrincipalId,
      assignedAt: appListingAppeals.assignedAt,
      decisionCode: appListingAppeals.decisionCode,
      decisionNote: appListingAppeals.decisionNote,
      decidedAt: appListingAppeals.decidedAt,
      createdAt: appListingAppeals.createdAt,
      updatedAt: appListingAppeals.updatedAt
    }).from(appListingAppeals).where(eq(appListingAppeals.id, appealId)).limit(1);
    if (!appeal) return privateJson({ error: { code: "NOT_FOUND", message: "The listing appeal was not found." } }, 404);
    const events = await options.db.select({
      id: appListingAppealEvents.id,
      eventType: appListingAppealEvents.eventType,
      reasonCode: appListingAppealEvents.reasonCode,
      note: appListingAppealEvents.note,
      ...(canReadEvidence ? { evidence: appListingAppealEvents.evidence } : {}),
      createdAt: appListingAppealEvents.createdAt
    }).from(appListingAppealEvents)
      .where(eq(appListingAppealEvents.appealId, appealId))
      .orderBy(desc(appListingAppealEvents.createdAt))
      .limit(100);
    const { assignedToStaffPrincipalId, ...safeAppeal } = appeal;
    return privateJson({
      data: {
        ...safeAppeal,
        assignedToCurrentStaff: assignedToStaffPrincipalId === staff.staffPrincipalId,
        assignedAt: appeal.assignedAt?.toISOString() ?? null,
        createdAt: appeal.createdAt.toISOString(),
        updatedAt: appeal.updatedAt.toISOString(),
        decidedAt: appeal.decidedAt?.toISOString() ?? null,
        events: events.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() }))
      }
    });
  });

  appealRoutes.post(
    "/appeals/:appealId/claim",
    createRequireStaffPermission(options.db, options.auth, "globe.play.appeal.decide"),
    async (context) => {
      const appealId = context.req.param("appealId");
      if (!isUuidV7(appealId)) return privateJson({ error: { code: "NOT_FOUND", message: "The listing appeal was not found." } }, 404);
      const body = await context.req.json().catch(() => null) as { reason?: unknown } | null;
      if (!body || typeof body.reason !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "A claim reason is required." } }, 400);
      try {
        const result = await claimMarketplaceListingAppeal(options.db, {
          appealId,
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          reason: body.reason
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof MarketplaceAppealError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "FORBIDDEN" ? 403
            : error.code === "CONFLICT" || error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );

  appealRoutes.post(
    "/appeals/:appealId/findings",
    createRequireStaffPermission(options.db, options.auth, "globe.play.appeal.decide"),
    async (context) => {
      const appealId = context.req.param("appealId");
      if (!isUuidV7(appealId)) return privateJson({ error: { code: "NOT_FOUND", message: "The listing appeal was not found." } }, 404);
      const body = await context.req.json().catch(() => null) as {
        reasonCode?: unknown; note?: unknown; evidence?: unknown;
      } | null;
      if (!body || typeof body.reasonCode !== "string" || typeof body.note !== "string" ||
          (body.evidence !== undefined && (!body.evidence || typeof body.evidence !== "object" || Array.isArray(body.evidence)))) {
        return privateJson({ error: { code: "INVALID_INPUT", message: "An appeal finding reason, note and object evidence are required." } }, 400);
      }
      try {
        const result = await recordMarketplaceListingAppealFinding(options.db, {
          appealId,
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          reasonCode: body.reasonCode,
          note: body.note,
          evidence: body.evidence as Record<string, unknown> | undefined
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof MarketplaceAppealError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "FORBIDDEN" ? 403
            : error.code === "CONFLICT" || error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );

  appealRoutes.post(
    "/appeals/:appealId/decision",
    createRequireStaffPermissionWithStepUp(options.db, options.auth, "globe.play.appeal.decide"),
    async (context) => {
      const appealId = context.req.param("appealId");
      if (!isUuidV7(appealId)) return privateJson({ error: { code: "NOT_FOUND", message: "The listing appeal was not found." } }, 404);
      const body = await context.req.json().catch(() => null) as {
        outcome?: unknown; reasonCode?: unknown; note?: unknown;
      } | null;
      if (!body || (body.outcome !== "upheld" && body.outcome !== "overturned") ||
          typeof body.reasonCode !== "string" || typeof body.note !== "string") {
        return privateJson({ error: { code: "INVALID_INPUT", message: "An appeal outcome, reason code and decision note are required." } }, 400);
      }
      try {
        const result = await decideMarketplaceListingAppeal(options.db, {
          appealId,
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          outcome: body.outcome,
          reasonCode: body.reasonCode,
          note: body.note
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof MarketplaceAppealError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "FORBIDDEN" ? 403
            : error.code === "CONFLICT" || error.code === "IDEMPOTENCY_CONFLICT" ? 409
            : error.code === "FOUR_EYES_REQUIRED" ? 403 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );



  appealRoutes.post("/review-appeals/:appealId/claim", createRequireStaffPermission(options.db, options.auth, "globe.play.review.appeal.decide"), async (context) => {
    const body = await context.req.json().catch(() => null) as { reason?: unknown } | null;
    if (!body || typeof body.reason !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "A claim reason is required." } }, 400);
    try { return privateJson({ data: await claimReviewAppeal(options.db, { appealId: context.req.param("appealId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId, idempotencyKey: context.req.header("Idempotency-Key") ?? "", reason: body.reason , auditKeyring: options.auditKeyring!}) }, 201); }
    catch (error) { if (error instanceof ReviewAppealError) return privateJson({ error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : error.code === "FOUR_EYES_REQUIRED" ? 403 : 422); throw error; }
  });
  appealRoutes.post("/review-appeals/:appealId/findings", createRequireStaffPermission(options.db, options.auth, "globe.play.review.appeal.decide"), async (context) => {
    const body = await context.req.json().catch(() => null) as { reasonCode?: unknown; note?: unknown } | null;
    if (!body || typeof body.reasonCode !== "string" || typeof body.note !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "A finding reason and note are required." } }, 400);
    try { return privateJson({ data: await recordReviewAppealFinding(options.db, { appealId: context.req.param("appealId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId, idempotencyKey: context.req.header("Idempotency-Key") ?? "", reasonCode: body.reasonCode, note: body.note , auditKeyring: options.auditKeyring!}) }, 201); }
    catch (error) { if (error instanceof ReviewAppealError) return privateJson({ error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : error.code === "FOUR_EYES_REQUIRED" ? 403 : 422); throw error; }
  });
  appealRoutes.post("/review-appeals/:appealId/decision", createRequireStaffPermissionWithStepUp(options.db, options.auth, "globe.play.review.appeal.decide"), async (context) => {
    const body = await context.req.json().catch(() => null) as { outcome?: unknown; reasonCode?: unknown; note?: unknown } | null;
    if (!body || (body.outcome !== "upheld" && body.outcome !== "overturned") || typeof body.reasonCode !== "string" || typeof body.note !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "An appeal outcome, reason code and decision note are required." } }, 400);
    try { return privateJson({ data: await decideReviewAppeal(options.db, { appealId: context.req.param("appealId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId, idempotencyKey: context.req.header("Idempotency-Key") ?? "", outcome: body.outcome, reasonCode: body.reasonCode, note: body.note , auditKeyring: options.auditKeyring!}) }); }
    catch (error) { if (error instanceof ReviewAppealError) return privateJson({ error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : error.code === "FOUR_EYES_REQUIRED" || error.code === "FORBIDDEN" ? 403 : 422); throw error; }
  });

  const reportRoutes = new Hono<{ Variables: StaffAuthVariables }>();
  reportRoutes.use("*", createRequireStaffPermission(options.db, options.auth, "globe.play.report.read"));

  reportRoutes.get("/", async (context) => {
    const rawLimit = context.req.query("limit");
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    const rawQueue = context.req.query("queue") ?? "reports";
    if (rawQueue !== "reports" && rawQueue !== "copyright" && rawQueue !== "takedowns") {
      return privateJson({ error: { code: "INVALID_INPUT", message: "The report queue is invalid." } }, 400);
    }
    try {
      const rawAssignmentFilter = context.req.query("assignment") ?? "all";
      if (!["all", "mine", "assigned", "unassigned"].includes(rawAssignmentFilter)) {
        return privateJson({ error: { code: "INVALID_ASSIGNMENT_FILTER", message: "Assignment filter must be all, mine, assigned or unassigned." } }, 400);
      }
      const assignmentFilter = rawAssignmentFilter as "all" | "mine" | "assigned" | "unassigned";
      const reports = await listMarketplaceListingReports(
        options.db, limit, rawQueue, assignmentFilter, context.get("staffAuth").staffPrincipalId
      );
      return privateJson({ data: reports.map((report) => ({
        ...report,
        createdAt: report.createdAt.toISOString(),
        takedownAt: report.takedownAt?.toISOString() ?? null
      })) });
    } catch (error) {
      if (error instanceof MarketplaceReportError) {
        return privateJson({ error: { code: error.code, message: error.message } }, 400);
      }
      throw error;
    }
  });

  reportRoutes.get("/:reportId", async (context) => {
    try {
      const reportId = context.req.param("reportId");
      const staff = context.get("staffAuth");
      const assignedToCurrentStaff = await isMarketplaceListingReportAssignedToStaff(
        options.db, reportId, staff.staffPrincipalId
      );
      const canReadCopyright = assignedToCurrentStaff && staff.permissions.has("globe.play.copyright.read");
      const canReadEvidence = assignedToCurrentStaff && staff.permissions.has("globe.play.evidence.read");
      const restrictedReads: Array<{ action: string; reason: string }> = [];
      if (canReadCopyright) restrictedReads.push({
        action: "globe.play.copyright.read",
        reason: "Read restricted copyright claimant notice fields for an assigned report."
      });
      if (canReadEvidence) restrictedReads.push({
        action: "globe.play.evidence.read",
        reason: "Read restricted report evidence metadata for an assigned report."
      });
      if (restrictedReads.length > 0) {
        const auditKeyring = options.auditKeyring;
        if (!auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff audit signing is not configured." } }, 503);
        const now = new Date();
        await options.db.transaction(async (tx) => {
          for (const read of restrictedReads) {
            await appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
              actorStaffId: staff.staffPrincipalId,
              action: read.action,
              reason: read.reason,
              metadata: { reportId },
              now
            });
          }
        });
      }
      const report = await getMarketplaceListingReportForStaff(options.db, reportId, {
        includeEvidence: canReadEvidence,
        includeCopyrightNotice: canReadCopyright,
        staffPrincipalId: staff.staffPrincipalId
      });
      const projected = projectStaffReportDetail(report, staff.permissions);
      return privateJson({
        data: {
          ...projected,
          createdAt: report.createdAt.toISOString(),
          updatedAt: report.updatedAt.toISOString(),
          resolvedAt: report.resolvedAt?.toISOString() ?? null,
          takedownAt: report.takedownAt?.toISOString() ?? null,
          restoredAt: report.restoredAt?.toISOString() ?? null,
          events: (projected.events as Array<Record<string, unknown>>).map((event) => ({
            ...event,
            createdAt: event.createdAt instanceof Date ? event.createdAt.toISOString() : event.createdAt
          }))
        }
      });
    } catch (error) {
      if (error instanceof MarketplaceReportError) {
        return privateJson({ error: { code: error.code, message: error.message } }, 404);
      }
      throw error;
    }
  });

  reportRoutes.post(
    "/:reportId/claim",
    createRequireStaffPermission(options.db, options.auth, "globe.play.report.review"),
    async (context) => {
      try {
        const result = await claimMarketplaceListingReport(options.db, {
          reportId: context.req.param("reportId"),
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey: context.req.header("Idempotency-Key") ?? ""
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof MarketplaceReportError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "ALREADY_ASSIGNED" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );

  reportRoutes.post(
    "/:reportId/findings",
    createRequireStaffPermission(options.db, options.auth, "globe.play.report.review"),
    async (context) => {
      const body = await context.req.json().catch(() => null) as { reasonCode?: unknown; note?: unknown; evidence?: unknown } | null;
      if (!body || typeof body.reasonCode !== "string" || typeof body.note !== "string" ||
          (body.evidence !== undefined && (!body.evidence || typeof body.evidence !== "object" || Array.isArray(body.evidence)))) {
        return privateJson({ error: { code: "INVALID_INPUT", message: "A finding reason, note and optional evidence object are required." } }, 400);
      }
      try {
        const result = await recordMarketplaceListingReportFinding(options.db, {
          reportId: context.req.param("reportId"),
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          reasonCode: body.reasonCode,
          note: body.note,
          evidence: body.evidence as Record<string, unknown> | undefined
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof MarketplaceReportError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "NOT_ASSIGNED" ? 403
            : error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );

  reportRoutes.post(
    "/:reportId/dismiss",
    createRequireStaffPermission(options.db, options.auth, "globe.play.report.review"),
    async (context) => {
      const body = await context.req.json().catch(() => null) as { reasonCode?: unknown; note?: unknown } | null;
      if (!body || typeof body.reasonCode !== "string" || typeof body.note !== "string") {
        return privateJson({ error: { code: "INVALID_INPUT", message: "A dismissal reason and note are required." } }, 400);
      }
      try {
        const result = await dismissMarketplaceListingReport(options.db, {
          reportId: context.req.param("reportId"),
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          reasonCode: body.reasonCode,
          note: body.note
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof MarketplaceReportError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "NOT_ASSIGNED" ? 403
            : error.code === "IDEMPOTENCY_CONFLICT" || error.code === "INVALID_STATE" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );

  reportRoutes.post(
    "/:reportId/takedown",
    createRequireStaffPermissionWithStepUp(options.db, options.auth, "globe.play.listing.takedown"),
    async (context) => {
      const body = await context.req.json().catch(() => null) as { reasonCode?: unknown; note?: unknown } | null;
      if (!body || typeof body.reasonCode !== "string" || typeof body.note !== "string") {
        return privateJson({ error: { code: "INVALID_INPUT", message: "A takedown reason and decision note are required." } }, 400);
      }
      try {
        const result = await executeMarketplaceListingTakedown(options.db, {
          reportId: context.req.param("reportId"),
          staffPrincipalId: context.get("staffAuth").staffPrincipalId,
          idempotencyKey: context.req.header("Idempotency-Key") ?? "",
          reasonCode: body.reasonCode,
          note: body.note
        , auditKeyring: options.auditKeyring!});
        return privateJson({ data: result }, result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof MarketplaceReportError) {
          const status = error.code === "NOT_FOUND" ? 404
            : error.code === "INVALID_INPUT" ? 400
            : error.code === "FOUR_EYES_REQUIRED" ? 403
            : error.code === "IDEMPOTENCY_CONFLICT" || error.code === "INVALID_STATE" ? 409 : 422;
          return privateJson({ error: { code: error.code, message: error.message } }, status);
        }
        throw error;
      }
    }
  );



  const reviewRoutes = new Hono<{ Variables: StaffAuthVariables }>();
  reviewRoutes.use("*", createRequireStaffPermission(options.db, options.auth, "globe.play.review.read"));

  reviewRoutes.get("/reviews", async (context) => {
    const rawLimit = context.req.query("limit");
    const limit = rawLimit === undefined ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return privateJson({ error: { code: "INVALID_LIMIT", message: "Limit must be an integer between 1 and 100." } }, 400);
    const assignment = context.req.query("assignment") ?? "all";
    if (!["all", "mine", "assigned", "unassigned"].includes(assignment)) return privateJson({ error: { code: "INVALID_ASSIGNMENT_FILTER", message: "Assignment must be all, mine, assigned or unassigned." } }, 400);
    const staffId = context.get("staffAuth").staffPrincipalId;
    const assignmentFilter = assignment === "mine" ? eq(reviewModerationAssignments.reviewerStaffPrincipalId, staffId)
      : assignment === "assigned" ? isNotNull(reviewModerationAssignments.id)
      : assignment === "unassigned" ? isNull(reviewModerationAssignments.id)
      : undefined;
    const rows = await options.db.select({
      reviewId: reviews.id, appId: reviews.appId, appSlug: marketplaceApps.slug, reviewStatus: reviews.status,
      revisionId: reviewRevisions.id, revisionNumber: reviewRevisions.revisionNumber, rating: reviewRevisions.rating,
      title: reviewRevisions.title, body: reviewRevisions.body, createdAt: reviewRevisions.createdAt,
      assignmentId: reviewModerationAssignments.id, assignedTo: reviewModerationAssignments.reviewerStaffPrincipalId
    }).from(reviews)
      .innerJoin(reviewRevisions, eq(reviewRevisions.id, reviews.pendingRevisionId))
      .innerJoin(marketplaceApps, eq(marketplaceApps.id, reviews.appId))
      .leftJoin(reviewModerationAssignments, and(eq(reviewModerationAssignments.revisionId, reviewRevisions.id), eq(reviewModerationAssignments.status, "active")))
      .where(and(eq(reviewRevisions.moderationStatus, "pending"), ...(assignmentFilter ? [assignmentFilter] : [])))
      .orderBy(desc(reviewRevisions.createdAt), desc(reviewRevisions.id)).limit(limit);
    return privateJson({ data: rows.map(({ assignedTo, ...row }) => ({ ...row, assignedToMe: assignedTo === staffId, createdAt: row.createdAt.toISOString() })) });
  });

  reviewRoutes.post("/reviews/:reviewId/claim", createRequireStaffPermission(options.db, options.auth, "globe.play.review.moderate"), async (context) => {
    const body = await context.req.json().catch(() => null) as { reason?: unknown } | null;
    if (!body || typeof body.reason !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "A claim reason is required." } }, 400);
    try {
      const result = await claimReviewModeration(options.db, { reviewId: context.req.param("reviewId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId, idempotencyKey: context.req.header("Idempotency-Key") ?? "", reason: body.reason , auditKeyring: options.auditKeyring!});
      return privateJson({ data: result }, result.replayed ? 200 : 201);
    } catch (error) {
      if (error instanceof ReviewModerationAssignmentError) {
        const status = error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : error.code === "ALREADY_ASSIGNED" ? 409 : 422;
        return privateJson({ error: { code: error.code, message: error.message } }, status);
      }
      throw error;
    }
  });

  reviewRoutes.post("/reviews/:reviewId/findings", createRequireStaffPermission(options.db, options.auth, "globe.play.review.moderate"), async (context) => {
    const body = await context.req.json().catch(() => null) as { reasonCode?: unknown; note?: unknown } | null;
    if (!body || typeof body.reasonCode !== "string" || typeof body.note !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "A finding reason code and note are required." } }, 400);
    try {
      const result = await recordReviewModerationFinding(options.db, { reviewId: context.req.param("reviewId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId, idempotencyKey: context.req.header("Idempotency-Key") ?? "", reasonCode: body.reasonCode, note: body.note , auditKeyring: options.auditKeyring!});
      return privateJson({ data: result }, result.replayed ? 200 : 201);
    } catch (error) {
      if (error instanceof ReviewModerationDecisionError) {
        const status = error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : error.code === "NOT_ASSIGNED" ? 403 : 422;
        return privateJson({ error: { code: error.code, message: error.message } }, status);
      }
      throw error;
    }
  });

  reviewRoutes.post("/reviews/:reviewId/decision", createRequireStaffPermission(options.db, options.auth, "globe.play.review.moderate"), async (context) => {
    const body = await context.req.json().catch(() => null) as { decision?: unknown; reasonCode?: unknown; note?: unknown } | null;
    if (!body || (body.decision !== "approved" && body.decision !== "rejected") || typeof body.reasonCode !== "string" || typeof body.note !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "A valid decision, policy reason code and note are required." } }, 400);
    try {
      const result = await decideReviewModeration(options.db, { reviewId: context.req.param("reviewId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId, idempotencyKey: context.req.header("Idempotency-Key") ?? "", decision: body.decision, reasonCode: body.reasonCode, note: body.note , auditKeyring: options.auditKeyring!});
      return privateJson({ data: result }, result.replayed ? 200 : 200);
    } catch (error) {
      if (error instanceof ReviewModerationDecisionError) {
        const status = error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : error.code === "NOT_ASSIGNED" ? 403 : 422;
        return privateJson({ error: { code: error.code, message: error.message } }, status);
      }
      throw error;
    }
  });


  reviewRoutes.post("/reviews/:reviewId/enforcement-requests", createRequireStaffPermission(options.db, options.auth, "globe.play.review.enforce"), async (context) => {
    const body = await context.req.json().catch(() => null) as { action?: unknown; reasonCode?: unknown; note?: unknown } | null;
    if (!body || !["hide", "remove", "restore"].includes(String(body.action)) || typeof body.reasonCode !== "string" || typeof body.note !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "An enforcement action, reason code and note are required." } }, 400);
    try { return privateJson({ data: await requestReviewEnforcement(options.db, { reviewId: context.req.param("reviewId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId, idempotencyKey: context.req.header("Idempotency-Key") ?? "", action: body.action as "hide" | "remove" | "restore", reasonCode: body.reasonCode, note: body.note , auditKeyring: options.auditKeyring!}) }, 201); }
    catch (error) { if (error instanceof ReviewEnforcementError) return privateJson({ error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : 422); throw error; }
  });
  reviewRoutes.post("/review-enforcement-requests/:requestId/decision", createRequireStaffPermissionWithStepUp(options.db, options.auth, "globe.play.review.enforce"), async (context) => {
    const body = await context.req.json().catch(() => null) as { decision?: unknown; note?: unknown } | null;
    if (!body || (body.decision !== "approved" && body.decision !== "rejected") || typeof body.note !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "An enforcement decision and note are required." } }, 400);
    try { return privateJson({ data: await decideReviewEnforcement(options.db, { requestId: context.req.param("requestId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId, idempotencyKey: context.req.header("Idempotency-Key") ?? "", decision: body.decision, note: body.note , auditKeyring: options.auditKeyring!}) }); }
    catch (error) { if (error instanceof ReviewEnforcementError) return privateJson({ error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : error.code === "FOUR_EYES_REQUIRED" ? 403 : 422); throw error; }
  });
  reviewRoutes.get("/publisher-responses", createRequireStaffPermission(options.db, options.auth, "globe.play.review.read"), async () => {
    const rows = await options.db.select({ responseId: publisherResponses.id, reviewId: publisherResponses.reviewId, developerId: publisherResponses.developerId, status: publisherResponses.status, revisionId: publisherResponseRevisions.id, body: publisherResponseRevisions.body, createdAt: publisherResponseRevisions.createdAt }).from(publisherResponses).innerJoin(publisherResponseRevisions, eq(publisherResponseRevisions.id, publisherResponses.pendingRevisionId)).innerJoin(reviews, eq(reviews.id, publisherResponses.reviewId)).innerJoin(marketplaceApps, eq(marketplaceApps.id, reviews.appId)).where(and(eq(publisherResponseRevisions.moderationStatus, "pending"), eq(reviews.status, "published"), eq(marketplaceApps.status, "published"))).orderBy(desc(publisherResponseRevisions.createdAt)).limit(100);
    return privateJson({ data: rows.map(row => ({ ...row, id: row.responseId, createdAt: row.createdAt.toISOString() })) });
  });
  reviewRoutes.post("/publisher-responses/:responseId/decision", createRequireStaffPermission(options.db, options.auth, "globe.play.review.moderate"), async (context) => {
    const body = await context.req.json().catch(() => null) as { decision?: unknown; reasonCode?: unknown; note?: unknown } | null;
    if (!body || (body.decision !== "approved" && body.decision !== "rejected") || typeof body.reasonCode !== "string" || typeof body.note !== "string") return privateJson({ error: { code: "INVALID_INPUT", message: "A response decision, reason and note are required." } }, 400);
    try { return privateJson({ data: await decidePublisherResponse(options.db, { responseId: context.req.param("responseId"), staffPrincipalId: context.get("staffAuth").staffPrincipalId, idempotencyKey: context.req.header("Idempotency-Key") ?? "", decision: body.decision, reasonCode: body.reasonCode, note: body.note , auditKeyring: options.auditKeyring!}) }); }
    catch (error) { if (error instanceof ReviewEnforcementError) return privateJson({ error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : error.code === "INVALID_INPUT" ? 400 : 422); throw error; }
  });

  const analyticsRoutes = new Hono<{ Variables: StaffAuthVariables }>();
  analyticsRoutes.use("*", async (context, next) => {
    context.header("Cache-Control", "private, no-store, max-age=0");
    context.header("Pragma", "no-cache");
    context.header("Vary", "Origin, Cookie, Authorization");
    await next();
  });
  analyticsRoutes.get("/analytics/capabilities", async (context) => {
    const session = await options.auth.api.getSession({ headers: context.req.raw.headers });
    if (!session) return privateJson({ error: { code: "STAFF_AUTH_REQUIRED", message: "A valid staff sign-in is required." } }, 401);
    const resolved = await resolveStaffAuthorization(options.db, session.user.id);
    if (!resolved.ok) return privateJson({ error: { code: "STAFF_FORBIDDEN", message: "The authenticated account is not an active staff principal." } }, 403);
    return privateJson({ data: {
      analyticsRead: resolved.staff.permissions.has("globe.play.analytics.read"),
      analyticsExport: resolved.staff.permissions.has("globe.play.analytics.export")
    } });
  });
  analyticsRoutes.get("/analytics", createRequireStaffPermission(options.db, options.auth, "globe.play.analytics.read"), async (context) => {
    const staff = context.get("staffAuth");
    const rateLimitResponse = await limitStaffAnalyticsQueries(options.rateLimiter, staff.staffPrincipalId);
    if (rateLimitResponse) return rateLimitResponse;
    const range = parseStaffAnalyticsRange(context.req.url);
    if (!range) return privateJson({ error: { code: "INVALID_ANALYTICS_RANGE", message: "Provide one valid from/to UTC date pair spanning no more than 90 inclusive days." } }, 400);
    const auditKeyring = options.auditKeyring;
    if (!auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff analytics access auditing is unavailable." } }, 503);
    const data = await options.db.transaction(async (tx) => {
      const result = await getStaffMarketplaceAnalytics(tx, range);
      await appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
        actorStaffId: staff.staffPrincipalId,
        action: "globe.play.analytics.read",
        reason: "Read aggregate Globe Play platform analytics.",
        requestId: context.req.header("CF-Ray") ?? undefined,
        metadata: {
          from: range.from.toISOString().slice(0, 10),
          to: range.to.toISOString().slice(0, 10),
          scope: "all_tenants_aggregate"
        },
        now: new Date()
      });
      return result;
    });
    return privateJson({ data });
  });
  analyticsRoutes.get(
    "/analytics/export",
    createRequireStaffPermission(options.db, options.auth, "globe.play.analytics.read"),
    createRequireStaffPermission(options.db, options.auth, "globe.play.analytics.export"),
    async (context) => {
      const staff = context.get("staffAuth");
      const rateLimitResponse = await limitStaffAnalyticsQueries(options.rateLimiter, staff.staffPrincipalId);
      if (rateLimitResponse) return rateLimitResponse;
      const range = parseStaffAnalyticsRange(context.req.url);
      if (!range) return privateJson({ error: { code: "INVALID_ANALYTICS_RANGE", message: "Provide one valid from/to UTC date pair spanning no more than 90 inclusive days." } }, 400);
      const auditKeyring = options.auditKeyring;
      if (!auditKeyring) return privateJson({ error: { code: "AUDIT_SIGNING_UNAVAILABLE", message: "Staff analytics export auditing is unavailable." } }, 503);
      const data = await options.db.transaction(async (tx) => {
        const result = await getStaffMarketplaceAnalytics(tx, range);
        await appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
          actorStaffId: staff.staffPrincipalId,
          action: "globe.play.analytics.export",
          reason: "Export aggregate Globe Play platform analytics.",
          requestId: context.req.header("CF-Ray") ?? undefined,
          metadata: {
            from: range.from.toISOString().slice(0, 10),
            to: range.to.toISOString().slice(0, 10),
            scope: "all_tenants_aggregate",
            format: "csv"
          },
          now: new Date()
        });
        return result;
      });
      const filename = "globe-play-staff-analytics-" + range.from.toISOString().slice(0, 10) + "-to-" + range.to.toISOString().slice(0, 10) + ".csv";
      return new Response(serializeStaffMarketplaceAnalyticsCsv(data), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="' + filename + '"',
          "Cache-Control": "private, no-store, max-age=0",
          "Pragma": "no-cache",
          "Vary": "Origin, Cookie, Authorization",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }
  );

  app.route("/api/v1/staff/play", createMarketplaceIncidentRoutes({ db: options.db, auth: options.auth, auditKeyring: options.auditKeyring ?? null }));
  app.route("/api/v1/staff/play", analyticsRoutes);
  app.route("/api/v1/staff/play", supportRoutes);
  app.route("/api/v1/staff/play", listingRoutes);
  app.route("/api/v1/staff/play", appealRoutes);
  app.route("/api/v1/staff/play", reviewRoutes);
  app.route("/api/v1/staff/play-reports", reportRoutes);
  app.route("/api/v1/staff/step-up", createStaffStepUpRoutes(options.db, options.auth));
  app.notFound(() => privateJson({ error: { code: "NOT_FOUND", message: "The requested endpoint does not exist." } }, 404));
  app.onError((error) => {
    if (error instanceof StaffAuditSigningUnavailableError) {
      return privateJson({ error: { code: error.code, message: error.message } }, 503);
    }
    console.error("[globe-play-staff-review] Request failed", { errorType: error instanceof Error ? error.name : "unknown" });
    return privateJson({ error: { code: "INTERNAL_SERVER_ERROR", message: "The request could not be completed." } }, 500);
  });
  return app;
}
