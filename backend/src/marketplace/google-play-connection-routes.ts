import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Database } from "../db/client.js";
import type { GooglePlayConnectionConfig } from "../services/google-play-connection.js";
import { completeGooglePlayConnection, revokeGooglePlayConnection, startGooglePlayConnection } from "../services/google-play-connection.js";

export interface GooglePlayConnectionRouteDependencies {
  db: Database;
  resolveIdentity(request: Request): Promise<{ canonicalUserId: string } | null>;
  config: GooglePlayConnectionConfig | null;
  rateLimit?(keys: string[]): Promise<boolean>;
}

function respond(context: Context, body: unknown, status = 200) {
  return context.json(body, status as 200, {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "Vary": "Origin, Cookie, Authorization"
  });
}

function errorResponse(context: Context, error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  const mapped: Record<string, { status: number; message: string }> = {
    INVALID_INPUT: { status: 400, message: "A valid Android package name is required." },
    NOT_FOUND: { status: 404, message: "The app or Google Play connection was not found." },
    FORBIDDEN: { status: 403, message: "Only organization owners and administrators can manage Google Play connections." },
    INVALID_STATE: { status: 400, message: "The Google Play authorization response is invalid, expired, or already used." },
    CONFLICT: { status: 409, message: "A Google Play connection conflicts with the current app configuration." },
    UPSTREAM: { status: 502, message: "Google Play could not complete the connection. Confirm the Play Console account and try again." }
  };
  const result = mapped[code];
  return result
    ? respond(context, { error: { code, message: result.message } }, result.status)
    : respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The Google Play connection could not be completed." } }, 500);
}

async function limited(context: Context, dependencies: GooglePlayConnectionRouteDependencies, userId: string, developerId: string) {
  if (!dependencies.rateLimit) return null;
  try {
    const allowed = await dependencies.rateLimit([
      "user:" + userId + ":google-play-connect",
      "organization:" + developerId + ":google-play-connect"
    ]);
    return allowed ? null : respond(context, { error: { code: "RATE_LIMITED", message: "Too many Google Play connection requests. Try again later." } }, 429);
  } catch {
    return respond(context, { error: { code: "RATE_LIMIT_UNAVAILABLE", message: "The developer platform is temporarily unavailable." } }, 503);
  }
}

export function createGooglePlayConnectionRoutes(dependencies: GooglePlayConnectionRouteDependencies) {
  const routes = new Hono();

  routes.post("/developers/:developerId/apps/:appId/google-play/connection", async (context) => {
    if (!dependencies.config) return respond(context, { error: { code: "SERVICE_CONFIGURATION_ERROR", message: "Google Play OAuth is not configured." } }, 503);
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    if (!z.string().uuid().safeParse(developerId).success || !z.string().uuid().safeParse(appId).success) {
      return respond(context, { error: { code: "NOT_FOUND", message: "App was not found." } }, 404);
    }
    const actor = await dependencies.resolveIdentity(context.req.raw).catch(() => null);
    if (!actor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, actor.canonicalUserId, developerId);
    if (rate) return rate;
    const parsed = z.object({ packageName: z.string().trim().min(3).max(255) }).strict()
      .safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "A valid Android package name is required." } }, 400);
    try {
      const data = await startGooglePlayConnection(dependencies.db, {
        developerId, appId, userId: actor.canonicalUserId,
        packageName: parsed.data.packageName, config: dependencies.config
      });
      return respond(context, { data }, 201);
    } catch (error) {
      return errorResponse(context, error);
    }
  });

  routes.get("/google-play/oauth/callback", async (context) => {
    if (!dependencies.config) return respond(context, { error: { code: "SERVICE_CONFIGURATION_ERROR", message: "Google Play OAuth is not configured." } }, 503);
    const state = context.req.query("state") ?? "";
    const code = context.req.query("code") ?? "";
    const providerError = context.req.query("error");
    if (providerError) return respond(context, { error: { code: "GOOGLE_PLAY_AUTHORIZATION_DENIED", message: "Google Play authorization was not granted. You can safely close this page." } }, 400);
    try {
      const data = await completeGooglePlayConnection(dependencies.db, { state, code, config: dependencies.config });
      return respond(context, { data, message: "Google Play is connected. You can close this page and return to Globe." });
    } catch (error) {
      return errorResponse(context, error);
    }
  });

  routes.delete("/developers/:developerId/apps/:appId/google-play/connection", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    if (!z.string().uuid().safeParse(developerId).success || !z.string().uuid().safeParse(appId).success) {
      return respond(context, { error: { code: "NOT_FOUND", message: "App was not found." } }, 404);
    }
    const actor = await dependencies.resolveIdentity(context.req.raw).catch(() => null);
    if (!actor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, actor.canonicalUserId, developerId);
    if (rate) return rate;
    try {
      const data = await revokeGooglePlayConnection(dependencies.db, {
        developerId, appId, userId: actor.canonicalUserId
      });
      return respond(context, { data });
    } catch (error) {
      return errorResponse(context, error);
    }
  });

  return routes;
}
