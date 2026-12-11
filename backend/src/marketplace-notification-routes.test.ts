import assert from "node:assert/strict";
import test from "node:test";
import { createMarketplaceNotificationRoutes } from "./marketplace-notification-routes.js";

const canonicalUserId = "018f47b2-5c20-7a00-8000-000000000001";

function createRoutes(options: { authenticated?: boolean } = {}) {
  const calls: unknown[] = [];
  const routes = createMarketplaceNotificationRoutes({
    resolveIdentity: async () => options.authenticated === false ? null : { canonicalUserId },
    rateLimit: async () => true,
    notifications: {
      list: async (input) => { calls.push(["list", input]); return { items: [], unreadCount: 0 }; },
      markRead: async (input) => { calls.push(["read", input]); return true; },
      getPreferences: async (id) => { calls.push(["get-preferences", id]); return { emailOptionalEnabled: false, emailFrequency: "immediate" }; },
      updatePreferences: async (input) => { calls.push(["update-preferences", input]); return input; }
    }
  });
  return { routes, calls };
}

test("notification inbox is private, authenticated and scoped to the canonical session", async () => {
  const { routes, calls } = createRoutes();
  const response = await routes.request("/me/notifications?limit=20");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.deepEqual(calls[0], ["list", { canonicalUserId, limit: 20, before: undefined }]);
});

test("notification preferences expose only optional email settings", async () => {
  const { routes, calls } = createRoutes();
  const response = await routes.request("/me/notification-preferences", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ emailOptionalEnabled: true, emailFrequency: "daily" })
  });
  assert.equal(response.status, 200);
  assert.deepEqual(calls[0], ["update-preferences", {
    canonicalUserId, emailOptionalEnabled: true, emailFrequency: "daily"
  }]);
});

test("notification read mutation is scoped and idempotent", async () => {
  const { routes, calls } = createRoutes();
  const notificationId = "018f47b2-5c20-7a00-8000-000000000002";
  const response = await routes.request("/me/notifications/" + notificationId + "/read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(response.status, 200);
  assert.deepEqual(calls[0], ["read", { canonicalUserId, notificationId }]);
});

test("notification preference API rejects attempts to alter mandatory delivery policy", async () => {
  const { routes, calls } = createRoutes();
  const response = await routes.request("/me/notification-preferences", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ emailOptionalEnabled: false, emailFrequency: "weekly", disableSecurityNotices: true })
  });
  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

test("notification routes reject missing canonical authentication", async () => {
  const { routes } = createRoutes({ authenticated: false });
  const response = await routes.request("/me/notifications");
  assert.equal(response.status, 401);
});
