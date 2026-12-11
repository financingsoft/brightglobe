import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import { createMarketplaceSupportCaseRoutes } from "./support-case-requester-routes.js";

function createApp(authenticated = false) {
  const app = new Hono();
  app.route("/api/v1/play", createMarketplaceSupportCaseRoutes({
    resolveIdentity: async () => authenticated ? { canonicalUserId: "018f0000-0000-7000-8000-000000000001" } : null,
    cases: {
      create: async () => ({ case: { id: "018f0000-0000-7000-8000-000000000002" }, replayed: false }),
      list: async () => [],
      get: async () => ({ id: "018f0000-0000-7000-8000-000000000002", messages: [] }),
      appendMessage: async () => ({ message: { id: "018f0000-0000-7000-8000-000000000003" }, replayed: false })
    },
    rateLimit: async () => true
  }));
  return app;
}

test("requester support endpoints fail closed without a canonical BrightGlobe session", async () => {
  const app = createApp(false);
  for (const [path, method] of [
    ["/api/v1/play/me/support-cases", "GET"],
    ["/api/v1/play/support-cases", "POST"],
    ["/api/v1/play/support-cases/018f0000-0000-7000-8000-000000000002", "GET"],
    ["/api/v1/play/support-cases/018f0000-0000-7000-8000-000000000002/messages", "POST"]
  ] as const) {
    const response = await app.request(path, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": "requester-route-test-0001" },
      ...(method === "POST" ? { body: JSON.stringify({ category: "other", subject: "Help", body: "Please help." }) } : {})
    });
    assert.equal(response.status, 401, path);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  }
});

test("requester support creation validates the request before invoking service dependencies", async () => {
  const app = createApp(true);
  const response = await app.request("/api/v1/play/support-cases", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "requester-route-test-0001" },
    body: JSON.stringify({ category: "invalid", subject: "", body: "" })
  });
  assert.equal(response.status, 400);
});
