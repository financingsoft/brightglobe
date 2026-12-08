import { Hono } from "hono";
import type { BetterAuthInstance } from "./auth.js";
import type { Database } from "./db/client.js";
import { createRequireCanonicalAuth, type CanonicalAuthVariables } from "./middleware/require-canonical-auth.js";
import {
  getMarketplaceListingReportForReporter,
  MarketplaceReportError,
  submitMarketplaceListingReport,
  type CopyrightNoticeInput,
  type MarketplaceListingReportType
} from "./services/marketplace-reports.js";

function privateJson(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0", "Pragma": "no-cache", "Vary": "Cookie, Authorization" }
  });
}

export function createMarketplaceReportRoutes(db: Database, auth: BetterAuthInstance) {
  const routes = new Hono<{ Variables: CanonicalAuthVariables }>();
  routes.use("*", async (context, next) => {
    context.header("Cache-Control", "private, no-store, max-age=0");
    context.header("Pragma", "no-cache");
    await next();
  });
  routes.use("*", createRequireCanonicalAuth(db, auth));

  routes.post("/", async (context) => {
    const body = await context.req.json().catch(() => null) as {
      appId?: unknown;
      revisionId?: unknown;
      reportType?: unknown;
      reasonCode?: unknown;
      details?: unknown;
      evidence?: unknown;
      copyrightNotice?: unknown;
    } | null;
    if (!body || typeof body.appId !== "string" ||
        (body.revisionId !== undefined && body.revisionId !== null && typeof body.revisionId !== "string") ||
        typeof body.reportType !== "string" || typeof body.reasonCode !== "string" ||
        typeof body.details !== "string" ||
        (body.evidence !== undefined && (!body.evidence || typeof body.evidence !== "object" || Array.isArray(body.evidence))) ||
        (body.copyrightNotice !== undefined && (!body.copyrightNotice || typeof body.copyrightNotice !== "object" || Array.isArray(body.copyrightNotice)))) {
      return privateJson({ error: { code: "INVALID_INPUT", message: "A valid app, report type, reason and report details are required." } }, 400);
    }
    try {
      const result = await submitMarketplaceListingReport(db, {
        appId: body.appId,
        revisionId: body.revisionId as string | null | undefined,
        reporterCanonicalUserId: context.get("canonicalAuth").canonicalUserId,
        reportType: body.reportType as MarketplaceListingReportType,
        reasonCode: body.reasonCode,
        details: body.details,
        evidence: body.evidence as Record<string, unknown> | undefined,
        copyrightNotice: body.copyrightNotice as CopyrightNoticeInput | undefined,
        idempotencyKey: context.req.header("Idempotency-Key") ?? ""
      });
      return privateJson({ data: result }, result.replayed ? 200 : 201);
    } catch (error) {
      if (error instanceof MarketplaceReportError) {
        const status = error.code === "INVALID_INPUT" ? 400
          : error.code === "FORBIDDEN" ? 403
          : error.code === "RATE_LIMITED" ? 429
          : error.code === "NOT_FOUND" ? 404
          : error.code === "CONFLICT" || error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 422;
        return privateJson({ error: { code: error.code, message: error.message } }, status);
      }
      throw error;
    }
  });

  routes.get("/:reportId", async (context) => {
    try {
      const report = await getMarketplaceListingReportForReporter(db, {
        reportId: context.req.param("reportId"),
        reporterCanonicalUserId: context.get("canonicalAuth").canonicalUserId
      });
      return privateJson({
        data: {
          ...report,
          createdAt: report.createdAt.toISOString(),
          resolvedAt: report.resolvedAt?.toISOString() ?? null
        }
      });
    } catch (error) {
      if (error instanceof MarketplaceReportError) {
        return privateJson({ error: { code: error.code, message: error.message } }, 404);
      }
      throw error;
    }
  });

  return routes;
}
