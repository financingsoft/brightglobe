import { Hono } from "hono";
import type { BetterAuthInstance } from "./auth.js";
import type { Database } from "./db/client.js";
import { createRequireCanonicalAuth, type CanonicalAuthVariables } from "./middleware/require-canonical-auth.js";
import {
  ingestMarketplaceAnalyticsEvents,
  MarketplaceAnalyticsIngestionError
} from "./marketplace-analytics-ingestion-service.js";

function privateJson(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "Pragma": "no-cache",
      "Vary": "Cookie, Authorization"
    }
  });
}

export function createMarketplaceAnalyticsRoutes(db: Database, auth: BetterAuthInstance) {
  const routes = new Hono<{ Variables: CanonicalAuthVariables }>();
  routes.use("*", async (context, next) => {
    context.header("Cache-Control", "private, no-store, max-age=0");
    context.header("Pragma", "no-cache");
    await next();
  });
  routes.use("*", createRequireCanonicalAuth(db, auth));

  routes.post("/events", async (context) => {
    const rawBody = await context.req.text();
    if (new TextEncoder().encode(rawBody).byteLength > 64 * 1024) {
      return privateJson({ error: { code: "PAYLOAD_TOO_LARGE", message: "Analytics request bodies are limited to 64 KiB." } }, 413);
    }
    let body: { events?: unknown } | null = null;
    try {
      body = JSON.parse(rawBody) as { events?: unknown };
    } catch {
      body = null;
    }
    if (!body || !Array.isArray(body.events)) {
      return privateJson({ error: { code: "INVALID_INPUT", message: "An analytics events array is required." } }, 400);
    }
    try {
      const result = await ingestMarketplaceAnalyticsEvents(db, {
        actorCanonicalUserId: context.get("canonicalAuth").canonicalUserId,
        events: body.events,
        userAgent: context.req.header("user-agent") ?? null
      });
      return privateJson({ data: result }, result.duplicates > 0 && result.accepted === 0 ? 200 : 202);
    } catch (error) {
      if (error instanceof MarketplaceAnalyticsIngestionError) {
        const status = error.code === "INVALID_INPUT" ? 400
          : error.code === "FORBIDDEN" ? 403
          : error.code === "NOT_FOUND" ? 404 : 422;
        return privateJson({ error: { code: error.code, message: error.message } }, status);
      }
      throw error;
    }
  });

  return routes;
}
