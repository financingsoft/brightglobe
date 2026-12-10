import { Hono, type Context } from "hono";
import { z } from "zod";
import { MarketplaceReviewError } from "../marketplace-reviews.js";

export interface MarketplaceReviewRouteDependencies {
  resolveIdentity(request: Request): Promise<{ canonicalUserId: string } | null>;
  reviews: {
    submit(input: { appId: string; canonicalUserId: string; rating: number; title?: string | null; body: string }): Promise<unknown>;
    edit(input: { reviewId: string; canonicalUserId: string; rating: number; title?: string | null; body: string; changeReason?: string }): Promise<unknown>;
    withdraw(input: { reviewId: string; canonicalUserId: string }): Promise<unknown>;
    vote(input: { reviewId: string; canonicalUserId: string; vote: "helpful" | "not_helpful" }): Promise<unknown>;
    voteStatuses(input: { reviewIds: string[]; canonicalUserId: string }): Promise<unknown>;
    listMine(input: { canonicalUserId: string; limit?: number }): Promise<unknown>;
  };
  rateLimit(keys: string[]): Promise<boolean>;
}
const uuidV7 = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
const reviewBody = z.object({
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(160).nullable().optional(),
  body: z.string().trim().min(1).max(5000),
  changeReason: z.string().trim().max(500).optional()
}).strict();
function respond(context: Context, body: unknown, status = 200) {
  return context.json(body, status as 200, { "Cache-Control": "private, no-store, max-age=0", "Pragma": "no-cache", "Vary": "Origin, Cookie, Authorization" });
}
function errorResponse(context: Context, error: unknown) {
  if (error instanceof MarketplaceReviewError) {
    const status = error.code === "NOT_FOUND" ? 404 : error.code === "CONFLICT" ? 409 : error.code === "INVALID_STATE" ? 409 : 400;
    return respond(context, { error: { code: error.code, message: error.message } }, status);
  }
  return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The review request could not be completed." } }, 500);
}
async function authenticate(context: Context, dependencies: MarketplaceReviewRouteDependencies) {
  try { return await dependencies.resolveIdentity(context.req.raw); } catch { return null; }
}
async function limit(context: Context, dependencies: MarketplaceReviewRouteDependencies, userId: string, action: string) {
  try {
    return await dependencies.rateLimit(["user:" + userId + ":play-review-" + action])
      ? null : respond(context, { error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." } }, 429);
  } catch {
    return respond(context, { error: { code: "RATE_LIMIT_UNAVAILABLE", message: "The service is temporarily unavailable." } }, 503);
  }
}
export function createMarketplaceReviewRoutes(dependencies: MarketplaceReviewRouteDependencies) {
  const routes = new Hono();
  routes.get("/me/reviews", async (context) => {
    const user = await authenticate(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limit(context, dependencies, user.canonicalUserId, "history-read");
    if (rate) return rate;
    const rawLimit = context.req.query("limit");
    const pageLimit = rawLimit === undefined ? 20 : Number(rawLimit);
    if (!Number.isInteger(pageLimit) || pageLimit < 1 || pageLimit > 50) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "Limit must be an integer between 1 and 50." } }, 400);
    }
    try { return respond(context, { data: await dependencies.reviews.listMine({ canonicalUserId: user.canonicalUserId, limit: pageLimit }) }); }
    catch (error) { return errorResponse(context, error); }
  });
  routes.post("/apps/:appId/reviews", async (context) => {
    const user = await authenticate(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const appId = context.req.param("appId");
    if (!uuidV7.safeParse(appId).success) return respond(context, { error: { code: "NOT_FOUND", message: "The published app was not found." } }, 404);
    const rate = await limit(context, dependencies, user.canonicalUserId, "submit");
    if (rate) return rate;
    const parsed = reviewBody.omit({ changeReason: true }).safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "A rating from 1 to 5 and a review body of at most 5000 characters are required." } }, 400);
    try { return respond(context, { data: await dependencies.reviews.submit({ appId, canonicalUserId: user.canonicalUserId, ...parsed.data }) }, 201); }
    catch (error) { return errorResponse(context, error); }
  });
  routes.patch("/reviews/:reviewId", async (context) => {
    const user = await authenticate(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const reviewId = context.req.param("reviewId");
    if (!uuidV7.safeParse(reviewId).success) return respond(context, { error: { code: "NOT_FOUND", message: "The review was not found." } }, 404);
    const rate = await limit(context, dependencies, user.canonicalUserId, "edit");
    if (rate) return rate;
    const parsed = reviewBody.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "Review fields are invalid or exceed their limits." } }, 400);
    try { return respond(context, { data: await dependencies.reviews.edit({ reviewId, canonicalUserId: user.canonicalUserId, ...parsed.data }) }); }
    catch (error) { return errorResponse(context, error); }
  });
  routes.delete("/reviews/:reviewId", async (context) => {
    const user = await authenticate(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const reviewId = context.req.param("reviewId");
    if (!uuidV7.safeParse(reviewId).success) return respond(context, { error: { code: "NOT_FOUND", message: "The review was not found." } }, 404);
    const rate = await limit(context, dependencies, user.canonicalUserId, "withdraw");
    if (rate) return rate;
    try {
      return respond(context, { data: await dependencies.reviews.withdraw({ reviewId, canonicalUserId: user.canonicalUserId }) });
    } catch (error) {
      return errorResponse(context, error);
    }
  });
  routes.get("/me/review-votes", async (context) => {
    const user = await authenticate(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const reviewIds = (context.req.query("reviewIds") ?? "").split(",");
    if (reviewIds.length < 1 || reviewIds.length > 50 || new Set(reviewIds).size !== reviewIds.length ||
        reviewIds.some((id) => !uuidV7.safeParse(id).success)) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "Provide 1 to 50 unique review UUIDv7 identifiers." } }, 400);
    }
    const rate = await limit(context, dependencies, user.canonicalUserId, "vote-status-read");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.reviews.voteStatuses({ reviewIds, canonicalUserId: user.canonicalUserId }) }); }
    catch (error) { return errorResponse(context, error); }
  });
  routes.post("/reviews/:reviewId/votes", async (context) => {
    const user = await authenticate(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const reviewId = context.req.param("reviewId");
    if (!uuidV7.safeParse(reviewId).success) return respond(context, { error: { code: "NOT_FOUND", message: "The published review was not found." } }, 404);
    const rate = await limit(context, dependencies, user.canonicalUserId, "vote");
    if (rate) return rate;
    const body = z.object({ vote: z.enum(["helpful", "not_helpful"]) }).strict().safeParse(await context.req.json().catch(() => null));
    if (!body.success) return respond(context, { error: { code: "INVALID_INPUT", message: "Vote must be helpful or not_helpful." } }, 400);
    try { return respond(context, { data: await dependencies.reviews.vote({ reviewId, canonicalUserId: user.canonicalUserId, vote: body.data.vote }) }); }
    catch (error) { return errorResponse(context, error); }
  });
  return routes;
}
