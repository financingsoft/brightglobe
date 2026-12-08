import assert from "node:assert/strict";
import test from "node:test";
import {
  createDeveloperListingMediaRoutes,
  type DeveloperListingMediaRouteDependencies
} from "./developer-listing-media-routes.js";
import type { ArtifactQuarantineBucket, R2MultipartUploadBinding } from "./developer-artifact-routes.js";
import { detectListingMediaMime } from "./listing-media-signature.js";

const actor = { canonicalUserId: "018f47b2-5c20-7a00-8000-000000000001" };
const developerId = "018f47b2-5c20-7a00-8000-000000000002";
const appId = "018f47b2-5c20-7a00-8000-000000000003";
const uploadId = "018f47b2-5c20-7a00-8000-000000000004";
const objectVersionId = "018f47b2-5c20-7a00-8000-000000000005";
const revisionId = "018f47b2-5c20-7a00-8000-000000000006";
const mediaId = "018f47b2-5c20-7a00-8000-000000000007";

function setup(options: { authenticated?: boolean; bucket?: boolean; mediaNotReady?: boolean; signature?: Uint8Array } = {}) {
  const calls: string[] = [];
  const objectMetadata: Record<string, string> = { developerId, appId, objectVersionId, uploadId, uploadedBy: actor.canonicalUserId };
  let objectExists = false;
  let status = "uploading";
  let uploadedParts: Array<{ partNumber: number; etag: string; sizeBytes: number }> = [];
  const multipart: R2MultipartUploadBinding = {
    uploadId: "r2-multipart-1",
    uploadPart: async (partNumber, bytes) => {
      calls.push("part:" + partNumber + ":" + bytes.byteLength);
      return { partNumber, etag: "part-etag" };
    },
    complete: async (parts) => {
      calls.push("r2-complete:" + parts.length);
      objectExists = true;
      return { etag: "object-etag" };
    },
    abort: async () => { calls.push("r2-abort"); }
  };
  const bucket: ArtifactQuarantineBucket = {
    createMultipartUpload: async (_key, options) => {
      calls.push("r2-create");
      Object.assign(objectMetadata, options.customMetadata);
      return multipart;
    },
    resumeMultipartUpload: () => multipart,
    head: async () => objectExists ? ({ size: 1, etag: "object-etag", customMetadata: objectMetadata }) : null,
    get: async () => ({ arrayBuffer: async () => (options.signature ?? new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).slice().buffer }),
    delete: async () => { calls.push("r2-delete"); }
  };
  const dependencies: DeveloperListingMediaRouteDependencies = {
    resolveIdentity: async () => options.authenticated === false ? null : actor,
    quarantineBucket: options.bucket === false ? undefined : bucket,
    quarantineBucketName: "globe-play-listing-media-quarantine-test",
    rateLimit: async () => true,
    media: {
      listUploadSessions: async () => [],
      createUploadSession: async (input) => {
        calls.push("db-create");
        return {
          id: input.id, objectVersionId: input.objectVersionId, status: "uploading",
          expectedSizeBytes: input.expectedSizeBytes, expectedPartCount: input.expectedPartCount,
          partSizeBytes: 8 * 1024 * 1024, expiresAt: input.expiresAt, uploadedParts: [],
          objectKey: input.objectKey, r2UploadId: input.r2UploadId, idempotentReplay: false
        };
      },
      getUploadSession: async () => ({
        id: uploadId, objectVersionId, developerId, uploadedByCanonicalUserId: actor.canonicalUserId,
        objectKey: `quarantine/listing-media/${developerId}/${appId}/${objectVersionId}`,
        bucketName: "globe-play-listing-media-quarantine-test", r2UploadId: "r2-multipart-1",
        declaredMime: "image/png", status, expectedSizeBytes: 1, expectedPartCount: 1,
        partSizeBytes: 8 * 1024 * 1024, expiresAt: new Date(Date.now() + 60_000), uploadedParts
      }),
      recordUploadPart: async (input) => {
        calls.push("db-part:" + input.partNumber);
        uploadedParts = [{ partNumber: input.partNumber, etag: input.etag, sizeBytes: input.sizeBytes }];
        return uploadedParts[0];
      },
      completeUpload: async (input) => {
        calls.push("db-complete:" + input.uploadId);
        status = "uploaded_quarantined";
        return { id: uploadId, status, objectVersionId, idempotentReplay: false };
      },
      listRevisionMedia: async () => [],
      attachMedia: async (input) => { calls.push("media-attach:" + input.objectVersionId); if (options.mediaNotReady) throw Object.assign(new Error("pending scan"), { code: "MEDIA_NOT_READY" }); return { id: mediaId, ...input }; },
      replaceMedia: async (input) => { calls.push("media-replace:" + input.mediaId); return { id: input.mediaId }; },
      removeMedia: async (input) => { calls.push("media-remove:" + input.mediaId); return { id: input.mediaId, removed: true }; },
      reorderMedia: async (input) => { calls.push("media-reorder:" + input.mediaIds.join(",")); return input; },
      abortUpload: async () => {
        calls.push("db-abort");
        status = "aborted";
        return { id: uploadId, status };
      }
    }
  };
  return { app: createDeveloperListingMediaRoutes(dependencies), calls, bucket, objectMetadata };
}


test("Listing media revision APIs support attach, replace, remove and reorder", async () => {
  const fixture = setup();
  const base = `/developers/${developerId}/apps/${appId}/revisions/${revisionId}/media`;
  const attach = await fixture.app.request(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ objectVersionId, mediaType: "icon", altText: "App icon" }) });
  assert.equal(attach.status, 201);
  assert.ok(fixture.calls.includes("media-attach:" + objectVersionId));
  const reorder = await fixture.app.request(base + "/order", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mediaIds: [mediaId] }) });
  assert.equal(reorder.status, 200);
  assert.ok(fixture.calls.includes("media-reorder:" + mediaId));
  const replace = await fixture.app.request(base + "/" + mediaId, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ objectVersionId, altText: "Updated icon" }) });
  assert.equal(replace.status, 200);
  assert.ok(fixture.calls.includes("media-replace:" + mediaId));
  const remove = await fixture.app.request(base + "/" + mediaId, { method: "DELETE" });
  assert.equal(remove.status, 200);
  assert.ok(fixture.calls.includes("media-remove:" + mediaId));
});

test("Listing media attach fails closed when trusted scan evidence is missing", async () => {
  const fixture = setup({ mediaNotReady: true });
  const response = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/revisions/${revisionId}/media`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ objectVersionId, mediaType: "icon", altText: "App icon" }) }
  );
  assert.equal(response.status, 409);
  const payload = await response.json() as { error: { code: string } };
  assert.equal(payload.error.code, "MEDIA_NOT_READY");
});

test("Listing media revision APIs reject unauthenticated access", async () => {
  const fixture = setup({ authenticated: false });
  const response = await fixture.app.request(`/developers/${developerId}/apps/${appId}/revisions/${revisionId}/media`);
  assert.equal(response.status, 401);
});

test("Listing media upload requires an authenticated BrightGlobe publisher session", async () => {
  const fixture = setup({ authenticated: false });
  const response = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/listing-media-uploads`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "listing-media-key-0001" },
      body: JSON.stringify({ declaredMime: "image/png", expectedSizeBytes: 1 })
    }
  );
  assert.equal(response.status, 401);
  assert.deepEqual(fixture.calls, []);
});

test("creates a private quarantine upload and never claims media is attachable", async () => {
  const fixture = setup();
  const response = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/listing-media-uploads`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "listing-media-key-0002" },
      body: JSON.stringify({ declaredMime: "image/png", expectedSizeBytes: 1 })
    }
  );
  assert.equal(response.status, 201);
  const payload = await response.json() as { data: { status: string; scanStatus: string; attachable: boolean } };
  assert.equal(payload.data.status, "uploading");
  assert.equal(payload.data.scanStatus, "pending");
  assert.equal(payload.data.attachable, false);
  assert.ok(fixture.calls.includes("r2-create"));
  assert.ok(fixture.calls.includes("db-create"));
});

test("uploads exact-size part and completes only into quarantined state", async () => {
  const fixture = setup();
  const part = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/listing-media-uploads/${uploadId}/parts/1`,
    { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array([0x89]) }
  );
  assert.equal(part.status, 200);
  assert.ok(fixture.calls.includes("part:1:1"));
  assert.ok(fixture.calls.includes("db-part:1"));

  const complete = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/listing-media-uploads/${uploadId}/complete`,
    { method: "POST" }
  );
  assert.equal(complete.status, 200);
  const payload = await complete.json() as { data: { status: string; scanStatus: string; attachable: boolean } };
  assert.equal(payload.data.status, "uploaded_quarantined");
  assert.equal(payload.data.scanStatus, "pending");
  assert.equal(payload.data.attachable, false);
  assert.ok(fixture.calls.includes("r2-complete:1"));
  assert.ok(fixture.calls.includes("db-complete:" + uploadId));
});

test("rejects a completed R2 object whose tenant metadata does not match the upload session", async () => {
  const fixture = setup();
  fixture.objectMetadata.uploadedBy = "018f47b2-5c20-7a00-8000-000000000099";
  const part = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/listing-media-uploads/${uploadId}/parts/1`,
    { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array([0x89]) }
  );
  assert.equal(part.status, 200);
  const complete = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/listing-media-uploads/${uploadId}/complete`,
    { method: "POST" }
  );
  assert.equal(complete.status, 409);
  const payload = await complete.json() as { error: { code: string } };
  assert.equal(payload.error.code, "OBJECT_VERIFICATION_FAILED");
  assert.ok(fixture.calls.includes("r2-delete"));
  assert.ok(fixture.calls.includes("db-abort"));
  assert.equal(fixture.calls.some((call) => call.startsWith("db-complete:")), false);
});

test("missing private quarantine binding fails closed before creating a session", async () => {
  const fixture = setup({ bucket: false });
  const response = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/listing-media-uploads`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "listing-media-key-0003" },
      body: JSON.stringify({ declaredMime: "image/png", expectedSizeBytes: 1 })
    }
  );
  assert.equal(response.status, 503);
  assert.deepEqual(fixture.calls, []);
});


test("detects only the six contracted Listing media signatures", () => {
  const fixtures: Array<[string, number[]]> = [
    ["image/jpeg", [0xff, 0xd8, 0xff, 0xe0]],
    ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ["image/webp", [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]],
    ["image/avif", [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]],
    ["video/mp4", [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]],
    ["video/webm", [0x1a, 0x45, 0xdf, 0xa3]]
  ];
  for (const [mime, signature] of fixtures) assert.equal(detectListingMediaMime(new Uint8Array(signature)), mime);
  assert.equal(detectListingMediaMime(new Uint8Array([0, 1, 2, 3, 4, 5])), null);
});

test("rejects declared MIME spoofing before persisting quarantine completion", async () => {
  const fixture = setup({ signature: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]) });
  const part = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/listing-media-uploads/${uploadId}/parts/1`,
    { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array([0x89]) }
  );
  assert.equal(part.status, 200);
  const response = await fixture.app.request(
    `/developers/${developerId}/apps/${appId}/listing-media-uploads/${uploadId}/complete`,
    { method: "POST" }
  );
  assert.equal(response.status, 415);
  const payload = await response.json() as { error: { code: string } };
  assert.equal(payload.error.code, "MEDIA_SIGNATURE_INVALID");
  assert.ok(fixture.calls.includes("r2-delete"));
  assert.ok(fixture.calls.includes("db-abort"));
  assert.equal(fixture.calls.some((call) => call.startsWith("db-complete:")), false);
});
