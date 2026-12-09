import assert from "node:assert/strict";
import test from "node:test";
import { createStaffReviewApp } from "./marketplace-staff-review-app.js";
import type { Database } from "./db/client.js";
import type { BetterAuthInstance } from "./auth.js";

function createApp(rateAllowed = true) {
  const db = {} as Database;
  const auth = { api: { getSession: async () => null } } as unknown as BetterAuthInstance;
  const app = createStaffReviewApp({
    db,
    auth,
    allowedOrigins: ["https://staff.example.invalid"],
    rateLimiter: { limit: async () => ({ success: rateAllowed }) }
  });
  return app;
}

test("staff review health endpoint is private and does not require database or rate-limit availability", async () => {
  const response = await createApp(false).request("/health/live");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.deepEqual(await response.json(), { status: "ok", service: "globe-play-staff-review" });
});

test("staff review API rejects untrusted origins before processing requests", async () => {
  const response = await createApp().request("/api/v1/staff/play/submissions", {
    headers: { Origin: "https://attacker.example.invalid", "CF-Connecting-IP": "192.0.2.10" }
  });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
});

test("appeal queue is mounted on the dedicated staff permission surface and requires a staff session", async () => {
  const response = await createApp().request("/api/v1/staff/play/appeals", {
    headers: { Origin: "https://staff.example.invalid", "CF-Connecting-IP": "192.0.2.10" }
  });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
});

test("staff review API fails closed when edge rate limiting is unavailable", async () => {
  const response = await createApp(false).request("/api/v1/staff/play/submissions", {
    headers: { Origin: "https://staff.example.invalid", "CF-Connecting-IP": "192.0.2.10" }
  });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
});
