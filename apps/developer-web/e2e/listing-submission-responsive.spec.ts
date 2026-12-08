import { expect, test, type Page } from "@playwright/test";

const developerId = "11111111-1111-4111-8111-111111111111";
const appId = "22222222-2222-4222-8222-222222222222";
const revisionId = "33333333-3333-4333-8333-333333333333";
const apiOrigin = "https://api.globeapps.com/staging/play-private/api/v1/play";
const corsHeaders = {
  "Access-Control-Allow-Origin": "http://127.0.0.1:3000",
  "Access-Control-Allow-Credentials": "true",
  Vary: "Origin"
};

async function fulfillJson(route: import("@playwright/test").Route, data: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: corsHeaders,
    body: JSON.stringify(data)
  });
}

const privacyDisclosure = {
  schemaVersion: 1,
  dataCollected: [],
  dataNotCollectedDeclaration: true,
  securityPractices: {
    encryptedInTransit: true,
    deletionRequestAvailable: true
  }
};

function appDetail(submitted: boolean) {
  return {
    id: appId,
    developerId,
    slug: "example-app",
    appType: "app",
    status: "draft",
    slugLockedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    localizations: [{
      id: revisionId,
      revisionNumber: 1,
      locale: "en",
      name: "Example App",
      tagline: null,
      description: "A responsive developer submission fixture.",
      websiteUrl: null,
      privacyPolicyUrl: null,
      supportUrl: null,
      status: submitted ? "submitted" : "draft",
      categories: [],
      platforms: ["android"],
      contentRating: "everyone",
      privacyDisclosure,
      rightsConfirmed: true,
      platformTargets: [{
        platform: "android",
        architecture: "universal",
        minimumOsVersion: null,
        maximumOsVersion: null,
        deviceFamilies: ["phone", "tablet"],
        availabilityStatus: "available",
        regionAllowlist: []
      }]
    }]
  };
}

async function mockSession(page: Page) {
  await page.route("**/staging/api/auth/get-session**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: corsHeaders,
      body: JSON.stringify({
        session: {
          id: "44444444-4444-4444-8444-444444444444",
          userId: "55555555-5555-4555-8555-555555555555",
          token: "test-session-token",
          expiresAt: "2027-01-01T00:00:00.000Z"
        },
        user: {
          id: "55555555-5555-4555-8555-555555555555",
          name: "Publisher Owner",
          email: "owner@example.com",
          emailVerified: true,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z"
        }
      })
    });
  });
}

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 }
]) {
  test("developer listing submission has the same contract at " + viewport.name + " viewport", async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await mockSession(page);

    let submitted = false;
    const captured: {
      patchPayload?: Record<string, unknown>;
      submissionRequest?: { body: unknown; idempotencyKey: string | null };
    } = {};

    await page.route(apiOrigin + "/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.slice(new URL(apiOrigin).pathname.length);
      const method = request.method();

      if (method === "OPTIONS") {
        await route.fulfill({
          status: 204,
          headers: {
            ...corsHeaders,
            "Access-Control-Allow-Methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
            "Access-Control-Allow-Headers": "Accept,Content-Type,Idempotency-Key"
          }
        });
        return;
      }
      if (path === "/developers/" + developerId + "/apps/" + appId && method === "GET") {
        await fulfillJson(route, { data: appDetail(submitted) });
        return;
      }
      if (path === "/developers/" + developerId + "/apps/" + appId + "/versions" && method === "GET") {
        await fulfillJson(route, { data: [] });
        return;
      }
      if (path === "/developers/" + developerId + "/categories" && method === "GET") {
        await fulfillJson(route, { data: [] });
        return;
      }
      if (path === "/developers/" + developerId + "/apps/" + appId + "/listing-media-uploads" && method === "GET") {
        await fulfillJson(route, { data: [] });
        return;
      }
      if (path === "/developers/" + developerId + "/apps/" + appId + "/revisions/" + revisionId + "/media" && method === "GET") {
        await fulfillJson(route, { data: [] });
        return;
      }
      if (path === "/developers/" + developerId + "/apps/" + appId + "/localizations/en" && method === "PATCH") {
        captured.patchPayload = request.postDataJSON() as Record<string, unknown>;
        await fulfillJson(route, { data: { id: revisionId } });
        return;
      }
      if (path === "/developers/" + developerId + "/apps/" + appId + "/submissions" && method === "POST") {
        captured.submissionRequest = {
          body: request.postDataJSON(),
          idempotencyKey: request.headers()["idempotency-key"] ?? null
        };
        submitted = true;
        await fulfillJson(route, { data: { submissionNumber: 1, revisionCount: 1, status: "submitted" } });
        return;
      }
      await fulfillJson(route, { error: { code: "NOT_FOUND", message: "Unexpected mocked API request: " + method + " " + path } }, 404);
    });

    await page.goto("/organizations/" + developerId + "/apps/" + appId);
    await expect(page.getByRole("heading", { name: "Example App" })).toBeVisible();
    const submit = page.getByRole("button", { name: "Submit all draft locales for review" });
    await expect(submit).toBeVisible();

    const noHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noHorizontalOverflow, viewport.name + " layout must not overflow horizontally").toBe(true);

    await submit.scrollIntoViewIfNeeded();
    await submit.click();

    await expect(page.getByRole("status").filter({ hasText: "Listing submission #1" })).toBeVisible();
    expect(captured.patchPayload).toBeDefined();
    expect(captured.patchPayload?.rightsConfirmed).toBe(true);
    expect(captured.patchPayload?.privacyDisclosure).toEqual(privacyDisclosure);
    expect(Array.isArray(captured.patchPayload?.platformTargets)).toBe(true);
    expect(captured.submissionRequest).toBeDefined();
    expect(captured.submissionRequest?.body).toEqual({});
    expect(captured.submissionRequest?.idempotencyKey).toMatch(/^[A-Za-z0-9._:-]{16,128}$/);
  });
}
