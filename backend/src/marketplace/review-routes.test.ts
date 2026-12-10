import assert from "node:assert/strict";
import test from "node:test";
import { createMarketplaceReviewRoutes } from "./review-routes.js";

const user = { canonicalUserId: "018f0000-0000-7000-8000-000000000001" };
function createApp(options: { authenticated?: boolean; rateAllowed?: boolean; identityThrows?: boolean; rateThrows?: boolean } = {}) {
  const calls: string[] = [];
  const app = createMarketplaceReviewRoutes({
    resolveIdentity: async () => { if (options.identityThrows) throw new Error("identity unavailable"); return options.authenticated === false ? null : user; },
    rateLimit: async () => { if (options.rateThrows) throw new Error("limiter unavailable"); return options.rateAllowed !== false; },
    reviews: {
      submit: async (input) => { calls.push("submit:" + input.canonicalUserId); return { reviewId: "018f0000-0000-7000-8000-000000000002", status: "pending" }; },
      edit: async (input) => { calls.push("edit:" + input.canonicalUserId); return { status: "pending" }; },
      withdraw: async (input) => { calls.push("withdraw:" + input.canonicalUserId); return { status: "withdrawn", replayed: false }; },
      vote: async (input) => { calls.push("vote:" + input.canonicalUserId); return { vote: input.vote }; },
      voteStatuses: async (input) => { calls.push("vote-status:" + input.canonicalUserId); return { votes: Object.fromEntries(input.reviewIds.map((id) => [id, { vote: "helpful", canVote: true }])) }; },
      listMine: async (input) => { calls.push("list:" + input.canonicalUserId); return { reviews: [] }; }
    }
  });
  return { app, calls };
}
const appId = "018f0000-0000-7000-8000-000000000003";
const reviewId = "018f0000-0000-7000-8000-000000000004";
test("review submit requires a canonical session and returns private no-store", async () => {
  const { app } = createApp({ authenticated: false });
  const denied = await app.request("/apps/" + appId + "/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rating: 5, body: "Useful" }) });
  assert.equal(denied.status, 401);
  const allowed = await createApp().app.request("/apps/" + appId + "/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rating: 5, body: "Useful" }) });
  assert.equal(allowed.status, 201);
  assert.equal(allowed.headers.get("Cache-Control"), "private, no-store, max-age=0");
});
test("review routes reject invalid ratings and votes before invoking services", async () => {
  const { app, calls } = createApp();
  const badReview = await app.request("/apps/" + appId + "/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rating: 8, body: "bad" }) });
  const badVote = await app.request("/reviews/" + reviewId + "/votes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vote: "maybe" }) });
  assert.equal(badReview.status, 400);
  assert.equal(badVote.status, 400);
  assert.deepEqual(calls, []);
});
test("batch review vote status is authenticated, private and canonical-user scoped", async () => {
  const { app, calls } = createApp();
  const response = await app.request("/me/review-votes?reviewIds=" + reviewId);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.deepEqual(calls, ["vote-status:" + user.canonicalUserId]);
  const denied = await createApp({ authenticated: false }).app.request("/me/review-votes?reviewIds=" + reviewId);
  assert.equal(denied.status, 401);
  const invalid = await createApp().app.request("/me/review-votes?reviewIds=bad");
  assert.equal(invalid.status, 400);
});
test("batch review vote status has an independent read rate limit", async () => {
  const { app } = createApp({ rateAllowed: false });
  const response = await app.request("/me/review-votes?reviewIds=" + reviewId);
  assert.equal(response.status, 429);
});
test("review vote route limits authenticated users", async () => {
  const { app } = createApp({ rateAllowed: false });
  const response = await app.request("/reviews/" + reviewId + "/votes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vote: "helpful" }) });
  assert.equal(response.status, 429);
});

test("author withdrawal is authenticated, identity-scoped and private no-store", async () => {
  const { app, calls } = createApp();
  const response = await app.request("/reviews/" + reviewId, { method: "DELETE" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.deepEqual(calls, ["withdraw:" + user.canonicalUserId]);
  const denied = await createApp({ authenticated: false }).app.request("/reviews/" + reviewId, { method: "DELETE" });
  assert.equal(denied.status, 401);
  const invalid = await createApp().app.request("/reviews/not-a-uuid", { method: "DELETE" });
  assert.equal(invalid.status, 404);
  const limited = await createApp({ rateAllowed: false }).app.request("/reviews/" + reviewId, { method: "DELETE" });
  assert.equal(limited.status, 429);
});

test("my review history is private, identity-scoped and bounded", async () => {
  const { app, calls } = createApp();
  const response = await app.request("/me/reviews?limit=12");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.deepEqual(calls, ["list:" + user.canonicalUserId]);
  const invalid = await app.request("/me/reviews?limit=1000");
  assert.equal(invalid.status, 400);
  const unauthenticated = await createApp({ authenticated: false }).app.request("/me/reviews");
  assert.equal(unauthenticated.status, 401);
});

const reviewRouteCases: Array<{ name: string; path: string; method: "GET" | "POST" | "PATCH" | "DELETE"; body?: Record<string, string | number> }> = [
  { name: "history", path: "/me/reviews", method: "GET" },
  { name: "submit", path: "/apps/" + appId + "/reviews", method: "POST", body: { rating: 5, body: "Useful" } },
  { name: "edit", path: "/reviews/" + reviewId, method: "PATCH", body: { rating: 5, body: "Updated" } },
  { name: "withdraw", path: "/reviews/" + reviewId, method: "DELETE" },
  { name: "vote status", path: "/me/review-votes?reviewIds=" + reviewId, method: "GET" },
  { name: "vote", path: "/reviews/" + reviewId + "/votes", method: "POST", body: { vote: "helpful" } }
] as const;

test("all review routes fail closed when canonical identity resolution throws", async () => {
  for (const route of reviewRouteCases) {
    const { app, calls } = createApp({ identityThrows: true });
    const response = await app.request(route.path, {
      method: route.method,
      headers: route.body ? { "Content-Type": "application/json" } : undefined,
      body: route.body ? JSON.stringify(route.body) : undefined
    });
    assert.equal(response.status, 401, route.name);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0", route.name);
    assert.deepEqual(calls, [], route.name);
  }
});

test("all review routes fail closed when rate limiting throws", async () => {
  for (const route of reviewRouteCases) {
    const { app, calls } = createApp({ rateThrows: true });
    const response = await app.request(route.path, {
      method: route.method,
      headers: route.body ? { "Content-Type": "application/json" } : undefined,
      body: route.body ? JSON.stringify(route.body) : undefined
    });
    assert.equal(response.status, 503, route.name);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0", route.name);
    assert.deepEqual(calls, [], route.name);
  }
});
