import assert from "node:assert/strict";
import test from "node:test";
import {
  GooglePlayApiError,
  GooglePlayPublisherClient
} from "./google-play-publisher-client.js";

const token = "test-access-token";
const packageName = "com.example.game";

test("lists Google Play track releases with validated metadata", async () => {
  let requestedUrl = "";
  const client = new GooglePlayPublisherClient(async (input, init) => {
    requestedUrl = String(input);
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${token}`);
    return Response.json({ releases: [{ name: "Production", versionCodes: ["42"], status: "completed" }] });
  });
  const result = await client.listTrackReleases({ accessToken: token, packageName, track: "production" });
  assert.equal(result.releases[0]?.versionCodes[0], "42");
  assert.match(requestedUrl, /applications\/com.example.game\/tracks\/production\/releases$/);
});

test("lists generated split, standalone and asset-pack APK metadata by signing group", async () => {
  const client = new GooglePlayPublisherClient(async () => Response.json({
    generatedApks: [{
      certificateSha256Hash: "base64-certificate-fingerprint",
      targetingInfo: { sdkVersionTargeting: {} },
      generatedSplitApks: [{ downloadId: "base.apk" }, { downloadId: "config.arm64.apk" }],
      generatedStandaloneApks: [{ downloadId: "standalone.apk" }],
      generatedAssetPackSlices: [{ downloadId: "asset-pack.apk" }],
      generatedUniversalApk: { downloadId: "universal.apk" }
    }]
  }));
  const result = await client.listGeneratedApks({ accessToken: token, packageName, versionCode: 42 });
  assert.equal(result.signingGroups.length, 1);
  assert.equal(result.signingGroups[0]?.certificateSha256Hash, "base64-certificate-fingerprint");
  assert.deepEqual(result.signingGroups[0]?.apks.map((apk) => apk.kind), [
    "split", "split", "standalone", "asset_pack_slice", "universal"
  ]);
});

test("streams generated APK response without buffering it in Worker memory", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const client = new GooglePlayPublisherClient(async () => new Response(bytes, {
    headers: { "content-length": "3", "content-type": "application/vnd.android.package-archive" }
  }));
  const result = await client.downloadGeneratedApk({
    accessToken: token, packageName, versionCode: "42", downloadId: "base.apk"
  });
  assert.equal(result.contentLength, 3);
  assert.equal(result.contentType, "application/vnd.android.package-archive");
  assert.deepEqual([...new Uint8Array(await new Response(result.body).arrayBuffer())], [1, 2, 3]);
});

test("rejects invalid package names, versions, tracks and download IDs before network access", async () => {
  let calls = 0;
  const client = new GooglePlayPublisherClient(async () => {
    calls += 1;
    return Response.json({});
  });
  await assert.rejects(
    client.listGeneratedApks({ accessToken: token, packageName: "bad", versionCode: 1 }),
    (error: unknown) => error instanceof GooglePlayApiError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    client.listGeneratedApks({ accessToken: token, packageName, versionCode: 0 }),
    (error: unknown) => error instanceof GooglePlayApiError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    client.listTrackReleases({ accessToken: token, packageName, track: "../production" }),
    (error: unknown) => error instanceof GooglePlayApiError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    client.downloadGeneratedApk({ accessToken: token, packageName, versionCode: 42, downloadId: "\n" }),
    (error: unknown) => error instanceof GooglePlayApiError && error.code === "INVALID_INPUT"
  );
  assert.equal(calls, 0);
});

test("maps Google Play authorization and quota errors without leaking upstream response bodies", async () => {
  const unauthorized = new GooglePlayPublisherClient(async () => new Response("private upstream detail", { status: 401 }));
  await assert.rejects(
    unauthorized.listGeneratedApks({ accessToken: token, packageName, versionCode: 42 }),
    (error: unknown) => error instanceof GooglePlayApiError && error.code === "UNAUTHORIZED" &&
      !error.message.includes("private upstream detail")
  );
  const limited = new GooglePlayPublisherClient(async () => new Response(null, { status: 429 }));
  await assert.rejects(
    limited.listGeneratedApks({ accessToken: token, packageName, versionCode: 42 }),
    (error: unknown) => error instanceof GooglePlayApiError && error.code === "RATE_LIMITED"
  );
});

test("rejects malformed signing groups and unknown release states", async () => {
  const malformed = new GooglePlayPublisherClient(async () => Response.json({
    generatedApks: [{ certificateSha256Hash: "", targetingInfo: {}, generatedSplitApks: [{ downloadId: "x" }] }]
  }));
  await assert.rejects(
    malformed.listGeneratedApks({ accessToken: token, packageName, versionCode: 42 }),
    (error: unknown) => error instanceof GooglePlayApiError && error.code === "INVALID_RESPONSE"
  );
  const unknownStatus = new GooglePlayPublisherClient(async () => Response.json({
    releases: [{ versionCodes: ["42"], status: "mystery" }]
  }));
  await assert.rejects(
    unknownStatus.listTrackReleases({ accessToken: token, packageName, track: "production" }),
    (error: unknown) => error instanceof GooglePlayApiError && error.code === "INVALID_RESPONSE"
  );
});
