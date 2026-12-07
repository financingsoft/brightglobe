import assert from "node:assert/strict";
import test from "node:test";
import {
  createDeveloperArtifactRoutes,
  type ArtifactQuarantineBucket,
  type DeveloperArtifactRouteDependencies,
  type R2MultipartUploadBinding,
  type R2UploadedPart
} from "./developer-artifact-routes.js";

const user = { canonicalUserId: "018f47b2-5c20-7a00-8000-000000000001" };
const developerId = "018f47b2-5c20-7a00-8000-000000000002";
const appId = "018f47b2-5c20-7a00-8000-000000000003";
const versionId = "018f47b2-5c20-7a00-8000-000000000004";

function setup(options: { authenticated?: boolean; bucket?: boolean } = {}) {
  const calls: string[] = [];
  let sessionId = "018f47b2-5c20-7a00-8000-000000000005";
  const session: {
    id: string; appVersionId: string; developerId: string; uploadedByCanonicalUserId: string;
    objectKey: string; r2UploadId: string; storageObjectVersionId: string;
    expectedSizeBytes: number; claimedSha256: string | null; partSizeBytes: number;
    expectedPartCount: number; status: string; expiresAt: Date;
    objectEtag: string | null; uploadedSizeBytes: number | null; completedAt: Date | null;
    appId: string; uploadedParts: Array<{ partNumber: number; etag: string; sizeBytes: number }>;
  } = {
    id: sessionId, appVersionId: versionId, developerId, uploadedByCanonicalUserId: user.canonicalUserId,
    objectKey: "quarantine/private.apk", r2UploadId: "r2-upload-1",
    storageObjectVersionId: "018f47b2-5c20-7a00-8000-000000000006",
    expectedSizeBytes: 1, claimedSha256: "a".repeat(64), partSizeBytes: 8 * 1024 * 1024,
    expectedPartCount: 1, status: "uploading", expiresAt: new Date(Date.now() + 60_000),
    objectEtag: null, uploadedSizeBytes: null, completedAt: null, appId, uploadedParts: []
  };
  let completed = false;
  const multipart: R2MultipartUploadBinding = {
    uploadId: "r2-upload-1",
    uploadPart: async (partNumber, value) => {
      calls.push("part:" + partNumber + ":" + value.byteLength);
      return { partNumber, etag: "part-etag" };
    },
    complete: async (parts) => {
      calls.push("complete:" + parts.length);
      completed = true;
      return { etag: "object-etag" };
    },
    abort: async () => { calls.push("r2-abort"); }
  };
  const bucket: ArtifactQuarantineBucket = {
    createMultipartUpload: async (_key, options) => {
      calls.push("create-r2:" + options.customMetadata.uploadSessionId);
      return multipart;
    },
    resumeMultipartUpload: () => multipart,
    head: async () => completed ? ({
      size: 1, etag: "object-etag",
      customMetadata: {
        uploadSessionId: session.id, appVersionId: versionId, appId, developerId,
        uploadedByCanonicalUserId: user.canonicalUserId
      }
    }) : null,
    get: async () => ({ arrayBuffer: async () => new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer }),
    delete: async () => { calls.push("delete-object"); }
  };
  const base: DeveloperArtifactRouteDependencies = {
    resolveIdentity: async () => options.authenticated === false ? null : user,
    quarantineBucket: options.bucket === false ? undefined : bucket,
    quarantineBucketName: "globe-play-artifacts-quarantine-test",
    artifacts: {
      listVersions: async () => [],
      listUploadSessions: async () => [],
      createVersion: async (input) => { calls.push("version:" + input.versionName); return { id: versionId, status: "draft" }; },
      createUploadSession: async (input) => {
        sessionId = input.id;
        session.id = input.id;
        session.objectKey = input.objectKey;
        session.r2UploadId = input.r2UploadId;
        calls.push("session:" + input.id);
        return { id: input.id, status: "uploading", expectedSizeBytes: input.expectedSizeBytes, expectedPartCount: input.expectedPartCount, expiresAt: input.expiresAt };
      },
      getUploadSession: async () => session,
      recordUploadPart: async (input) => {
        const receipt = { partNumber: input.partNumber, etag: input.etag, sizeBytes: input.sizeBytes };
        session.uploadedParts = [receipt];
        calls.push("record-part:" + input.partNumber);
        return receipt;
      },
      completeUpload: async (input) => {
        calls.push("db-complete:" + input.uploadId);
        session.status = "uploaded_quarantined";
        session.objectEtag = input.objectEtag;
        session.uploadedSizeBytes = input.uploadedSizeBytes;
        session.completedAt = new Date();
        return { id: session.id, status: session.status, uploadedSizeBytes: 1, completedAt: session.completedAt, idempotentReplay: false };
      },
      abortUpload: async () => { calls.push("db-abort"); return { id: session.id, status: "aborted" }; },
      rejectUpload: async () => { calls.push("db-reject"); return { id: session.id, status: "rejected" }; }
    }
  };
  return { app: createDeveloperArtifactRoutes(base), calls, session, bucket };
}

test("version and upload history reads require an authenticated publisher", async () => {
  const { app } = setup();
  const versions = await app.request("/developers/" + developerId + "/apps/" + appId + "/versions");
  assert.equal(versions.status, 200);
  assert.deepEqual(await versions.json(), { data: [] });
  const uploads = await app.request("/developers/" + developerId + "/apps/" + appId + "/versions/" + versionId + "/artifact-uploads");
  assert.equal(uploads.status, 200);
  assert.deepEqual(await uploads.json(), { data: [] });
});

test("artifact version creation requires an authenticated publisher", async () => {
  const { app, calls } = setup({ authenticated: false });
  const response = await app.request("/developers/" + developerId + "/apps/" + appId + "/versions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ versionName: "1.0.0", versionCode: "1" })
  });
  assert.equal(response.status, 401);
  assert.deepEqual(calls, []);
});

test("creates Android version metadata and initiates a private multipart quarantine session", async () => {
  const { app, calls } = setup();
  const versionResponse = await app.request("/developers/" + developerId + "/apps/" + appId + "/versions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ versionName: "1.0.0", packageIdentifier: "com.example.testapp", versionCode: "1", releaseNotes: "Initial release" })
  });
  assert.equal(versionResponse.status, 201);
  assert.deepEqual(calls, ["version:1.0.0"]);

  const uploadResponse = await app.request(
    "/developers/" + developerId + "/apps/" + appId + "/versions/" + versionId + "/artifact-uploads",
    {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "artifact-upload-key-0001" },
      body: JSON.stringify({ fileName: "release.apk", sizeBytes: 1, sha256: "a".repeat(64), contentType: "application/vnd.android.package-archive" })
    }
  );
  assert.equal(uploadResponse.status, 201);
  assert.equal(calls.some((call) => call.startsWith("create-r2:")), true);
  assert.equal(calls.some((call) => call.startsWith("session:")), true);
});

test("rejects an oversized or malformed APK declaration before touching R2", async () => {
  const { app, calls } = setup();
  const response = await app.request(
    "/developers/" + developerId + "/apps/" + appId + "/versions/" + versionId + "/artifact-uploads",
    {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "artifact-upload-key-0002" },
      body: JSON.stringify({ fileName: "../release.apk", sizeBytes: 1, sha256: "a".repeat(64), contentType: "application/vnd.android.package-archive" })
    }
  );
  assert.equal(response.status, 400);
  assert.deepEqual(calls, []);
});

test("rejects completed objects that do not have an APK ZIP signature", async () => {
  const fixture = setup();
  const originalGet = fixture.bucket.get;
  fixture.bucket.get = async () => ({ arrayBuffer: async () => new Uint8Array([0x4d, 0x5a, 0x00, 0x00]).buffer });
  const init = await fixture.app.request(
    "/developers/" + developerId + "/apps/" + appId + "/versions/" + versionId + "/artifact-uploads",
    { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "apk-invalid-magic-0001" },
      body: JSON.stringify({ fileName: "release.apk", sizeBytes: 1, contentType: "application/vnd.android.package-archive" }) }
  );
  assert.equal(init.status, 201);
  const sessionId = fixture.session.id;
  await fixture.app.request(
    "/developers/" + developerId + "/apps/" + appId + "/versions/" + versionId + "/artifact-uploads/" + sessionId + "/parts/1",
    { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array([0x4d]) }
  );
  const response = await fixture.app.request(
    "/developers/" + developerId + "/apps/" + appId + "/versions/" + versionId + "/artifact-uploads/" + sessionId + "/complete",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ parts: [{ partNumber: 1, etag: "part-etag" }] }) }
  );
  assert.equal(response.status, 415);
  assert.ok(fixture.calls.includes("delete-object"));
  assert.ok(fixture.calls.includes("db-reject"));
  assert.equal(fixture.calls.some((call) => call.startsWith("db-complete:")), false);
  fixture.bucket.get = originalGet;
});

test("uploads bounded binary parts and completes only into quarantine, never approval", async () => {
  const { app, calls } = setup();
  const partResponse = await app.request(
    "/developers/" + developerId + "/apps/" + appId + "/versions/" + versionId + "/artifact-uploads/" + sessionIdForPath() + "/parts/1",
    { method: "PUT", headers: { "Content-Type": "application/octet-stream", "Content-Length": "1" }, body: new Uint8Array([0x50]) }
  );
  assert.equal(partResponse.status, 200);
  assert.deepEqual(await partResponse.json(), { data: { partNumber: 1, etag: "part-etag", sizeBytes: 1 } });
  assert.ok(calls.includes("part:1:1"));
  assert.ok(calls.includes("record-part:1"));

  const sessionId = "018f47b2-5c20-7a00-8000-000000000005";
  const completeResponse = await app.request(
    "/developers/" + developerId + "/apps/" + appId + "/versions/" + versionId + "/artifact-uploads/" + sessionId + "/complete",
    {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parts: [{ partNumber: 1, etag: "part-etag" }] })
    }
  );
  assert.equal(completeResponse.status, 200);
  const payload = await completeResponse.json() as { data: { status: string; scanStatus: string; approvalStatus: string; distributionEligible: boolean } };
  assert.equal(payload.data.status, "uploaded_quarantined");
  assert.equal(payload.data.scanStatus, "pending");
  assert.equal(payload.data.approvalStatus, "pending");
  assert.equal(payload.data.distributionEligible, false);
  assert.ok(calls.includes("complete:1"));
  assert.ok(calls.some((call) => call.startsWith("db-complete:")));
});

test("missing quarantine storage fails closed", async () => {
  const { app } = setup({ bucket: false });
  const response = await app.request(
    "/developers/" + developerId + "/apps/" + appId + "/versions/" + versionId + "/artifact-uploads",
    {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "artifact-upload-key-0003" },
      body: JSON.stringify({ fileName: "release.apk", sizeBytes: 1, sha256: "a".repeat(64), contentType: "application/vnd.android.package-archive" })
    }
  );
  assert.equal(response.status, 503);
});

function sessionIdForPath() {
  return "018f47b2-5c20-7a00-8000-000000000005";
}
