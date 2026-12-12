import { Hono, type Context } from "hono";
import { z } from "zod";
import type { DeveloperAnalyticsError } from "../services/marketplace-developer-analytics.js";

export interface DeveloperAnalyticsRouteDependencies {
  resolveIdentity(request: Request): Promise<{ canonicalUserId: string } | null>;
  getAnalytics(input: {
    developerId: string;
    actorCanonicalUserId: string;
    from: Date;
    toExclusive: Date;
    appId?: string;
  }): Promise<unknown>;
  rateLimit?(keys: string[]): Promise<boolean>;
}

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function respond(context: Context, body: unknown, status = 200) {
  return context.json(body, status as 200, {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "Vary": "Origin, Cookie, Authorization"
  });
}

function parseUtcDate(value: string): Date | null {
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? parsed : null;
}

export function createDeveloperAnalyticsRoutes(dependencies: DeveloperAnalyticsRouteDependencies) {
  const routes = new Hono();

  routes.get("/developers/:developerId/analytics", async (context) => {
    const developerId = context.req.param("developerId");
    if (!uuid.safeParse(developerId).success) {
      return respond(context, { error: { code: "NOT_FOUND", message: "Developer organization was not found." } }, 404);
    }
    const identity = await dependencies.resolveIdentity(context.req.raw).catch(() => null);
    if (!identity) {
      return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    }
    if (dependencies.rateLimit) {
      try {
        const allowed = await dependencies.rateLimit([
          "user:" + identity.canonicalUserId + ":developer-analytics-read",
          "organization:" + developerId + ":developer-analytics-read"
        ]);
        if (!allowed) return respond(context, { error: { code: "RATE_LIMITED", message: "Too many analytics requests. Try again later." } }, 429);
      } catch {
        return respond(context, { error: { code: "RATE_LIMIT_UNAVAILABLE", message: "The developer platform is temporarily unavailable." } }, 503);
      }
    }

    const params = new URL(context.req.url).searchParams;
    const allowedQueryKeys = new Set(["from", "to", "appId"]);
    const queryKeys = [...params.keys()];
    if (queryKeys.some((key) => !allowedQueryKeys.has(key)) ||
        ["from", "to", "appId"].some((key) => params.getAll(key).length > 1)) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "The analytics query contains unsupported or repeated parameters." } }, 400);
    }
    const query = Object.fromEntries(params.entries());
    const fromParsed = date.safeParse(query.from);
    const toParsed = date.safeParse(query.to);
    if (!fromParsed.success || !toParsed.success) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "from and to must be UTC calendar dates in YYYY-MM-DD format." } }, 400);
    }
    const from = parseUtcDate(query.from!);
    const toDate = parseUtcDate(query.to!);
    if (!from || !toDate) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "The requested calendar date is invalid." } }, 400);
    }
    const toExclusive = new Date(toDate.getTime() + 24 * 60 * 60 * 1000);
    if (toExclusive <= from || toExclusive.getTime() - from.getTime() > 90 * 24 * 60 * 60 * 1000) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "Select an inclusive date range of at most 90 days." } }, 400);
    }
    if (query.appId && !uuid.safeParse(query.appId).success) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "appId must be a UUID." } }, 400);
    }
    try {
      const data = await dependencies.getAnalytics({
        developerId,
        actorCanonicalUserId: identity.canonicalUserId,
        from,
        toExclusive,
        ...(query.appId ? { appId: query.appId } : {})
      });
      return respond(context, { data });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error
        ? String((error as DeveloperAnalyticsError).code) : "";
      if (code === "INVALID_INPUT" || code === "FORBIDDEN" || code === "NOT_FOUND") {
        const status = code === "INVALID_INPUT" ? 400 : code === "FORBIDDEN" ? 403 : 404;
        return respond(context, { error: { code, message: error instanceof Error ? error.message : "The analytics request could not be completed." } }, status);
      }
      console.error("[globe-play] Developer analytics query failed", {
        errorType: error instanceof Error ? error.name : "unknown"
      });
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The analytics request could not be completed." } }, 500);
    }
  });

  return routes;
}
