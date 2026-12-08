import type { Page, Route } from "@playwright/test";

export const developerId = "11111111-1111-4111-8111-111111111111";
export const appId = "22222222-2222-4222-8222-222222222222";
export const revisionId = "33333333-3333-4333-8333-333333333333";
export const uploadId = "66666666-6666-4666-8666-666666666666";
export const objectVersionId = "77777777-7777-4777-8777-777777777777";
const apiOrigin = "https://api.globeapps.com/staging/play-private/api/v1/play";
const corsHeaders = {
  "Access-Control-Allow-Origin": "http://127.0.0.1:3000",
  "Access-Control-Allow-Credentials": "true",
  Vary: "Origin"
};

export const privacyDisclosure = {
  schemaVersion: 1,
  dataCollected: [],
  dataNotCollectedDeclaration: true,
  securityPractices: {
    encryptedInTransit: true,
    deletionRequestAvailable: true
  }
};

export type PortalMockState = {
  submitted: boolean;
  mediaUploaded: boolean;
  mediaComplete: boolean;
  patchPayload?: Record<string, unknown>;
  submissionRequest?: { body: unknown; idempotencyKey: string | null };
  mediaCreatePayload?: Record<string, unknown>;
  mediaPartBytes?: number;
};

export function createPortalMockState(): PortalMockState {
  return { submitted: false, mediaUploaded: false, mediaComplete: false };
}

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

function listingMediaSession(uploaded: boolean) {
  return {
    id: uploadId,
    objectVersionId,
    status: uploaded ? "uploaded_quarantined" : "uploading",
    expectedSizeBytes: 4,
    expectedPartCount: 1,
    partSizeBytes: 8 * 1024 * 1024,
    expiresAt: "2027-01-01T00:00:00.000Z",
    createdAt: "2026-12-08T00:00:00.000Z",
    declaredMime: "image/png",
    uploadedParts: uploaded ? [{ partNumber: 1, etag: "listing-media-part-etag", sizeBytes: 4 }] : [],
    scanStatus: uploaded ? "pending" : "not started",
    attachable: false
  };
}

async function fulfillJson(route: Route, data: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: "application/json",
    headers: corsHeaders,
    body: JSON.stringify(data)
  });
}

export async function installPortalMocks(page: Page, state: PortalMockState) {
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
      await fulfillJson(route, { data: appDetail(state.submitted) });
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
      await fulfillJson(route, { data: state.mediaUploaded ? [listingMediaSession(true)] : [] });
      return;
    }
    if (path === "/developers/" + developerId + "/apps/" + appId + "/listing-media-uploads" && method === "POST") {
      state.mediaCreatePayload = request.postDataJSON() as Record<string, unknown>;
      await fulfillJson(route, { data: listingMediaSession(false) });
      return;
    }
    if (path === "/developers/" + developerId + "/apps/" + appId + "/listing-media-uploads/" + uploadId + "/parts/1" && method === "PUT") {
      state.mediaPartBytes = request.postDataBuffer()?.byteLength ?? 0;
      await fulfillJson(route, { data: { partNumber: 1, etag: "listing-media-part-etag", sizeBytes: state.mediaPartBytes } });
      return;
    }
    if (path === "/developers/" + developerId + "/apps/" + appId + "/listing-media-uploads/" + uploadId + "/complete" && method === "POST") {
      state.mediaComplete = true;
      state.mediaUploaded = true;
      await fulfillJson(route, { data: { status: "uploaded_quarantined" } });
      return;
    }
    if (path === "/developers/" + developerId + "/apps/" + appId + "/revisions/" + revisionId + "/media" && method === "GET") {
      await fulfillJson(route, { data: [] });
      return;
    }
    if (path === "/developers/" + developerId + "/apps/" + appId + "/localizations/en" && method === "PATCH") {
      state.patchPayload = request.postDataJSON() as Record<string, unknown>;
      await fulfillJson(route, { data: { id: revisionId } });
      return;
    }
    if (path === "/developers/" + developerId + "/apps/" + appId + "/submissions" && method === "POST") {
      state.submissionRequest = {
        body: request.postDataJSON(),
        idempotencyKey: request.headers()["idempotency-key"] ?? null
      };
      state.submitted = true;
      await fulfillJson(route, { data: { submissionNumber: 1, revisionCount: 1, status: "submitted" } });
      return;
    }
    await fulfillJson(route, { error: { code: "NOT_FOUND", message: "Unexpected mocked API request: " + method + " " + path } }, 404);
  });
}
