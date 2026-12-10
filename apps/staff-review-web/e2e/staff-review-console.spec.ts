import { expect, test, type Page, type Route } from "@playwright/test";

const apiRoot = "https://api.globeapps.com/staging/play-staff";
const authUrl = "**/staging/api/auth/get-session**";
const cors = {
  "Access-Control-Allow-Origin": "http://127.0.0.1:3100",
  "Access-Control-Allow-Credentials": "true",
  Vary: "Origin"
};
const listingId = "0194a1a0-7b00-7000-8000-000000000001";
const appealId = "0194a1a0-7b00-7000-8000-000000000002";
const reportId = "0194a1a0-7b00-7000-8000-000000000003";
const publisherResponseId = "0194a1a0-7b00-7000-8000-000000000004";
const publisherReviewId = "0194a1a0-7b00-7000-8000-000000000005";
const artifactId = "0194a1a0-7b00-7000-8000-000000000006";
const releaseId = "0194a1a0-7b00-7000-8000-000000000007";
let publisherResponseDecision: { body: Record<string, unknown>; idempotencyKey: string | null } | null = null;

async function json(route: Route, data: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: cors,
    body: JSON.stringify(data)
  });
}

async function installSession(page: Page) {
  await page.route(authUrl, async (route) => {
    await json(route, {
      session: {
        id: "0194a1a0-7b00-7000-8000-000000000010",
        userId: "0194a1a0-7b00-7000-8000-000000000011",
        token: "mock-staff-session",
        expiresAt: "2027-01-01T00:00:00.000Z"
      },
      user: {
        id: "0194a1a0-7b00-7000-8000-000000000011",
        name: "Staff Reviewer",
        email: "reviewer@example.invalid",
        emailVerified: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z"
      }
    });
  });
}

async function installStaffApi(page: Page) {
  let appealAssigned = false;
  let appealHasFinding = false;
  let reportAssigned = false;
  let activeReportQueue = "reports";
  let activeAssignmentFilter = "all";
  await page.route(apiRoot + "/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/staging/play-staff", "");
    const method = request.method();

    if (method === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
          "Access-Control-Allow-Headers": "Accept,Content-Type,Idempotency-Key,X-BG-Staff-Step-Up"
        }
      });
      return;
    }

    if (path === "/api/v1/staff/play/publisher-responses" && method === "GET") {
      await json(route, { data: [{
        id: publisherResponseId, responseId: publisherResponseId, reviewId: publisherReviewId,
        developerId: "0194a1a0-7b00-7000-8000-000000000006", status: "pending",
        revisionId: "0194a1a0-7b00-7000-8000-000000000007",
        body: "Thank you for reporting this issue. Our team has shipped a fix.",
        createdAt: "2026-12-09T12:00:00.000Z"
      }] });
      return;
    }
    if (path === "/api/v1/staff/play/publisher-responses/" + publisherResponseId + "/decision" && method === "POST") {
      const decisionBody = request.postDataJSON() as Record<string, unknown>;
      publisherResponseDecision = {
        body: decisionBody,
        idempotencyKey: request.headers()["idempotency-key"] ?? null
      };
      await json(route, { data: { responseId: publisherResponseId, status: decisionBody.decision, replayed: false } }, 201);
      return;
    }

    if (path === "/api/v1/staff/play/submissions?limit=100" || (path === "/api/v1/staff/play/submissions" && method === "GET")) {
      activeAssignmentFilter = url.searchParams.get("assignment") ?? "all";
      expect(["all", "mine", "assigned", "unassigned"]).toContain(activeAssignmentFilter);
      await json(route, { data: [{ id: listingId, appId: "app-001", appSlug: "example-app", status: "submitted", submittedAt: "2026-12-01T12:00:00.000Z", revisionCount: 1 }] });
      return;
    }
    if (path === "/api/v1/staff/play/submissions/" + listingId && method === "GET") {
      await json(route, { data: {
        id: listingId,
        appId: "app-001",
        appSlug: "example-app",
        status: "submitted",
        submittedAt: "2026-12-01T12:00:00.000Z",
        snapshot: { name: "Example App", locale: "en-US", revisionIds: ["revision-1"] },
        events: []
      } });
      return;
    }
    if (path === "/api/v1/staff/play/submissions/" + listingId + "/assignment-history" && method === "GET") {
      await json(route, { data: {
        assignments: [{ status: "completed", assignedAt: "2026-12-05T09:00:00.000Z", completedAt: "2026-12-05T10:00:00.000Z", reason: "Claimed for independent review." }],
        events: [{ eventType: "assigned", reasonCode: "reviewer_claimed", createdAt: "2026-12-05T09:00:00.000Z" }]
      } });
      return;
    }
    if (path === "/api/v1/staff/play/submissions/" + listingId + "/claim" && method === "POST") {
      await json(route, { data: { assignmentId: "assignment-1" } }, 201);
      return;
    }
    if (path === "/api/v1/staff/play/submissions/" + listingId + "/findings" && method === "POST") {
      await json(route, { data: { eventId: "finding-1" } }, 201);
      return;
    }
    if (path === "/api/v1/staff/play/submissions/" + listingId + "/decision" && method === "POST") {
      expect(request.headers()["x-bg-staff-step-up"]).toBe("mock-single-use-step-up");
      expect(request.headers()["idempotency-key"]).toBeTruthy();
      await json(route, { data: { decision: "approved" } }, 201);
      return;
    }
    if (path === "/api/v1/staff/play/appeals?limit=100" || path === "/api/v1/staff/play/appeals") {
      activeAssignmentFilter = url.searchParams.get("assignment") ?? "all";
      expect(["all", "mine", "assigned", "unassigned"]).toContain(activeAssignmentFilter);
      await json(route, { data: [{ id: appealId, submissionId: listingId, status: "open", createdAt: "2026-12-02T12:00:00.000Z" }] });
      return;
    }
    if (path === "/api/v1/staff/play/appeals/" + appealId) {
      await json(route, { data: { id: appealId, submissionId: listingId, status: "open", assigned: appealAssigned, assignedToCurrentStaff: appealAssigned, reason: "We have corrected the policy issue.", evidence: { references: ["evidence-1"] }, events: appealHasFinding ? [{ id: "appeal-finding-1", eventType: "finding", note: "Evidence reviewed.", createdAt: "2026-12-03T12:00:00.000Z" }] : [] } });
      return;
    }
    if (path === "/api/v1/staff/play/appeals/" + appealId + "/claim" && method === "POST") {
      appealAssigned = true;
      await json(route, { data: { appealId, assignedToStaffPrincipalId: "staff-reviewer", replayed: false } }, 201);
      return;
    }
    if (path === "/api/v1/staff/play/appeals/" + appealId + "/findings" && method === "POST") {
      appealHasFinding = true;
      await json(route, { data: { appealId, eventId: "appeal-finding-1", replayed: false } }, 201);
      return;
    }
    if ((path === "/api/v1/staff/play-reports/" || path === "/api/v1/staff/play-reports") && method === "GET") {
      activeReportQueue = url.searchParams.get("queue") ?? "reports";
      activeAssignmentFilter = url.searchParams.get("assignment") ?? "all";
      expect(["all", "mine", "assigned", "unassigned"]).toContain(activeAssignmentFilter);
      expect(["reports", "copyright", "takedowns"]).toContain(activeReportQueue);
      if (activeReportQueue === "takedowns") {
        await json(route, { data: [{ id: reportId, appId: "app-001", reportType: "copyright", reasonCode: "copyright.infringement", status: "actioned", takedownAt: "2026-12-04T12:00:00.000Z", createdAt: "2026-12-03T12:00:00.000Z" }] });
      } else if (activeReportQueue === "copyright") {
        await json(route, { data: [{ id: reportId, reportType: "copyright", reasonCode: "copyright.infringement", status: "open", createdAt: "2026-12-03T12:00:00.000Z" }] });
      } else {
        await json(route, { data: [{ id: reportId, reportType: "privacy", reasonCode: "privacy.concern", status: "open", createdAt: "2026-12-03T12:00:00.000Z" }] });
      }
      return;
    }
    if (path === "/api/v1/staff/play-reports/" + reportId + "/claim" && method === "POST") {
      reportAssigned = true;
      await json(route, { data: { reportId, assignedToStaffPrincipalId: "staff-reviewer", replayed: false } }, 201);
      return;
    }
    if (path === "/api/v1/staff/play-reports/" + reportId + "/takedown" && method === "POST") {
      expect(request.headers()["x-bg-staff-step-up"]).toBe("mock-single-use-step-up");
      expect(request.headers()["idempotency-key"]).toBeTruthy();
      await json(route, { data: { reportId, status: "takedown", replayed: false } }, 201);
      return;
    }
    if (path === "/api/v1/staff/play-reports/" + reportId && method === "GET") {
      await json(route, { data: activeReportQueue === "takedowns" ? {
        id: reportId, appId: "app-001", reportType: "copyright", status: "actioned",
        takedownAt: "2026-12-04T12:00:00.000Z", restoredAt: null,
        details: "A rights holder reported an infringing listing.", events: []
      } : {
        id: reportId, reportType: activeReportQueue === "copyright" ? "copyright" : "privacy",
        status: "in_review", assigned: reportAssigned, assignedToCurrentStaff: reportAssigned,
        details: "A rights holder reported an infringing listing.",
        ...(activeReportQueue === "copyright" && reportAssigned ? {
          copyrightNotice: { claimantName: "Rights Holder", claimantEmail: "rights@example.invalid" },
          evidence: { objectVersionId: "private-object-version" }
        } : {}),
        events: []
      } });
      return;
    }
    if (path === "/api/v1/staff/play/artifacts/security-reviews" && method === "GET") {
      await json(route, { data: [{ id: artifactId, artifactId, appSlug: "safe-apk-app", versionName: "1.0.0", versionCode: "1", packageIdentifier: "com.example.safeapk", sha256: "a".repeat(64), reviewStatus: "pending", scanStatus: "suspicious", approvalStatus: "pending", createdAt: "2026-12-10T08:00:00.000Z" }] });
      return;
    }
    if (path === "/api/v1/staff/play/artifacts/release-approvals" && method === "GET") {
      await json(route, { data: [{ id: artifactId, artifactId, appSlug: "safe-apk-app", versionName: "1.0.0", versionCode: "1", packageIdentifier: "com.example.safeapk", sha256: "a".repeat(64), securityReviewerStaffPrincipalId: "staff-security-reviewer", reviewStatus: "security_cleared", approvalStatus: "pending" }] });
      return;
    }
    if ((path === "/api/v1/staff/play/artifacts/" + artifactId + "/security-review" || path === "/api/v1/staff/play/artifacts/" + artifactId + "/release-review") && method === "GET") {
      await json(route, { data: {
        id: artifactId, reviewId: "0194a1a0-7b00-7000-8000-000000000008", reviewStatus: activeReportQueue === "release-approvals" ? "security_cleared" : "pending",
        reviewerStaffPrincipalId: "staff-security-reviewer", appSlug: "safe-apk-app", appName: "Safe APK App",
        versionName: "1.0.0", versionCode: "1", packageIdentifier: "com.example.safeapk",
        sha256: "a".repeat(64), sizeBytes: 4096, scanStatus: "suspicious", approvalStatus: "pending",
        signerFingerprint: "b".repeat(64), provenance: { provider: "opswat-metadefender" }, events: []
      } });
      return;
    }
    if (path === "/api/v1/staff/play/releases" && method === "GET") {
      await json(route, { data: [{ id: releaseId, appSlug: "safe-apk-app", versionName: "1.0.0", trackType: "beta", status: "active", rolloutPercent: 10, publicAccess: true }] });
      return;
    }
    if (path === "/api/v1/staff/play/releases/" + releaseId && method === "GET") {
      await json(route, { data: {
        id: releaseId, appSlug: "safe-apk-app", versionName: "1.0.0", versionCode: "1",
        trackType: "beta", status: "active", rolloutPercent: 10, publicAccess: true,
        signerFingerprint: "b".repeat(64), sha256: "a".repeat(64),
        rollbackTargetReleaseId: "0194a1a0-7b00-7000-8000-000000000009", events: []
      } });
      return;
    }
    if ((path === "/api/v1/staff/step-up/" || path === "/api/v1/staff/step-up") && method === "POST") {
      const body = request.postDataJSON() as { operation?: string; code?: string };
      expect(["globe.play.listing.approve", "globe.play.listing.takedown"]).toContain(body.operation);
      expect(body.code).toBe("123456");
      await json(route, { operation: body.operation, token: "mock-single-use-step-up", expiresAt: "2027-01-03T12:05:00.000Z", singleUse: true }, 201);
      return;
    }

    await json(route, { error: { code: "NOT_FOUND", message: "Unexpected Staff Review API request: " + method + " " + path } }, 404);
  });
}

test.beforeEach(async ({ page }) => {
  publisherResponseDecision = null;
  await installSession(page);
  await installStaffApi(page);
});

test("listing queue supports detail, findings and action-bound TOTP approval", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Listing review" })).toBeVisible();
  await page.getByLabel("Filter by assignment").selectOption("mine");
  await page.getByLabel("Filter by assignment").selectOption("all");
  await page.getByLabel("Search loaded cases").fill("no-matching-app");
  await expect(page.getByText("No loaded cases match these filters.")).toBeVisible();
  await page.getByLabel("Search loaded cases").fill("example-app");
  await page.getByLabel("Filter by status").selectOption("submitted");
  await page.getByRole("button", { name: /example-app/ }).click();
  await expect(page.getByText("Immutable submitted snapshot")).toBeVisible();
  await expect(page.locator("pre.json")).toContainText("Example App");
  await expect(page.getByRole("heading", { name: "Assignment history" })).toBeVisible();
  await expect(page.getByText("Claimed for independent review.")).toBeVisible();
  await expect(page.getByText("reviewer_claimed")).toBeVisible();
  await expect(page.getByText("staffPrincipalId")).toHaveCount(0);

  await page.getByLabel("Finding / decision note").fill("The privacy declaration requires clarification.");
  await page.getByRole("button", { name: "Record finding" }).click();
  await expect(page.getByRole("status")).toContainText("Action recorded successfully");

  await page.getByLabel("Finding / decision note").fill("The submission meets the V1 listing policy.");
  await page.getByLabel("Authenticator code (required for final decision)").fill("123456");
  await page.getByRole("button", { name: "Approve listing" }).click();
  await expect(page.getByRole("status")).toContainText("Action recorded successfully");
});

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 }
]) {
test("publisher response queue exposes the pending revision and records an approval decision at " + viewport.name, async ({ page }) => {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto("/");
  await page.getByRole("button", { name: "Publisher responses" }).click();
  await expect(page.getByRole("heading", { name: "Publisher responses" })).toBeVisible();
  await page.getByRole("button", { name: /Publisher response ·/ }).click();
  await expect(page.getByText("Submitted response text")).toBeVisible();
  await expect(page.getByText("Thank you for reporting this issue. Our team has shipped a fix.")).toBeVisible();
  await page.getByLabel("Policy reason code").fill("other_policy_violation");
  await page.getByLabel("Internal moderation note").fill("The publisher response is accurate and policy compliant.");
  await page.getByRole("button", { name: "Approve response" }).click();
  await expect(page.getByRole("status")).toContainText("Action recorded successfully");
  expect(publisherResponseDecision?.body).toEqual({
    decision: "approved",
    reasonCode: "other_policy_violation",
    note: "The publisher response is accurate and policy compliant."
  });
  expect(publisherResponseDecision?.idempotencyKey).toMatch(/^[A-Za-z0-9._:-]{16,128}$/);
  const noHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  expect(noHorizontalOverflow, viewport.name + " staff response queue must not overflow horizontally").toBe(true);
});
}

test("appeal and report queues are separate staff work surfaces", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Appeals" }).click();
  await expect(page.getByRole("heading", { name: "Appeals" })).toBeVisible();
  await page.getByRole("button", { name: /Appeal ·/ }).click();
  await expect(page.getByText("Appeal statement")).toBeVisible();
  await page.getByRole("button", { name: "Claim appeal" }).click();
  await expect(page.getByRole("status")).toContainText("Action recorded successfully");
  await page.getByLabel("Finding / decision note").fill("The appeal evidence addresses the original decision.");
  await page.getByRole("button", { name: "Record appeal finding" }).click();
  await expect(page.getByRole("status")).toContainText("Action recorded successfully");
  await page.getByLabel("Finding / decision note").fill("A separate staff approver must decide this appeal.");
  await expect(page.getByRole("button", { name: "Uphold rejection" })).toBeDisabled();

  await page.getByRole("button", { name: "Copyright / IP" }).click();
  await expect(page.getByRole("heading", { name: "Copyright / IP" })).toBeVisible();
  await page.getByRole("button", { name: "copyright · copyright.infringement" }).click();
  await expect(page.getByText("Copyright notice")).toBeVisible();
  await expect(page.getByText("Claimant contact fields and copyright declarations are restricted.")).toBeVisible();
  await expect(page.getByText("Evidence metadata is restricted.")).toBeVisible();
  await page.getByRole("button", { name: "Claim report" }).click();
  await expect(page.getByRole("status")).toContainText("Action recorded successfully");
  await expect(page.getByText(/rights@example\.invalid/)).toBeVisible();
  await expect(page.getByText(/private-object-version/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Execute listing takedown" })).toBeDisabled();
  await expect(page.getByText(/independent staff approver must handle takedown/)).toBeVisible();

  await page.getByRole("button", { name: "User reports" }).click();
  await expect(page.getByRole("heading", { name: "User reports" })).toBeVisible();
  await page.getByLabel("Filter by assignment").selectOption("mine");
  await expect(page.getByRole("button", { name: "privacy · privacy.concern" })).toBeVisible();
  await expect(page.getByRole("button", { name: "privacy · privacy.concern" })).toBeVisible();

  await page.getByRole("button", { name: "Takedown history" }).click();
  await expect(page.getByRole("heading", { name: "Takedown history" })).toBeVisible();
  await page.getByRole("button", { name: /Takedown ·/ }).click();
  await expect(page.getByText("Enforcement record · Read only")).toBeVisible();
  await expect(page.getByText("Not restored")).toBeVisible();
  await expect(page.getByRole("button", { name: /restore/i })).toHaveCount(0);
});

test("APK security, release approval and release operations are separate staff queues", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "APK security" }).click();
  await page.getByRole("button", { name: /safe-apk-app/ }).click();
  await expect(page.getByRole("heading", { name: "Quarantined APK evidence" })).toBeVisible();
  await expect(page.getByText("com.example.safeapk")).toBeVisible();

  await page.getByRole("button", { name: "Release approvals" }).click();
  await page.getByRole("button", { name: /safe-apk-app/ }).click();
  await expect(page.getByRole("heading", { name: "Independent security clearance" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Release approval · separate staff principal + TOTP" })).toBeVisible();

  await page.getByRole("button", { name: "Release operations" }).click();
  await page.getByRole("button", { name: /safe-apk-app/ }).click();
  await expect(page.getByRole("heading", { name: "Release status" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Release operations · TOTP required" })).toBeVisible();
});
