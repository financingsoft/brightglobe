import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import type { DeveloperRouteDependencies } from "./developer-routes.js";
import { createDeveloperRoutes } from "./developer-routes.js";
import type { DeveloperAppRouteDependencies } from "./developer-app-routes.js";
import { createDeveloperAppRoutes } from "./developer-app-routes.js";
import type { DeveloperArtifactRouteDependencies } from "./developer-artifact-routes.js";
import { createDeveloperArtifactRoutes } from "./developer-artifact-routes.js";
import type { DeveloperListingMediaRouteDependencies } from "./developer-listing-media-routes.js";
import { createDeveloperListingMediaRoutes } from "./developer-listing-media-routes.js";
import { createMarketplaceUserInteractionRoutes, type MarketplaceUserInteractionDependencies } from "./user-interaction-routes.js";
import { createMarketplaceReviewRoutes, type MarketplaceReviewRouteDependencies } from "./review-routes.js";
import { createMarketplaceSupportCaseRoutes, type MarketplaceSupportCaseDependencies } from "./support-case-requester-routes.js";
import { createMarketplaceNotificationRoutes, type MarketplaceNotificationRouteDependencies } from "../marketplace-notification-routes.js";
import { createDeveloperAnalyticsRoutes, type DeveloperAnalyticsRouteDependencies } from "./developer-analytics-routes.js";
import { createGooglePlayConnectionRoutes, type GooglePlayConnectionRouteDependencies } from "./google-play-connection-routes.js";

export interface DeveloperRateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

export interface DeveloperPrivateAppOptions {
  dependencies: DeveloperRouteDependencies;
  appDependencies: DeveloperAppRouteDependencies;
  artifactDependencies?: DeveloperArtifactRouteDependencies;
  listingMediaDependencies?: DeveloperListingMediaRouteDependencies;
  userInteractionDependencies?: MarketplaceUserInteractionDependencies;
  reviewDependencies?: MarketplaceReviewRouteDependencies;
  supportCaseDependencies?: MarketplaceSupportCaseDependencies;
  notificationDependencies?: MarketplaceNotificationRouteDependencies;
  analyticsDependencies?: DeveloperAnalyticsRouteDependencies;
  googlePlayConnectionDependencies?: GooglePlayConnectionRouteDependencies;
  allowedOrigins: string[];
  rateLimiter: DeveloperRateLimitBinding;
}

function privateError(code: string, message: string, status: 400 | 403 | 404 | 413 | 415 | 429 | 503, requestId: string) {
  return Response.json({ error: { code, message, requestId } }, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "Pragma": "no-cache",
      "Vary": "Origin, Cookie, Authorization",
      "X-Request-Id": requestId
    }
  });
}

/** Separate private Worker; public projection routes are never mounted here. */
export function createDeveloperPrivateApp(options: DeveloperPrivateAppOptions) {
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
    allowHeaders: ["Content-Type", "Authorization", "X-Request-Id", "Idempotency-Key"],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    credentials: true,
    maxAge: 600
  }));

  app.use("/api/v1/play/*", async (context, next) => {
    const maxSize = context.req.method.toUpperCase() === "PUT" ? 9 * 1024 * 1024 : 32 * 1024;
    return bodyLimit({
      maxSize,
      onError: () => privateError("PAYLOAD_TOO_LARGE", "The developer request body exceeds the allowed size.", 413, crypto.randomUUID())
    })(context, next);
  });

  app.use("*", async (context, next) => {
    const method = context.req.method.toUpperCase();
    const isDeveloperRead = method === "GET" && context.req.path.startsWith("/api/v1/play/");
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(method) && !isDeveloperRead) {
      await next();
      return;
    }
    const requestId = context.req.header("X-Request-Id") && /^[A-Za-z0-9._-]{8,100}$/.test(context.req.header("X-Request-Id")!)
      ? context.req.header("X-Request-Id")! : crypto.randomUUID();
    const origin = context.req.header("Origin");
    if (method !== "GET" && (!origin || !origins.has(origin))) {
      return privateError("ORIGIN_NOT_ALLOWED", "The request origin is not allowed.", 403, requestId);
    }
    if (method === "PUT") {
      const contentType = context.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/octet-stream") return privateError("BINARY_REQUIRED", "Artifact parts require application/octet-stream.", 415, requestId);
    }
    if (["POST", "PATCH"].includes(method)) {
      const contentType = context.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/json") {
        return privateError("JSON_REQUIRED", "Developer mutations require an application/json request body.", 415, requestId);
      }
    }
    const ipAddress = context.req.header("CF-Connecting-IP") ?? "unknown";
    try {
      const limited = await options.rateLimiter.limit({ key: "ip:" + ipAddress + ":" + method });
      if (!limited.success) return privateError("RATE_LIMITED", "Too many requests. Try again later.", 429, requestId);
    } catch {
      return privateError("RATE_LIMIT_UNAVAILABLE", "The developer platform is temporarily unavailable.", 503, requestId);
    }
    await next();
  });

  app.get("/health/live", (context) => context.json({ status: "ok", service: "globe-play-private" }));
  app.route("/api/v1/play", createDeveloperRoutes(options.dependencies));
  app.route("/api/v1/play", createDeveloperAppRoutes(options.appDependencies));
  if (options.artifactDependencies) app.route("/api/v1/play", createDeveloperArtifactRoutes(options.artifactDependencies));
  if (options.listingMediaDependencies) app.route("/api/v1/play", createDeveloperListingMediaRoutes(options.listingMediaDependencies));
  if (options.userInteractionDependencies) app.route("/api/v1/play", createMarketplaceUserInteractionRoutes(options.userInteractionDependencies));
  if (options.reviewDependencies) app.route("/api/v1/play", createMarketplaceReviewRoutes(options.reviewDependencies));
  if (options.supportCaseDependencies) app.route("/api/v1/play", createMarketplaceSupportCaseRoutes(options.supportCaseDependencies));
  if (options.notificationDependencies) app.route("/api/v1/play", createMarketplaceNotificationRoutes(options.notificationDependencies));
  if (options.analyticsDependencies) app.route("/api/v1/play", createDeveloperAnalyticsRoutes(options.analyticsDependencies));
  if (options.googlePlayConnectionDependencies) app.route("/api/v1/play", createGooglePlayConnectionRoutes(options.googlePlayConnectionDependencies));

  app.notFound((context) => privateError("NOT_FOUND", "The requested endpoint does not exist.", 404, crypto.randomUUID()));
  app.onError((error, context) => {
    const requestId = crypto.randomUUID();
    console.error("[globe-play-private] Unhandled request error", {
      requestId, errorType: error instanceof Error ? error.name : "unknown"
    });
    return privateError("INTERNAL_SERVER_ERROR", "The request could not be completed.", 503, requestId);
  });
  return app;
}
