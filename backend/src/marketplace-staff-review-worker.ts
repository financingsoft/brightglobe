import { createAuth } from "./auth.js";
import { parseEnvironment, type WorkerBindings } from "./config/env.js";
import { parseOrigins } from "./config/origins.js";
import { createDatabase } from "./db/client.js";
import { escalateOverdueSupportCases } from "./marketplace-support-sla-service.js";
import { parseStaffAuditKeyring } from "./staff-audit-chain.js";
import { createStaffReviewApp, type StaffReviewRateLimitBinding } from "./marketplace-staff-review-app.js";

interface StaffReviewBindings extends WorkerBindings {
  STAFF_REVIEW_PORTAL_ORIGINS?: string;
  STAFF_REVIEW_API_PATH_PREFIX?: string;
  STAFF_REVIEW_RATE_LIMITER?: StaffReviewRateLimitBinding;
}

function readConfiguration(bindings: StaffReviewBindings) {
  const portalOrigins = bindings.STAFF_REVIEW_PORTAL_ORIGINS ?? "";
  const env = parseEnvironment({ ...bindings, APP_ORIGINS: portalOrigins });
  const allowedOrigins = parseOrigins(portalOrigins);
  const apiPathPrefix = bindings.STAFF_REVIEW_API_PATH_PREFIX?.trim() ?? "";
  if (allowedOrigins.length === 0) throw new Error("STAFF_REVIEW_PORTAL_ORIGINS must contain at least one approved HTTPS origin.");
  if (!/^\/[a-z0-9/_-]+$/.test(apiPathPrefix) || apiPathPrefix.endsWith("/") || apiPathPrefix.includes("//") || apiPathPrefix.includes("..")) {
    throw new Error("STAFF_REVIEW_API_PATH_PREFIX must be a normalized absolute path prefix.");
  }
  if (!bindings.STAFF_REVIEW_RATE_LIMITER) throw new Error("STAFF_REVIEW_RATE_LIMITER is required; the staff API fails closed without it.");
  const auditKeyring = parseStaffAuditKeyring(bindings.STAFF_AUDIT_HMAC_KEYS, bindings.STAFF_AUDIT_HMAC_ACTIVE_KEY_ID);
  return { env, allowedOrigins, apiPathPrefix, rateLimiter: bindings.STAFF_REVIEW_RATE_LIMITER, auditKeyring };
}

const worker = {
  async scheduled(_controller: { scheduledTime: number; cron: string; noRetry(): void }, bindings: StaffReviewBindings): Promise<void> {
    const databaseUrl = bindings.DATABASE_URL?.trim() ?? "";
    if (!databaseUrl) return;
    const { db, pool } = createDatabase(databaseUrl);
    try {
      const outcome = await escalateOverdueSupportCases(db, { now: new Date(), batchSize: 50 });
      if (outcome.examined > 0) console.info("[globe-play-staff-review] Support SLA sweep", outcome);
    } catch (error) {
      console.error("[globe-play-staff-review] Support SLA sweep failed", { errorType: error instanceof Error ? error.name : "unknown" });
    } finally {
      await pool.end().catch((error: unknown) => console.error("[globe-play-staff-review] SLA database cleanup failed", { errorType: error instanceof Error ? error.name : "unknown" }));
    }
  },
  async fetch(request: Request, bindings: StaffReviewBindings): Promise<Response> {
    let configuration: ReturnType<typeof readConfiguration>;
    try {
      configuration = readConfiguration(bindings);
    } catch (error) {
      console.error("[globe-play-staff-review] Invalid runtime configuration", { errorType: error instanceof Error ? error.name : "unknown" });
      return Response.json({ error: { code: "SERVICE_CONFIGURATION_ERROR", message: "The staff review service is not configured." } }, {
        status: 503,
        headers: { "Cache-Control": "private, no-store, max-age=0" }
      });
    }
    const { db, pool } = createDatabase(configuration.env.DATABASE_URL);
    try {
      const auth = createAuth(db, configuration.env);
      const app = createStaffReviewApp({
        db,
        auth,
        allowedOrigins: configuration.allowedOrigins,
        rateLimiter: configuration.rateLimiter,
        auditKeyring: configuration.auditKeyring
      });
      const incomingUrl = new URL(request.url);
      const prefix = configuration.apiPathPrefix;
      if (incomingUrl.pathname !== prefix && !incomingUrl.pathname.startsWith(prefix + "/")) {
        return Response.json({ error: { code: "NOT_FOUND", message: "The requested endpoint does not exist." } }, {
          status: 404,
          headers: { "Cache-Control": "private, no-store, max-age=0" }
        });
      }
      incomingUrl.pathname = incomingUrl.pathname.slice(prefix.length) || "/";
      return await app.fetch(new Request(incomingUrl.toString(), request));
    } catch (error) {
      console.error("[globe-play-staff-review] Request failed", { errorType: error instanceof Error ? error.name : "unknown" });
      return Response.json({ error: { code: "SERVICE_UNAVAILABLE", message: "The staff review service is temporarily unavailable." } }, {
        status: 503,
        headers: { "Cache-Control": "private, no-store, max-age=0" }
      });
    } finally {
      await pool.end().catch((error: unknown) => {
        console.error("[globe-play-staff-review] Database pool cleanup failed", { errorType: error instanceof Error ? error.name : "unknown" });
      });
    }
  }
};

export default worker;
