import { Hono, type Context } from "hono";
import { z } from "zod";
import { MarketplaceInteractionError } from "../marketplace-user-interactions.js";

export interface MarketplaceUserInteractionDependencies {
  resolveIdentity(request: Request): Promise<{ canonicalUserId: string } | null>;
  interactions: {
    bookmark(input: { appId: string; canonicalUserId: string }): Promise<unknown>;
    bookmarkStatus(input: { appId: string; canonicalUserId: string }): Promise<unknown>;
    unbookmark(input: { appId: string; canonicalUserId: string }): Promise<unknown>;
    follow(input: { developerId: string; canonicalUserId: string }): Promise<unknown>;
    unfollow(input: { developerId: string; canonicalUserId: string }): Promise<unknown>;
    followBySlug(input: { developerSlug: string; canonicalUserId: string }): Promise<unknown>;
    followStatus(input: { developerSlug: string; canonicalUserId: string }): Promise<unknown>;
    unfollowBySlug(input: { developerSlug: string; canonicalUserId: string }): Promise<unknown>;
    library(input: { canonicalUserId: string; limit?: number }): Promise<unknown>;
  };
  rateLimit(keys: string[]): Promise<boolean>;
}

const uuidV7 = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

function respond(context: Context, body: unknown, status = 200) {
  return context.json(body, status as 200, {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "Vary": "Origin, Cookie, Authorization"
  });
}

async function actor(context: Context, dependencies: MarketplaceUserInteractionDependencies) {
  return dependencies.resolveIdentity(context.req.raw).catch(() => null);
}

async function limited(context: Context, dependencies: MarketplaceUserInteractionDependencies, userId: string, action: string) {
  try {
    return await dependencies.rateLimit(["user:" + userId + ":play-" + action])
      ? null : respond(context, { error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." } }, 429);
  } catch {
    return respond(context, { error: { code: "RATE_LIMIT_UNAVAILABLE", message: "The service is temporarily unavailable." } }, 503);
  }
}

export function createMarketplaceUserInteractionRoutes(dependencies: MarketplaceUserInteractionDependencies) {
  const routes = new Hono();

  routes.get("/me/library", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, user.canonicalUserId, "library-read");
    if (rate) return rate;
    const rawLimit = context.req.query("limit");
    const limit = rawLimit === undefined ? 20 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "Limit must be an integer between 1 and 50." } }, 400);
    }
    try {
      return respond(context, { data: await dependencies.interactions.library({ canonicalUserId: user.canonicalUserId, limit }) });
    } catch {
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The library could not be loaded." } }, 500);
    }
  });

  routes.get("/apps/:appId/bookmark", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const appId = context.req.param("appId");
    if (!uuidV7.safeParse(appId).success) return respond(context, { error: { code: "NOT_FOUND", message: "The published app was not found." } }, 404);
    const rate = await limited(context, dependencies, user.canonicalUserId, "bookmark-read");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.interactions.bookmarkStatus({ appId, canonicalUserId: user.canonicalUserId }) }); }
    catch (error) {
      if (error instanceof MarketplaceInteractionError) return respond(context, { error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : 400);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The bookmark status could not be loaded." } }, 500);
    }
  });

  routes.post("/apps/:appId/bookmark", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const appId = context.req.param("appId");
    if (!uuidV7.safeParse(appId).success) return respond(context, { error: { code: "NOT_FOUND", message: "The published app was not found." } }, 404);
    const rate = await limited(context, dependencies, user.canonicalUserId, "bookmark-write");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.interactions.bookmark({ appId, canonicalUserId: user.canonicalUserId }) }, 201); }
    catch (error) {
      if (error instanceof MarketplaceInteractionError) return respond(context, { error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : 400);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The bookmark could not be saved." } }, 500);
    }
  });

  routes.delete("/apps/:appId/bookmark", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const appId = context.req.param("appId");
    if (!uuidV7.safeParse(appId).success) return respond(context, { error: { code: "INVALID_INPUT", message: "A valid app identifier is required." } }, 400);
    const rate = await limited(context, dependencies, user.canonicalUserId, "bookmark-write");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.interactions.unbookmark({ appId, canonicalUserId: user.canonicalUserId }) }); }
    catch { return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The bookmark could not be removed." } }, 500); }
  });

  routes.post("/developers/:developerId/follow", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const developerId = context.req.param("developerId");
    if (!uuidV7.safeParse(developerId).success) return respond(context, { error: { code: "NOT_FOUND", message: "The developer was not found." } }, 404);
    const rate = await limited(context, dependencies, user.canonicalUserId, "follow-write");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.interactions.follow({ developerId, canonicalUserId: user.canonicalUserId }) }, 201); }
    catch (error) {
      if (error instanceof MarketplaceInteractionError) return respond(context, { error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : 400);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The developer could not be followed." } }, 500);
    }
  });

  routes.delete("/developers/:developerId/follow", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const developerId = context.req.param("developerId");
    if (!uuidV7.safeParse(developerId).success) return respond(context, { error: { code: "INVALID_INPUT", message: "A valid developer identifier is required." } }, 400);
    const rate = await limited(context, dependencies, user.canonicalUserId, "follow-write");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.interactions.unfollow({ developerId, canonicalUserId: user.canonicalUserId }) }); }
    catch { return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The developer could not be unfollowed." } }, 500); }
  });

  routes.get("/developers/by-slug/:slug/follow", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const developerSlug = context.req.param("slug");
    if (!/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])?$/.test(developerSlug)) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "A valid developer slug is required." } }, 400);
    }
    const rate = await limited(context, dependencies, user.canonicalUserId, "follow-read");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.interactions.followStatus({ developerSlug, canonicalUserId: user.canonicalUserId }) }); }
    catch (error) {
      if (error instanceof MarketplaceInteractionError) return respond(context, { error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : 400);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The follow status could not be loaded." } }, 500);
    }
  });

  routes.post("/developers/by-slug/:slug/follow", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const developerSlug = context.req.param("slug");
    if (!/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])?$/.test(developerSlug)) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "A valid developer slug is required." } }, 400);
    }
    const rate = await limited(context, dependencies, user.canonicalUserId, "follow-write");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.interactions.followBySlug({ developerSlug, canonicalUserId: user.canonicalUserId }) }, 201); }
    catch (error) {
      if (error instanceof MarketplaceInteractionError) return respond(context, { error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : 400);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The developer could not be followed." } }, 500);
    }
  });

  routes.delete("/developers/by-slug/:slug/follow", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const developerSlug = context.req.param("slug");
    if (!/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])?$/.test(developerSlug)) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "A valid developer slug is required." } }, 400);
    }
    const rate = await limited(context, dependencies, user.canonicalUserId, "follow-write");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.interactions.unfollowBySlug({ developerSlug, canonicalUserId: user.canonicalUserId }) }); }
    catch (error) {
      if (error instanceof MarketplaceInteractionError) return respond(context, { error: { code: error.code, message: error.message } }, error.code === "NOT_FOUND" ? 404 : 400);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The developer could not be unfollowed." } }, 500);
    }
  });

  return routes;
}
