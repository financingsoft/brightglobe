import assert from "node:assert/strict";
import test from "node:test";
import { createDeveloperAnalyticsRoutes, type DeveloperAnalyticsRouteDependencies } from "./developer-analytics-routes.js";

const developerId = "018f47b2-5c20-7a00-8000-000000000002";
const userId = "018f47b2-5c20-7a00-8000-000000000001";

function setup(overrides: Partial<DeveloperAnalyticsRouteDependencies> = {}) {
  const calls: unknown[] = [];
  const dependencies: DeveloperAnalyticsRouteDependencies = {
    resolveIdentity: async () => ({ canonicalUserId: userId }),
    getAnalytics: async (input) => {
      calls.push(input);
      return { from: input.from.toISOString(), toExclusive: input.toExclusive.toISOString(), appId: input.appId ?? null, totals: { impression: 4 }, daily: [] };
    },
    rateLimit: async () => true,
    ...overrides
  };
  return { app: createDeveloperAnalyticsRoutes(dependencies), calls };
}

test("developer analytics requires a canonical signed-in identity", async () => {
  const { app, calls } = setup({ resolveIdentity: async () => null });
  const response = await app.request("/developers/" + developerId + "/analytics?from=2026-12-01&to=2026-12-07");
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.equal(calls.length, 0);
});

test("developer analytics accepts a bounded UTC range and returns private aggregate data", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/analytics?from=2026-12-01&to=2026-12-07");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  const body = await response.json() as { data: { totals: { impression: number } } };
  assert.equal(body.data.totals.impression, 4);
  assert.deepEqual(calls, [{
    developerId, actorCanonicalUserId: userId,
    from: new Date("2026-12-01T00:00:00.000Z"),
    toExclusive: new Date("2026-12-08T00:00:00.000Z")
  }]);
});

test("developer analytics supports an app filter but does not accept extra query parameters", async () => {
  const appId = "018f47b2-5c20-7a00-8000-000000000003";
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/analytics?from=2026-12-01&to=2026-12-07&appId=" + appId);
  assert.equal(response.status, 200);
  assert.equal((calls[0] as { appId?: string }).appId, appId);

  const invalid = await app.request("/developers/" + developerId + "/analytics?from=2026-12-01&to=2026-12-07&email=user@example.com");
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 1);
});

test("developer analytics rejects invalid calendar dates and ranges over 90 days", async () => {
  const { app, calls } = setup();
  const invalidDate = await app.request("/developers/" + developerId + "/analytics?from=2026-02-30&to=2026-03-01");
  assert.equal(invalidDate.status, 400);
  const tooLong = await app.request("/developers/" + developerId + "/analytics?from=2026-01-01&to=2026-04-01");
  assert.equal(tooLong.status, 400);
  const reversed = await app.request("/developers/" + developerId + "/analytics?from=2026-12-08&to=2026-12-01");
  assert.equal(reversed.status, 400);
  assert.equal(calls.length, 0);
});

test("developer analytics rate limits before aggregate queries", async () => {
  const { app, calls } = setup({ rateLimit: async () => false });
  const response = await app.request("/developers/" + developerId + "/analytics?from=2026-12-01&to=2026-12-07");
  assert.equal(response.status, 429);
  assert.equal(calls.length, 0);
});

test("developer analytics fails closed when the rate limiter is unavailable", async () => {
  const { app, calls } = setup({ rateLimit: async () => { throw new Error("unavailable"); } });
  const response = await app.request("/developers/" + developerId + "/analytics?from=2026-12-01&to=2026-12-07");
  assert.equal(response.status, 503);
  assert.equal(calls.length, 0);
});


test("developer analytics rejects duplicate query parameters instead of accepting ambiguous values", async () => {
  const { app, calls } = setup();
  const duplicateFrom = await app.request("/developers/" + developerId + "/analytics?from=2026-12-01&from=2026-12-02&to=2026-12-07");
  const duplicateApp = await app.request("/developers/" + developerId + "/analytics?from=2026-12-01&to=2026-12-07&appId=018f47b2-5c20-7a00-8000-000000000003&appId=018f47b2-5c20-7a00-8000-000000000004");
  assert.equal(duplicateFrom.status, 400);
  assert.equal(duplicateApp.status, 400);
  assert.equal(calls.length, 0);
});
