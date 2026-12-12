import assert from "node:assert/strict";
import test from "node:test";
import { createStaffReviewApp, projectListingAssignmentHistory, projectStaffReportDetail } from "./marketplace-staff-review-app.js";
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

test("staff report detail hides reporter IDs, copyright and evidence fields without explicit permissions", () => {
  const report = {
    id: "report-1",
    reporterCanonicalUserId: "private-reporter-id",
    details: "A report summary.",
    evidence: { objectVersionId: "private-object-version" },
    copyrightNotice: { claimantEmail: "claimant@example.invalid", workDescription: "Protected work" },
    events: [{
      id: "event-1",
      actorCanonicalUserId: "private-user-id",
      actorStaffPrincipalId: "private-staff-id",
      eventType: "finding",
      note: "A safe internal note.",
      evidence: { objectVersionId: "private-event-object-version" }
    }]
  };

  const ordinary = projectStaffReportDetail(report, new Set(["globe.play.report.read"]));
  assert.equal("reporterCanonicalUserId" in ordinary, false);
  assert.equal("evidence" in ordinary, false);
  assert.equal("copyrightNotice" in ordinary, false);
  const ordinaryEvents = ordinary.events as Array<Record<string, unknown>>;
  assert.equal("actorCanonicalUserId" in ordinaryEvents[0]!, false);
  assert.equal("actorStaffPrincipalId" in ordinaryEvents[0]!, false);
  assert.equal("evidence" in ordinaryEvents[0]!, false);

  const restricted = projectStaffReportDetail(report, new Set([
    "globe.play.report.read",
    "globe.play.copyright.read",
    "globe.play.evidence.read"
  ]));
  assert.deepEqual(restricted.evidence, report.evidence);
  assert.deepEqual(restricted.copyrightNotice, report.copyrightNotice);
  const restrictedEvents = restricted.events as Array<Record<string, unknown>>;
  assert.deepEqual(restrictedEvents[0]?.evidence, report.events[0]?.evidence);
  assert.equal("actorStaffPrincipalId" in restrictedEvents[0]!, false);
});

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

test("incident operations, reads and mutations require an authenticated staff session", async () => {
  const incidentId = "018f0000-0000-7000-8000-000000000001";
  const requests: Array<{ path: string; method: "GET" | "POST" | "PATCH"; body?: unknown }> = [
    { path: "/api/v1/staff/play/operations/health", method: "GET" },
    { path: "/api/v1/staff/play/incidents", method: "GET" },
    { path: "/api/v1/staff/play/incidents/" + incidentId, method: "GET" },
    { path: "/api/v1/staff/play/incidents", method: "POST", body: {
      title: "Unauthorized incident", summary: "This request must not create an incident.",
      incidentType: "security", severity: "sev1", reasonCode: "unauthorized_attempt"
    } },
    { path: "/api/v1/staff/play/incidents/" + incidentId, method: "PATCH", body: {
      expectedVersion: 1, status: "identified", reasonCode: "unauthorized_attempt"
    } }
  ];
  for (const request of requests) {
    const response = await createApp().request(request.path, {
      method: request.method,
      headers: {
        Origin: "https://staff.example.invalid",
        "CF-Connecting-IP": "192.0.2.10",
        "Content-Type": "application/json",
        "Idempotency-Key": "incident-auth-test-0001"
      },
      ...(request.body ? { body: JSON.stringify(request.body) } : {})
    });
    assert.equal(response.status, 401, request.path);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  }
});

test("staff platform analytics capabilities, read and export routes fail closed without a staff session", async () => {
  for (const path of [
    "/api/v1/staff/play/analytics/capabilities",
    "/api/v1/staff/play/analytics?from=2026-12-12&to=2026-12-12",
    "/api/v1/staff/play/analytics/export?from=2026-12-12&to=2026-12-12"
  ]) {
    const response = await createApp().request(path, {
      headers: { Origin: "https://staff.example.invalid", "CF-Connecting-IP": "192.0.2.10" }
    });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  }
});

test("first-party review moderation queue is mounted on the dedicated staff permission surface", async () => {
  const response = await createApp().request("/api/v1/staff/play/reviews", {
    headers: { Origin: "https://staff.example.invalid", "CF-Connecting-IP": "192.0.2.10" }
  });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
});

test("first-party review claim route fails closed without a staff session", async () => {
  const response = await createApp().request("/api/v1/staff/play/reviews/018f0000-0000-7000-8000-000000000001/claim", {
    method: "POST",
    headers: { Origin: "https://staff.example.invalid", "CF-Connecting-IP": "192.0.2.10", "Content-Type": "application/json", "Idempotency-Key": "review-claim-test-0001" },
    body: JSON.stringify({ reason: "Assigned for independent review." })
  });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
});
test("first-party review finding route fails closed without a staff session", async () => {
  const response = await createApp().request("/api/v1/staff/play/reviews/018f0000-0000-7000-8000-000000000001/findings", {
    method: "POST",
    headers: { Origin: "https://staff.example.invalid", "CF-Connecting-IP": "192.0.2.10", "Content-Type": "application/json", "Idempotency-Key": "review-finding-test-0001" },
    body: JSON.stringify({ reasonCode: "off_topic_or_not_firsthand", note: "The content is not a firsthand app experience." })
  });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
});

test("first-party review decision route fails closed without a staff session", async () => {
  const response = await createApp().request("/api/v1/staff/play/reviews/018f0000-0000-7000-8000-000000000001/decision", {
    method: "POST",
    headers: { Origin: "https://staff.example.invalid", "CF-Connecting-IP": "192.0.2.10", "Content-Type": "application/json", "Idempotency-Key": "review-decision-test-0001" },
    body: JSON.stringify({ decision: "approved", reasonCode: "other_policy_violation", note: "Reviewed against the first-party review policy." })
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


test("listing assignment history projection omits staff identities, notes, evidence and idempotency data", () => {
  const assignedAt = new Date("2026-12-09T10:00:00.000Z");
  const history = projectListingAssignmentHistory([
    { status: "completed", assignedAt, completedAt: new Date("2026-12-09T11:00:00.000Z"), reason: "Claimed for independent review." }
  ], [
    { eventType: "assigned", reasonCode: "reviewer_claimed", createdAt: assignedAt }
  ]);
  assert.deepEqual(history.assignments[0], {
    status: "completed", assignedAt: "2026-12-09T10:00:00.000Z",
    completedAt: "2026-12-09T11:00:00.000Z", reason: "Claimed for independent review."
  });
  assert.deepEqual(history.events[0], {
    eventType: "assigned", reasonCode: "reviewer_claimed", createdAt: "2026-12-09T10:00:00.000Z"
  });
  assert.equal(JSON.stringify(history).includes("staffPrincipalId"), false);
  assert.equal(JSON.stringify(history).includes("evidence"), false);
  assert.equal(JSON.stringify(history).includes("idempotencyKey"), false);
});

test("first-party review appeal claim and decision routes fail closed without a staff session", async () => {
  for (const [url, method, body] of [
    ["/api/v1/staff/play/review-appeals/018f0000-0000-7000-8000-000000000001/claim", "POST", { reason: "Independent appeal review assignment." }],
    ["/api/v1/staff/play/review-appeals/018f0000-0000-7000-8000-000000000001/decision", "POST", { outcome: "upheld", reasonCode: "other_policy_violation", note: "The original review decision is supported." }],
    ["/api/v1/staff/play/reviews/018f0000-0000-7000-8000-000000000001/enforcement-requests", "POST", { action: "hide", reasonCode: "spam_or_advertising", note: "The published review violates the spam policy." }],
    ["/api/v1/staff/play/publisher-responses/018f0000-0000-7000-8000-000000000001/decision", "POST", { decision: "approved", reasonCode: "other_policy_violation", note: "The publisher response complies with policy." }]
  ] as const) {
    const response = await createApp().request(url, { method, headers: { Origin: "https://staff.example.invalid", "CF-Connecting-IP": "192.0.2.10", "Content-Type": "application/json", "Idempotency-Key": "review-batch-test-0001" }, body: JSON.stringify(body) });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  }
});


test("support case staff endpoints fail closed without a staff session", async () => {
  const requests: Array<[string, string, string?]> = [
    ["/api/v1/staff/play/support-cases", "GET"],
    ["/api/v1/staff/play/support-cases/018f0000-0000-7000-8000-000000000001", "GET"],
    ["/api/v1/staff/play/support-cases/018f0000-0000-7000-8000-000000000001/messages", "POST"],
    ["/api/v1/staff/play/support-cases/018f0000-0000-7000-8000-000000000001/assignment", "POST"],
    ["/api/v1/staff/play/support-cases/018f0000-0000-7000-8000-000000000001/transitions", "POST"],
    ["/api/v1/staff/play/audit/verify", "POST"]
  ];
  for (const [url, method] of requests) {
    const response = await createApp().request(url, {
      method,
      headers: {
        Origin: "https://staff.example.invalid",
        "CF-Connecting-IP": "192.0.2.10",
        "Content-Type": "application/json",
        "Idempotency-Key": "support-route-test-0001"
      },
      ...(method === "POST" ? { body: JSON.stringify({ body: "Hello", visibility: "requester", action: "resolve", expectedVersion: 1, reasonCode: "resolved" }) } : {})
    });
    assert.equal(response.status, 401, url);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  }
});
