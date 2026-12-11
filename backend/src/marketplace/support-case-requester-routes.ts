import { Hono, type Context } from "hono";
import { z } from "zod";
import { SupportCaseServiceError } from "../marketplace-support-case-service.js";

export interface MarketplaceSupportCaseDependencies {
  resolveIdentity(request: Request): Promise<{ canonicalUserId: string } | null>;
  cases: {
    create(input: { canonicalUserId: string; category: "account_access" | "listing_correction" | "download_issue" | "safety_report" | "privacy_request" | "copyright_complaint" | "developer_dispute" | "other"; subject: string; body: string; developerId?: string; appId?: string; idempotencyKey: string; requestId?: string }): Promise<unknown>;
    list(input: { canonicalUserId: string; limit?: number; before?: Date }): Promise<unknown>;
    get(input: { caseId: string; canonicalUserId: string }): Promise<unknown>;
    appendMessage(input: { caseId: string; canonicalUserId: string; body: string; idempotencyKey: string; requestId?: string }): Promise<unknown>;
  };
  rateLimit(keys: string[]): Promise<boolean>;
}
const uuidV7 = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
const createSchema = z.object({
  category: z.enum(["account_access", "listing_correction", "download_issue", "safety_report", "privacy_request", "copyright_complaint", "developer_dispute", "other"]),
  subject: z.string().trim().min(1).max(180),
  body: z.string().trim().min(1).max(8000),
  developerId: uuidV7.optional(),
  appId: uuidV7.optional()
}).strict().refine((value) => !value.appId || Boolean(value.developerId));
const messageSchema = z.object({ body: z.string().trim().min(1).max(8000) }).strict();

function respond(context: Context, body: unknown, status = 200) {
  return context.json(body, status as 200, {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "Vary": "Origin, Cookie, Authorization",
    "X-Request-Id": context.req.header("X-Request-Id") ?? crypto.randomUUID()
  });
}
async function actor(context: Context, dependencies: MarketplaceSupportCaseDependencies) {
  try { return await dependencies.resolveIdentity(context.req.raw); } catch { return null; }
}
async function limited(context: Context, dependencies: MarketplaceSupportCaseDependencies, userId: string, action: string) {
  try {
    return await dependencies.rateLimit(["user:" + userId + ":play-support-" + action])
      ? null : respond(context, { error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." } }, 429);
  } catch {
    return respond(context, { error: { code: "RATE_LIMIT_UNAVAILABLE", message: "The service is temporarily unavailable." } }, 503);
  }
}
function errorResponse(context: Context, error: unknown) {
  if (error instanceof SupportCaseServiceError) {
    const status = error.code === "NOT_FOUND" ? 404 : error.code === "FORBIDDEN" ? 403 : error.code === "CONFLICT" || error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 400;
    return respond(context, { error: { code: error.code, message: error.message } }, status);
  }
  return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The support request could not be completed." } }, 500);
}
function idempotencyKey(context: Context) {
  return context.req.header("Idempotency-Key") ?? "";
}
function requestId(context: Context) {
  return context.req.header("X-Request-Id") ?? context.req.header("CF-Ray") ?? undefined;
}

export function createMarketplaceSupportCaseRoutes(dependencies: MarketplaceSupportCaseDependencies) {
  const routes = new Hono();
  routes.get("/me/support-cases", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, user.canonicalUserId, "read");
    if (rate) return rate;
    const rawLimit = context.req.query("limit");
    const limit = rawLimit === undefined ? 20 : Number(rawLimit);
    const beforeValue = context.req.query("before");
    const before = beforeValue ? new Date(beforeValue) : undefined;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50 || (before && Number.isNaN(before.getTime()))) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "The limit or cursor is invalid." } }, 400);
    }
    try { return respond(context, { data: await dependencies.cases.list({ canonicalUserId: user.canonicalUserId, limit, before }) }); }
    catch (error) { return errorResponse(context, error); }
  });
  routes.post("/support-cases", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, user.canonicalUserId, "create");
    if (rate) return rate;
    const parsed = createSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "Support case fields are invalid or exceed their limits." } }, 400);
    try {
      const result = await dependencies.cases.create({ canonicalUserId: user.canonicalUserId, ...parsed.data, idempotencyKey: idempotencyKey(context), requestId: requestId(context) });
      return respond(context, { data: result }, typeof result === "object" && result !== null && "replayed" in result && result.replayed === true ? 200 : 201);
    } catch (error) { return errorResponse(context, error); }
  });
  routes.get("/support-cases/:caseId", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const caseId = context.req.param("caseId");
    if (!uuidV7.safeParse(caseId).success) return respond(context, { error: { code: "NOT_FOUND", message: "The support case does not exist." } }, 404);
    const rate = await limited(context, dependencies, user.canonicalUserId, "read");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.cases.get({ caseId, canonicalUserId: user.canonicalUserId }) }); }
    catch (error) { return errorResponse(context, error); }
  });
  routes.post("/support-cases/:caseId/messages", async (context) => {
    const user = await actor(context, dependencies);
    if (!user) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const caseId = context.req.param("caseId");
    if (!uuidV7.safeParse(caseId).success) return respond(context, { error: { code: "NOT_FOUND", message: "The support case does not exist." } }, 404);
    const rate = await limited(context, dependencies, user.canonicalUserId, "reply");
    if (rate) return rate;
    const parsed = messageSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "A non-empty message of at most 8000 characters is required." } }, 400);
    try {
      const result = await dependencies.cases.appendMessage({ caseId, canonicalUserId: user.canonicalUserId, ...parsed.data, idempotencyKey: idempotencyKey(context), requestId: requestId(context) });
      return respond(context, { data: result }, typeof result === "object" && result !== null && "replayed" in result && result.replayed === true ? 200 : 201);
    } catch (error) { return errorResponse(context, error); }
  });
  return routes;
}
