import { createAuth } from "./auth.js";
import { parseEnvironment, type WorkerBindings } from "./config/env.js";
import { parseOrigins } from "./config/origins.js";
import { createDatabase } from "./db/client.js";
import { createStaffReviewApp, type StaffReviewRateLimitBinding } from "./marketplace-staff-review-app.js";
import type { ArtifactR2Bucket } from "./services/marketplace-artifact-promotion.js";

interface StaffReviewBindings extends WorkerBindings {
  STAFF_REVIEW_PORTAL_ORIGINS?: string;
  STAFF_REVIEW_API_PATH_PREFIX?: string;
  STAFF_REVIEW_RATE_LIMITER?: StaffReviewRateLimitBinding;
  ARTIFACT_QUARANTINE?: ArtifactR2Bucket;
  ARTIFACT_APPROVED?: ArtifactR2Bucket;
  ARTIFACT_QUARANTINE_BUCKET_NAME?: string;
  ARTIFACT_APPROVED_BUCKET_NAME?: string;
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
  if (!bindings.ARTIFACT_QUARANTINE || !bindings.ARTIFACT_APPROVED ||
      !bindings.ARTIFACT_QUARANTINE_BUCKET_NAME || !bindings.ARTIFACT_APPROVED_BUCKET_NAME) {
    throw new Error("Artifact quarantine and approved R2 bindings are required; artifact release fails closed without them.");
  }
  return {
    env, allowedOrigins, apiPathPrefix, rateLimiter: bindings.STAFF_REVIEW_RATE_LIMITER,
    artifactQuarantineBucket: bindings.ARTIFACT_QUARANTINE,
    artifactApprovedBucket: bindings.ARTIFACT_APPROVED,
    artifactQuarantineBucketName: bindings.ARTIFACT_QUARANTINE_BUCKET_NAME,
    artifactApprovedBucketName: bindings.ARTIFACT_APPROVED_BUCKET_NAME
  };
}

const worker = {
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
        artifactQuarantineBucket: configuration.artifactQuarantineBucket,
        artifactApprovedBucket: configuration.artifactApprovedBucket,
        artifactQuarantineBucketName: configuration.artifactQuarantineBucketName,
        artifactApprovedBucketName: configuration.artifactApprovedBucketName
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
