import { Hono, type Context } from "hono";
import { z } from "zod";
import { createUuidV7 } from "../identity/ids.js";
import type {
  MarketplaceArtifactError
} from "../services/marketplace-artifacts.js";

const PART_SIZE_BYTES = 8 * 1024 * 1024;
const MAX_SIZE_BYTES = 2 * 1024 * 1024 * 1024;
const APK_MIME = "application/vnd.android.package-archive";
const isSafeApkFileName = (value: string) => value.toLowerCase().endsWith(".apk") &&
  !value.includes("/") && !value.includes("\\") &&
  !Array.from(value).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);

export interface R2UploadedPart {
  partNumber: number;
  etag: string;
}

export interface R2MultipartUploadBinding {
  uploadId: string;
  uploadPart(partNumber: number, value: ArrayBuffer): Promise<R2UploadedPart>;
  complete(parts: R2UploadedPart[]): Promise<{ etag: string }>;
  abort(): Promise<void>;
}

export interface ArtifactQuarantineBucket {
  createMultipartUpload(key: string, options: {
    httpMetadata: { contentType: string };
    customMetadata: Record<string, string>;
  }): Promise<R2MultipartUploadBinding>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUploadBinding;
  head(key: string): Promise<{
    size: number;
    etag: string;
    customMetadata?: Record<string, string>;
  } | null>;
  get(key: string, options: { range: { offset: number; length: number } }): Promise<{
    arrayBuffer(): Promise<ArrayBuffer>;
  } | null>;
  delete(key: string): Promise<void>;
}

export interface DeveloperArtifactTransactionService {
  listVersions(input: { developerId: string; appId: string; actorCanonicalUserId: string }): Promise<unknown[]>;
  listUploadSessions(input: { developerId: string; appId: string; appVersionId: string; actorCanonicalUserId: string }): Promise<unknown[]>;
  createVersion(input: {
    developerId: string; appId: string; actorCanonicalUserId: string;
    versionName: string; packageIdentifier: string; versionCode: string; releaseNotes?: string | null;
  }): Promise<unknown>;
  createUploadSession(input: {
    id: string; appId: string; appVersionId: string; developerId: string; actorCanonicalUserId: string; idempotencyKey: string;
    bucketName: string; objectKey: string; r2UploadId: string; storageObjectVersionId: string;
    originalFileName: string; declaredMime: string; expectedSizeBytes: number;
    claimedSha256: string | null; partSizeBytes: number; expectedPartCount: number; expiresAt: Date;
  }): Promise<unknown>;
  getUploadSession(input: {
    developerId: string; appId: string; appVersionId: string; uploadId: string;
    actorCanonicalUserId: string; uploaderOnly?: boolean;
  }): Promise<{
    id: string; appVersionId: string; developerId: string; uploadedByCanonicalUserId: string;
    objectKey: string; r2UploadId: string; storageObjectVersionId: string;
    expectedSizeBytes: number; claimedSha256: string | null; partSizeBytes: number;
    expectedPartCount: number; status: string; expiresAt: Date; objectEtag: string | null;
    uploadedSizeBytes: number | null; completedAt: Date | null; appId: string;
    uploadedParts: Array<{ partNumber: number; etag: string; sizeBytes: number }>;
  }>;
  recordUploadPart(input: { uploadId: string; actorCanonicalUserId: string; partNumber: number; etag: string; sizeBytes: number }): Promise<unknown>;
  completeUpload(input: {
    uploadId: string; actorCanonicalUserId: string; objectEtag: string; uploadedSizeBytes: number;
  }): Promise<unknown>;
  abortUpload(input: { uploadId: string; developerId: string; actorCanonicalUserId: string }): Promise<unknown>;
  rejectUpload(input: { uploadId: string; actorCanonicalUserId: string; reasonCode: string }): Promise<unknown>;
}

export interface DeveloperArtifactRouteDependencies {
  resolveIdentity(request: Request): Promise<{ canonicalUserId: string } | null>;
  artifacts: DeveloperArtifactTransactionService;
  quarantineBucket?: ArtifactQuarantineBucket;
  quarantineBucketName?: string;
  rateLimit?(keys: string[]): Promise<boolean>;
}

const uuid = z.string().uuid();
const versionSchema = z.object({
  versionName: z.string().trim().min(1).max(80),
  packageIdentifier: z.string().trim().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
  versionCode: z.string().trim().regex(/^\d{1,10}$/),
  releaseNotes: z.string().trim().max(20_000).nullable().optional()
}).strict();
const uploadSchema = z.object({
  fileName: z.string().trim().min(5).max(255).refine(isSafeApkFileName),
  sizeBytes: z.number().int().safe().min(1).max(MAX_SIZE_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  contentType: z.literal(APK_MIME)
}).strict();
const completeSchema = z.object({
  parts: z.array(z.object({
    partNumber: z.number().int().min(1).max(256),
    etag: z.string().min(1).max(255)
  }).strict()).min(1).max(256)
}).strict();

function respond(context: Context, body: unknown, status = 200) {
  return context.json(body, status as 200, {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "Vary": "Origin, Cookie, Authorization"
  });
}

function mappedError(error: unknown) {
  if (!(error instanceof Error) || !("code" in error)) return null;
  const code = String((error as MarketplaceArtifactError).code);
  const status = code === "INVALID_INPUT" ? 400 : code === "FORBIDDEN" ? 403 :
    code === "NOT_FOUND" ? 404 : code === "CONFLICT" ? 409 : null;
  return status ? { code, status, message: error.message } : null;
}

async function actor(context: Context, dependencies: DeveloperArtifactRouteDependencies) {
  return dependencies.resolveIdentity(context.req.raw).catch(() => null);
}

async function limited(context: Context, dependencies: DeveloperArtifactRouteDependencies, userId: string, developerId: string, scope: string) {
  if (!dependencies.rateLimit) return null;
  try {
    return await dependencies.rateLimit([
      "user:" + userId + ":artifact-" + scope,
      "organization:" + developerId + ":artifact-" + scope
    ]) ? null : respond(context, { error: { code: "RATE_LIMITED", message: "Too many artifact upload requests. Try again later." } }, 429);
  } catch {
    return respond(context, { error: { code: "RATE_LIMIT_UNAVAILABLE", message: "The artifact intake service is temporarily unavailable." } }, 503);
  }
}

function unavailable(context: Context) {
  return respond(context, { error: { code: "ARTIFACT_STORAGE_UNAVAILABLE", message: "Private artifact storage is not configured." } }, 503);
}

export function createDeveloperArtifactRoutes(dependencies: DeveloperArtifactRouteDependencies) {
  const routes = new Hono();

  routes.get("/developers/:developerId/apps/:appId/versions", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    if (!uuid.safeParse(developerId).success || !uuid.safeParse(appId).success) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The app was not found." } }, 404);
    }
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "version-list");
    if (rate) return rate;
    try {
      const data = await dependencies.artifacts.listVersions({
        developerId, appId, actorCanonicalUserId: currentActor.canonicalUserId
      });
      return respond(context, { data });
    } catch (error) {
      const mapped = mappedError(error);
      if (mapped) return respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "App versions could not be loaded." } }, 500);
    }
  });

  routes.post("/developers/:developerId/apps/:appId/versions", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    if (!uuid.safeParse(developerId).success || !uuid.safeParse(appId).success) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The app was not found." } }, 404);
    }
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "version-create");
    if (rate) return rate;
    const parsed = versionSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "Android version metadata is invalid." } }, 400);
    try {
      const data = await dependencies.artifacts.createVersion({
        developerId, appId, actorCanonicalUserId: currentActor.canonicalUserId, ...parsed.data
      });
      return respond(context, { data }, 201);
    } catch (error) {
      const mapped = mappedError(error);
      if (mapped) return respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The app version could not be created." } }, 500);
    }
  });

  routes.post("/developers/:developerId/apps/:appId/versions/:versionId/artifact-uploads", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    const appVersionId = context.req.param("versionId");
    if (![developerId, appId, appVersionId].every((value) => uuid.safeParse(value).success)) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The app version was not found." } }, 404);
    }
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "upload-init");
    if (rate) return rate;
    const parsed = uploadSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "APK upload metadata is invalid." } }, 400);
    const bucket = dependencies.quarantineBucket;
    const bucketName = dependencies.quarantineBucketName?.trim();
    if (!bucket || !bucketName) return unavailable(context);

    const idempotencyKey = context.req.header("Idempotency-Key") ?? "";
    if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return respond(context, { error: { code: "INVALID_INPUT", message: "A valid Idempotency-Key header is required." } }, 400);
    }
    const uploadId = createUuidV7();
    const storageObjectVersionId = createUuidV7();
    const objectKey = "quarantine/" + developerId + "/" + appId + "/" + appVersionId + "/" + uploadId + ".apk";
    const expectedPartCount = Math.ceil(parsed.data.sizeBytes / PART_SIZE_BYTES);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    let multipart: R2MultipartUploadBinding | null = null;
    try {
      multipart = await bucket.createMultipartUpload(objectKey, {
        httpMetadata: { contentType: APK_MIME },
        customMetadata: {
          uploadSessionId: uploadId, appVersionId, appId, developerId,
          uploadedByCanonicalUserId: currentActor.canonicalUserId,
          declaredSizeBytes: String(parsed.data.sizeBytes)
        }
      });
      const data = await dependencies.artifacts.createUploadSession({
        id: uploadId, appId, appVersionId, developerId,
        actorCanonicalUserId: currentActor.canonicalUserId, idempotencyKey, bucketName, objectKey,
        r2UploadId: multipart.uploadId, storageObjectVersionId,
        originalFileName: parsed.data.fileName, declaredMime: APK_MIME,
        expectedSizeBytes: parsed.data.sizeBytes, claimedSha256: parsed.data.sha256 ?? null,
        partSizeBytes: PART_SIZE_BYTES, expectedPartCount, expiresAt
      });
      const created = data as { idempotentReplay?: boolean };
      if (created.idempotentReplay) await multipart.abort().catch(() => undefined);
      return respond(context, { data: { ...data as object, partSizeBytes: PART_SIZE_BYTES } }, 201);
    } catch (error) {
      if (multipart) await multipart.abort().catch(() => undefined);
      const mapped = mappedError(error);
      if (mapped) return respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The artifact upload session could not be created." } }, 500);
    }
  });

  routes.put("/developers/:developerId/apps/:appId/versions/:versionId/artifact-uploads/:uploadId/parts/:partNumber", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    const appVersionId = context.req.param("versionId");
    const uploadId = context.req.param("uploadId");
    const partNumber = Number(context.req.param("partNumber"));
    if (![developerId, appId, appVersionId, uploadId].every((value) => uuid.safeParse(value).success) ||
        !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 256) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The upload part was not found." } }, 404);
    }
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "upload-part");
    if (rate) return rate;
    const bucket = dependencies.quarantineBucket;
    if (!bucket) return unavailable(context);
    try {
      const session = await dependencies.artifacts.getUploadSession({
        developerId, appId, appVersionId, uploadId,
        actorCanonicalUserId: currentActor.canonicalUserId, uploaderOnly: true
      });
      if (session.status !== "uploading" || partNumber > session.expectedPartCount) {
        return respond(context, { error: { code: "CONFLICT", message: "The upload session does not accept this part." } }, 409);
      }
      const expectedLength = partNumber < session.expectedPartCount
        ? session.partSizeBytes
        : session.expectedSizeBytes - session.partSizeBytes * (session.expectedPartCount - 1);
      const declaredHeader = context.req.header("Content-Length");
      const declaredLength = declaredHeader === undefined ? null : Number(declaredHeader);
      if (declaredLength !== null && (!Number.isSafeInteger(declaredLength) || declaredLength !== expectedLength)) {
        return respond(context, { error: { code: "INVALID_INPUT", message: "The part length does not match the upload session." } }, 400);
      }
      const bytes = await context.req.arrayBuffer();
      if (bytes.byteLength !== expectedLength) {
        return respond(context, { error: { code: "INVALID_INPUT", message: "The uploaded part length is invalid." } }, 400);
      }
      const upload = bucket.resumeMultipartUpload(session.objectKey, session.r2UploadId);
      const part = await upload.uploadPart(partNumber, bytes);
      const recorded = await dependencies.artifacts.recordUploadPart({
        uploadId, actorCanonicalUserId: currentActor.canonicalUserId,
        partNumber, etag: part.etag, sizeBytes: bytes.byteLength
      });
      return respond(context, { data: recorded }, 200);
    } catch (error) {
      const mapped = mappedError(error);
      if (mapped) return respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status);
      return respond(context, { error: { code: "UPLOAD_PART_FAILED", message: "The artifact part could not be stored." } }, 503);
    }
  });

  routes.post("/developers/:developerId/apps/:appId/versions/:versionId/artifact-uploads/:uploadId/complete", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    const appVersionId = context.req.param("versionId");
    const uploadId = context.req.param("uploadId");
    if (![developerId, appId, appVersionId, uploadId].every((value) => uuid.safeParse(value).success)) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The upload session was not found." } }, 404);
    }
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "upload-complete");
    if (rate) return rate;
    const parsed = completeSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "The multipart completion manifest is invalid." } }, 400);
    const bucket = dependencies.quarantineBucket;
    if (!bucket) return unavailable(context);
    try {
      const session = await dependencies.artifacts.getUploadSession({
        developerId, appId, appVersionId, uploadId,
        actorCanonicalUserId: currentActor.canonicalUserId, uploaderOnly: true
      });
      if (session.status === "uploaded_quarantined") {
        return respond(context, { data: { id: session.id, status: session.status, uploadedSizeBytes: session.uploadedSizeBytes, completedAt: session.completedAt, idempotentReplay: true } });
      }
      if (session.status !== "uploading" || parsed.data.parts.length !== session.expectedPartCount) {
        return respond(context, { error: { code: "CONFLICT", message: "The upload session is not ready for completion." } }, 409);
      }
      const parts = [...parsed.data.parts].sort((a, b) => a.partNumber - b.partNumber);
      if (parts.some((part, index) => part.partNumber !== index + 1)) {
        return respond(context, { error: { code: "INVALID_INPUT", message: "Every upload part must appear exactly once in order." } }, 400);
      }
      const recordedParts = session.uploadedParts.map(({ partNumber, etag }) => ({ partNumber, etag }))
        .sort((a, b) => a.partNumber - b.partNumber);
      if (recordedParts.length !== session.expectedPartCount ||
          parts.some((part, index) => part.partNumber !== recordedParts[index]?.partNumber || part.etag !== recordedParts[index]?.etag)) {
        return respond(context, { error: { code: "CONFLICT", message: "Every part must be uploaded and acknowledged by the server before completion." } }, 409);
      }
      const multipart = bucket.resumeMultipartUpload(session.objectKey, session.r2UploadId);
      try {
        await multipart.complete(recordedParts);
      } catch (error) {
        // A retry may arrive after R2 committed the multipart object but before
        // the DB transaction committed. Reconcile only the exact server-owned key.
        const existing = await bucket.head(session.objectKey).catch(() => null);
        if (!existing) throw error;
      }
      const object = await bucket.head(session.objectKey);
      const metadata = object?.customMetadata ?? {};
      const metadataMatches = metadata.uploadSessionId === session.id &&
        metadata.appVersionId === session.appVersionId &&
        metadata.appId === appId && metadata.developerId === developerId &&
        metadata.uploadedByCanonicalUserId === currentActor.canonicalUserId;
      if (!object || object.size !== session.expectedSizeBytes || !metadataMatches || !object.etag) {
        await bucket.delete(session.objectKey).catch(() => undefined);
        await dependencies.artifacts.rejectUpload({
          uploadId, actorCanonicalUserId: currentActor.canonicalUserId, reasonCode: "OBJECT_METADATA_MISMATCH"
        }).catch(() => undefined);
        return respond(context, { error: { code: "UPLOAD_OBJECT_MISMATCH", message: "The completed object did not match the immutable upload session." } }, 409);
      }
      // APK is a ZIP-based package. Check only the bounded file signature here;
      // archive traversal, decompression limits and malware analysis belong to the
      // independent scanner, never to the publisher-facing Worker.
      const headerObject = await bucket.get(session.objectKey, { range: { offset: 0, length: 4 } });
      const header = headerObject ? new Uint8Array(await headerObject.arrayBuffer()) : new Uint8Array();
      const isZipLocalFileHeader = header.length === 4 &&
        header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04;
      if (!isZipLocalFileHeader) {
        await bucket.delete(session.objectKey).catch(() => undefined);
        await dependencies.artifacts.rejectUpload({
          uploadId, actorCanonicalUserId: currentActor.canonicalUserId, reasonCode: "APK_MAGIC_BYTES_INVALID"
        }).catch(() => undefined);
        return respond(context, { error: { code: "APK_SIGNATURE_INVALID", message: "The uploaded file is not a valid ZIP-based APK package." } }, 415);
      }
      const data = await dependencies.artifacts.completeUpload({
        uploadId, actorCanonicalUserId: currentActor.canonicalUserId,
        objectEtag: object.etag, uploadedSizeBytes: object.size
      });
      return respond(context, { data: { ...data as object, scanStatus: "pending", approvalStatus: "pending", distributionEligible: false } }, 200);
    } catch (error) {
      const mapped = mappedError(error);
      if (mapped) return respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status);
      return respond(context, { error: { code: "UPLOAD_COMPLETION_FAILED", message: "The artifact could not be completed into quarantine." } }, 503);
    }
  });

  routes.post("/developers/:developerId/apps/:appId/versions/:versionId/artifact-uploads/:uploadId/abort", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    const appVersionId = context.req.param("versionId");
    const uploadId = context.req.param("uploadId");
    if (![developerId, appId, appVersionId, uploadId].every((value) => uuid.safeParse(value).success)) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The upload session was not found." } }, 404);
    }
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "upload-abort");
    if (rate) return rate;
    const bucket = dependencies.quarantineBucket;
    if (!bucket) return unavailable(context);
    try {
      const session = await dependencies.artifacts.getUploadSession({
        developerId, appId, appVersionId, uploadId,
        actorCanonicalUserId: currentActor.canonicalUserId
      });
      if (session.status === "uploading") {
        await bucket.resumeMultipartUpload(session.objectKey, session.r2UploadId).abort();
      }
      const data = await dependencies.artifacts.abortUpload({ uploadId, developerId, actorCanonicalUserId: currentActor.canonicalUserId });
      return respond(context, { data });
    } catch (error) {
      const mapped = mappedError(error);
      if (mapped) return respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status);
      return respond(context, { error: { code: "UPLOAD_ABORT_FAILED", message: "The artifact upload could not be aborted." } }, 503);
    }
  });

  routes.get("/developers/:developerId/apps/:appId/versions/:versionId/artifact-uploads", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    const appVersionId = context.req.param("versionId");
    if (![developerId, appId, appVersionId].every((value) => uuid.safeParse(value).success)) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The app version was not found." } }, 404);
    }
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "upload-list");
    if (rate) return rate;
    try {
      const data = await dependencies.artifacts.listUploadSessions({
        developerId, appId, appVersionId, actorCanonicalUserId: currentActor.canonicalUserId
      });
      return respond(context, { data });
    } catch (error) {
      const mapped = mappedError(error);
      if (mapped) return respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "Artifact upload history could not be loaded." } }, 500);
    }
  });

  routes.get("/developers/:developerId/apps/:appId/versions/:versionId/artifact-uploads/:uploadId", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    const appVersionId = context.req.param("versionId");
    const uploadId = context.req.param("uploadId");
    if (![developerId, appId, appVersionId, uploadId].every((value) => uuid.safeParse(value).success)) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The upload session was not found." } }, 404);
    }
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "upload-read");
    if (rate) return rate;
    try {
      const session = await dependencies.artifacts.getUploadSession({
        developerId, appId, appVersionId, uploadId,
        actorCanonicalUserId: currentActor.canonicalUserId
      });
      return respond(context, { data: {
        id: session.id, appVersionId: session.appVersionId, status: session.status,
        expectedSizeBytes: session.expectedSizeBytes, claimedSha256: session.claimedSha256,
        partSizeBytes: session.partSizeBytes, expectedPartCount: session.expectedPartCount,
        expiresAt: session.expiresAt, uploadedSizeBytes: session.uploadedSizeBytes,
        completedAt: session.completedAt, uploadedParts: session.uploadedParts,
        distributionEligible: false
      } });
    } catch (error) {
      const mapped = mappedError(error);
      if (mapped) return respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status);
      return respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "The artifact upload status could not be loaded." } }, 500);
    }
  });

  return routes;
}
