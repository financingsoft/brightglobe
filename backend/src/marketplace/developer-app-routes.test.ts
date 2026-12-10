import assert from "node:assert/strict";
import test from "node:test";
import { createDeveloperAppRoutes, type DeveloperAppRouteDependencies } from "./developer-app-routes.js";

const user = { canonicalUserId: "018f47b2-5c20-7a00-8000-000000000001" };
const developerId = "018f47b2-5c20-7a00-8000-000000000002";
const appId = "018f47b2-5c20-7a00-8000-000000000003";

function setup(overrides: Partial<DeveloperAppRouteDependencies> = {}) {
  const calls: string[] = [];
  const base: DeveloperAppRouteDependencies = {
    resolveIdentity: async () => user,
    apps: {
      listCategories: async (input) => { calls.push("categories:" + input.locale); return []; },
      listApps: async (input) => { calls.push("list:" + input.developerId); return []; },
      getApp: async (input) => { calls.push("get:" + input.appId); return { id: appId, status: "draft" }; },
      createApp: async (input) => { calls.push("create:" + input.actorCanonicalUserId); return { id: appId, status: "draft" }; },
      updateAppDraft: async (input) => { calls.push("update:" + input.locale); return { appId, locale: input.locale, platformTargetCount: input.platformTargets?.length ?? 0, rightsConfirmed: input.listing.rightsConfirmed ?? false }; },
      submitApp: async (input) => { calls.push("submit:" + input.idempotencyKey); return { id: appId, status: "submitted" }; },
      submitAppeal: async (input) => { calls.push("appeal:" + input.appellantCanonicalUserId + ":" + input.idempotencyKey); return { appealId: appId, status: "open", replayed: false }; },
      getAppeal: async (input) => { calls.push("appeal-read:" + input.actorCanonicalUserId); return { id: appId, status: "open" }; }
    }
  };
  return { app: createDeveloperAppRoutes({ ...base, ...overrides }), calls };
}

test("category catalogue is authenticated, localized and private no-store", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/categories?locale=zh-CN");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.deepEqual(calls, ["categories:zh-CN"]);
});

test("category catalogue rejects malformed locale", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/categories?locale=../../private");
  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});

test("app list is authenticated, tenant-scoped and private no-store", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/apps");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.deepEqual(calls, ["list:" + developerId]);
});

test("anonymous app creation is rejected before the transaction service", async () => {
  const { app, calls } = setup({ resolveIdentity: async () => null });
  const response = await app.request("/developers/" + developerId + "/apps", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug: "sample-game", appType: "game", platforms: ["android"], localizations: [{ locale: "en", name: "Sample", description: "A sample game." }] })
  });
  assert.equal(response.status, 401);
  assert.deepEqual(calls, []);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
});

test("app draft creation validates localized payload and never accepts more than three categories", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/apps", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      slug: "sample-game", appType: "game", platforms: ["android", "ios"],
      categoryIds: [appId, developerId, user.canonicalUserId, "018f47b2-5c20-7a00-8000-000000000004"],
      localizations: [{ locale: "en", name: "Sample", description: "A sample game." }]
    })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});

test("valid app draft creation passes the server-resolved canonical identity", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/apps", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      slug: "sample-game", appType: "game", platforms: ["android", "ios"], platformTargets: [{ platform: "android", architecture: "arm64", minimumOsVersion: "10", maximumOsVersion: null, deviceFamilies: ["phone"], availabilityStatus: "available", regionAllowlist: [] }, { platform: "ios", architecture: "arm64", minimumOsVersion: "15", maximumOsVersion: null, deviceFamilies: ["phone"], availabilityStatus: "available", regionAllowlist: [] }],
      localizations: [
        { locale: "en", name: "Sample Game", description: "English description." },
        { locale: "zh-CN", name: "示例游戏", description: "简体中文介绍。" }
      ]
    })
  });
  assert.equal(response.status, 201);
  assert.deepEqual(calls, ["create:" + user.canonicalUserId]);
});

test("draft localization updates are scoped to the requested locale", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/apps/" + appId + "/localizations/zh-CN", {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "示例应用", description: "更新后的中文介绍。" })
  });
  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["update:zh-CN"]);
});

test("draft localization updates accept and forward privacy, rights and platform compatibility fields", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/apps/" + appId + "/localizations/en-US", {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Example", description: "Example description.", contentRating: "teen", rightsConfirmed: true,
      privacyDisclosure: { schemaVersion: 1, dataCollected: [], dataNotCollectedDeclaration: true,
        securityPractices: { encryptedInTransit: true, deletionRequestAvailable: true } },
      platformTargets: [{ platform: "android", architecture: "arm64", minimumOsVersion: "10", maximumOsVersion: null,
        deviceFamilies: ["phone"], availabilityStatus: "available", regionAllowlist: [] }]
    })
  });
  assert.equal(response.status, 200);
  const payload = await response.json() as { data: { platformTargetCount: number; rightsConfirmed: boolean } };
  assert.equal(payload.data.platformTargetCount, 1);
  assert.equal(payload.data.rightsConfirmed, true);
  assert.deepEqual(calls, ["update:en-US"]);
});

test("listing appeal requires authenticated developer identity and idempotency", async () => {
  const { app, calls } = setup({ resolveIdentity: async () => null });
  const anonymous = await app.request("/developers/" + developerId + "/apps/" + appId + "/submissions/" + appId + "/appeal", {
    method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "appeal-request-0001" },
    body: JSON.stringify({ reason: "The rejection should be reviewed again." })
  });
  assert.equal(anonymous.status, 401);
  assert.deepEqual(calls, []);

  const authenticated = setup();
  const missingKey = await authenticated.app.request("/developers/" + developerId + "/apps/" + appId + "/submissions/" + appId + "/appeal", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "The rejection should be reviewed again." })
  });
  assert.equal(missingKey.status, 400);
  assert.deepEqual(authenticated.calls, []);
});

test("listing appeal forwards only server-resolved identity and private evidence", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/apps/" + appId + "/submissions/" + appId + "/appeal", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "appeal-request-0001" },
    body: JSON.stringify({ reason: "The rejection should be reviewed again.", evidence: { evidenceRef: "private://evidence/1" } })
  });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.deepEqual(calls, ["appeal:" + user.canonicalUserId + ":appeal-request-0001"]);
});

test("listing appeal status is tenant-scoped and private no-store", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/" + developerId + "/apps/" + appId + "/submissions/" + appId + "/appeal");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
  assert.deepEqual(calls, ["appeal-read:" + user.canonicalUserId]);
});

test("publisher response authoring is authenticated, validated and private no-store", async () => {
  const calls: string[] = [];
  const { app } = setup({
    publisherResponses: {
      get: async (input) => { calls.push("get:" + input.canonicalUserId); return { status: "published" }; },
      create: async (input) => { calls.push("create:" + input.canonicalUserId + ":" + input.body); return { status: "pending" }; },
      edit: async (input) => { calls.push("edit:" + input.canonicalUserId + ":" + input.body); return { status: "pending" }; }
    }
  });
  const path = "/developers/" + developerId + "/apps/" + appId + "/reviews/" + user.canonicalUserId + "/response";
  const read = await app.request(path);
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("Cache-Control"), "private, no-store, max-age=0");
  const create = await app.request(path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body: "A helpful response from the app publisher." })
  });
  assert.equal(create.status, 201);
  const edit = await app.request(path, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body: "An updated response from the publisher." })
  });
  assert.equal(edit.status, 202);
  assert.deepEqual(calls, [
    "get:" + user.canonicalUserId,
    "create:" + user.canonicalUserId + ":A helpful response from the app publisher.",
    "edit:" + user.canonicalUserId + ":An updated response from the publisher."
  ]);
});

test("publisher response authoring rejects anonymous and invalid payloads", async () => {
  const anonymous = setup({ resolveIdentity: async () => null, publisherResponses: {
    get: async () => null, create: async () => null, edit: async () => null
  } });
  const path = "/developers/" + developerId + "/apps/" + appId + "/reviews/" + user.canonicalUserId + "/response";
  const denied = await anonymous.app.request(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: "A response." })
  });
  assert.equal(denied.status, 401);
  const authenticated = setup({ publisherResponses: {
    get: async () => null, create: async () => null, edit: async () => null
  } });
  const invalid = await authenticated.app.request(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: "   " })
  });
  assert.equal(invalid.status, 400);
  const malformed = await authenticated.app.request("/developers/not-a-uuid/apps/" + appId + "/reviews/" + user.canonicalUserId + "/response", {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: "A response." })
  });
  assert.equal(malformed.status, 404);
});

test("invalid app identifiers are non-enumerating 404s", async () => {
  const { app, calls } = setup();
  const response = await app.request("/developers/not-a-uuid/apps");
  assert.equal(response.status, 404);
  assert.deepEqual(calls, []);
});

test("listing submission requires a stable idempotency key and rejects client-authored snapshot fields", async () => {
  const { app, calls } = setup();
  const missingKey = await app.request("/developers/" + developerId + "/apps/" + appId + "/submissions", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
  });
  assert.equal(missingKey.status, 400);
  assert.deepEqual(calls, []);

  const forged = await app.request("/developers/" + developerId + "/apps/" + appId + "/submissions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "submission-key-0001" },
    body: JSON.stringify({ reviewerId: user.canonicalUserId, snapshot: { approved: true } })
  });
  assert.equal(forged.status, 400);
  assert.deepEqual(calls, []);

  const accepted = await app.request("/developers/" + developerId + "/apps/" + appId + "/submissions", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": "submission-key-0001" },
    body: "{}"
  });
  assert.equal(accepted.status, 202);
  assert.deepEqual(calls, ["submit:submission-key-0001"]);
});
