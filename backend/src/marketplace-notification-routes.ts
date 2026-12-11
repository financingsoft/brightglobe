import { Hono, type Context } from "hono";
import { z } from "zod";

export interface MarketplaceNotificationRouteDependencies {
  resolveIdentity(request: Request): Promise<{ canonicalUserId: string } | null>;
  rateLimit(keys: string[]): Promise<boolean>;
  notifications: {
    list(input: { canonicalUserId: string; limit?: number; before?: Date }): Promise<unknown>;
    markRead(input: { canonicalUserId: string; notificationId: string }): Promise<boolean>;
    getPreferences(canonicalUserId: string): Promise<unknown>;
    updatePreferences(input: {
      canonicalUserId: string;
      emailOptionalEnabled: boolean;
      emailFrequency: "immediate" | "daily" | "weekly";
    }): Promise<unknown>;
  };
}

const uuidV7 = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
const preferencesSchema = z.object({
  emailOptionalEnabled: z.boolean(),
  emailFrequency: z.enum(["immediate", "daily", "weekly"])
}).strict();

function respond(context: Context, body: unknown, status = 200) {
  return context.json(body, status as 200, {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "Vary": "Origin, Cookie, Authorization"
  });
}

async function actor(context: Context, dependencies: MarketplaceNotificationRouteDependencies) {
  return dependencies.resolveIdentity(context.req.raw).catch(() => null);
}

async function limited(context: Context, dependencies: MarketplaceNotificationRouteDependencies, userId: string, action: string) {
  try {
    return await dependencies.rateLimit(["user:" + userId + ":notification-" + action])
      ? null : respond(context, { error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." } }, 429);
  } catch {
    return respond(context, { error: { code: "RATE_LIMIT_UNAVAILABLE", message: "The service is temporarily unavailable." } }, 503);
  }
}

export function createMarketplaceNotificationRoutes(dependencies: MarketplaceNotificationRouteDependencies) {
  const routes = new Hono();

  routes.get("/me/notifications", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, user.canonicalUserId, "read");
    if (rate) return rate;
    const rawLimit = context.req.query("limit");
    const limit = rawLimit === undefined ? 30 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "Limit must be an integer between 1 and 50." } }, 400);
    }
    const rawBefore = context.req.query("before");
    const before = rawBefore ? new Date(rawBefore) : undefined;
    if (before && Number.isNaN(before.getTime())) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "The before cursor must be a valid timestamp." } }, 400);
    }
    try {
      return respond(context, { data: await dependencies.notifications.list({
        canonicalUserId: user.canonicalUserId, limit, before
      }) });
    } catch {
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "Notifications could not be loaded." } }, 500);
    }
  });

  routes.post("/me/notifications/:notificationId/read", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, user.canonicalUserId, "write");
    if (rate) return rate;
    const body = await context.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 0) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "An empty JSON object is required." } }, 400);
    }
    const notificationId = context.req.param("notificationId");
    if (!uuidV7.safeParse(notificationId).success) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The notification was not found." } }, 404);
    }
    try {
      const updated = await dependencies.notifications.markRead({
        canonicalUserId: user.canonicalUserId, notificationId
      });
      return updated
        ? respond(context, { data: { notificationId, read: true } })
        : respond(context, { error: { code: "NOT_FOUND", message: "The notification was not found." } }, 404);
    } catch {
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The notification could not be updated." } }, 500);
    }
  });

  routes.get("/me/notification-preferences", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, user.canonicalUserId, "preferences-read");
    if (rate) return rate;
    try {
      return respond(context, { data: await dependencies.notifications.getPreferences(user.canonicalUserId) });
    } catch {
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "Notification preferences could not be loaded." } }, 500);
    }
  });

  routes.patch("/me/notification-preferences", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, user.canonicalUserId, "preferences-write");
    if (rate) return rate;
    const body = await context.req.json().catch(() => null);
    const parsed = preferencesSchema.safeParse(body);
    if (!parsed.success) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "Optional email preference settings are invalid." } }, 400);
    }
    try {
      return respond(context, { data: await dependencies.notifications.updatePreferences({
        canonicalUserId: user.canonicalUserId,
        emailOptionalEnabled: parsed.data.emailOptionalEnabled,
        emailFrequency: parsed.data.emailFrequency
      }) });
    } catch {
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "Notification preferences could not be saved." } }, 500);
    }
  });

  return routes;
}
