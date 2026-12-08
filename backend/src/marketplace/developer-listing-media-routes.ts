import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { createUuidV7 } from "../identity/ids.js";
import type { MarketplaceListingMediaError } from "../services/marketplace-listing-media.js";
import { detectListingMediaMime } from "./listing-media-signature.js";
import type { ArtifactQuarantineBucket, R2UploadedPart } from "./developer-artifact-routes.js";

const PART_SIZE_BYTES = 8 * 1024 * 1024;
const MAX_SIZE_BYTES = 500 * 1024 * 1024;
const uuid = z.string().uuid();
const mimeSchema = z.enum(["image/jpeg", "image/png", "image/webp", "image/avif", "video/mp4", "video/webm"]);
const mediaTypeSchema = z.enum(["icon", "screenshot", "banner", "video"]);
const attachSchema = z.object({ objectVersionId: uuid, mediaType: mediaTypeSchema, altText: z.string().trim().min(1).max(240) }).strict();
const replaceSchema = z.object({ objectVersionId: uuid, altText: z.string().trim().min(1).max(240) }).strict();
const reorderSchema = z.object({ mediaIds: z.array(uuid).max(100) }).strict();
const createSchema = z.object({
  declaredMime: mimeSchema,
  expectedSizeBytes: z.number().int().min(1).max(MAX_SIZE_BYTES)
}).strict();

type Actor = { canonicalUserId: string };
export interface DeveloperListingMediaTransactionService {
  listUploadSessions(input: { developerId: string; appId: string; actorCanonicalUserId: string }): Promise<unknown[]>;
  createUploadSession(input: {
    id: string; objectVersionId: string; developerId: string; appId: string; actorCanonicalUserId: string;
    idempotencyKey: string; bucketName: string; objectKey: string; r2UploadId: string;
    declaredMime: string; expectedSizeBytes: number; expectedPartCount: number; expiresAt: Date;
  }): Promise<{
    id: string; objectVersionId: string; status: string; expectedSizeBytes: number; expectedPartCount: number;
    partSizeBytes: number; expiresAt: Date; uploadedParts: Array<{ partNumber: number; etag: string; sizeBytes: number }>;
    objectKey: string; r2UploadId: string | null; idempotentReplay: boolean;
  }>;
  getUploadSession(input: { developerId: string; appId: string; uploadId: string; actorCanonicalUserId: string }): Promise<{
    id: string; objectVersionId: string; developerId: string; uploadedByCanonicalUserId: string;
    objectKey: string; bucketName: string; r2UploadId: string | null; declaredMime: string; status: string;
    expectedSizeBytes: number; expectedPartCount: number; partSizeBytes: number; expiresAt: Date;
    uploadedParts: Array<{ partNumber: number; etag: string; sizeBytes: number }>;
  }>;
  recordUploadPart(input: { uploadId: string; actorCanonicalUserId: string; partNumber: number; etag: string; sizeBytes: number }): Promise<unknown>;
  completeUpload(input: { uploadId: string; actorCanonicalUserId: string; objectEtag: string; uploadedSizeBytes: number }): Promise<{ id: string; status: string; objectVersionId?: string; idempotentReplay?: boolean }>;
  abortUpload(input: { uploadId: string; developerId: string; actorCanonicalUserId: string }): Promise<unknown>;
  listRevisionMedia(input: { developerId: string; appId: string; revisionId: string; actorCanonicalUserId: string }): Promise<unknown[]>;
  attachMedia(input: { developerId: string; appId: string; revisionId: string; objectVersionId: string; actorCanonicalUserId: string; mediaType: string; altText: string }): Promise<unknown>;
  replaceMedia(input: { developerId: string; appId: string; revisionId: string; mediaId: string; objectVersionId: string; actorCanonicalUserId: string; altText: string }): Promise<unknown>;
  removeMedia(input: { developerId: string; appId: string; revisionId: string; mediaId: string; actorCanonicalUserId: string }): Promise<unknown>;
  reorderMedia(input: { developerId: string; appId: string; revisionId: string; mediaIds: string[]; actorCanonicalUserId: string }): Promise<unknown>;
}
export interface DeveloperListingMediaRouteDependencies {
  resolveIdentity(request: Request): Promise<Actor | null>;
  media: DeveloperListingMediaTransactionService;
  quarantineBucket?: ArtifactQuarantineBucket;
  quarantineBucketName?: string;
  rateLimit(keys: string[]): Promise<boolean>;
}

function respond(context: Context, body: unknown, status = 200) {
  return context.json(body, status as ContentfulStatusCode);
}
function mappedError(error: unknown) {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  const candidate = error as MarketplaceListingMediaError;
  if (!["INVALID_INPUT", "NOT_FOUND", "FORBIDDEN", "CONFLICT", "MEDIA_NOT_READY"].includes(candidate.code)) return null;
  return { code: candidate.code, message: candidate.message, status: candidate.code === "NOT_FOUND" ? 404 : candidate.code === "FORBIDDEN" ? 403 : candidate.code === "CONFLICT" || candidate.code === "MEDIA_NOT_READY" ? 409 : 400 };
}
async function actor(context: Context, dependencies: DeveloperListingMediaRouteDependencies) {
  return dependencies.resolveIdentity(context.req.raw);
}
async function limited(context: Context, dependencies: DeveloperListingMediaRouteDependencies, actorId: string, developerId: string, action: string) {
  try {
    if (!await dependencies.rateLimit(["ip:" + (context.req.header("CF-Connecting-IP") ?? "unknown"), "user:" + actorId, "developer:" + developerId, "action:" + action])) {
      return respond(context, { error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." } }, 429);
    }
    return null;
  } catch {
    return respond(context, { error: { code: "RATE_LIMIT_UNAVAILABLE", message: "The developer platform is temporarily unavailable." } }, 503);
  }
}
function unavailable(context: Context) {
  return respond(context, { error: { code: "STORAGE_UNAVAILABLE", message: "Private Listing media storage is not configured." } }, 503);
}

export function createDeveloperListingMediaRoutes(dependencies: DeveloperListingMediaRouteDependencies) {
  const routes = new Hono();

  routes.post("/developers/:developerId/apps/:appId/listing-media-uploads", async (context) => {
    const developerId = context.req.param("developerId");
    const appId = context.req.param("appId");
    if (![developerId, appId].every((value) => uuid.safeParse(value).success)) {
      return respond(context, { error: { code: "NOT_FOUND", message: "The app was not found." } }, 404);
    }
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-upload-create");
    if (rate) return rate;
    const bucket = dependencies.quarantineBucket;
    const bucketName = dependencies.quarantineBucketName?.trim();
    if (!bucket || !bucketName) return unavailable(context);
    const parsed = createSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "Listing media upload metadata is invalid." } }, 400);
    const idempotencyKey = context.req.header("Idempotency-Key") ?? "";
    if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return respond(context, { error: { code: "IDEMPOTENCY_KEY_REQUIRED", message: "A stable Idempotency-Key is required." } }, 400);
    }
    const now = new Date();
    const uploadId = createUuidV7(now.getTime());
    const objectVersionId = createUuidV7(now.getTime());
    const objectKey = `quarantine/listing-media/${developerId}/${appId}/${objectVersionId}`;
    const expectedPartCount = Math.ceil(parsed.data.expectedSizeBytes / PART_SIZE_BYTES);
    let multipart: Awaited<ReturnType<ArtifactQuarantineBucket["createMultipartUpload"]>> | null = null;
    try {
      multipart = await bucket.createMultipartUpload(objectKey, {
        httpMetadata: { contentType: parsed.data.declaredMime },
        customMetadata: { developerId, appId, objectVersionId, uploadId, uploadedBy: currentActor.canonicalUserId }
      });
      const data = await dependencies.media.createUploadSession({
        id: uploadId, objectVersionId, developerId, appId, actorCanonicalUserId: currentActor.canonicalUserId,
        idempotencyKey, bucketName, objectKey, r2UploadId: multipart.uploadId,
        declaredMime: parsed.data.declaredMime, expectedSizeBytes: parsed.data.expectedSizeBytes,
        expectedPartCount, expiresAt: new Date(now.getTime() + 2 * 60 * 60 * 1000), 
      });
      if (data.idempotentReplay) await multipart.abort();
      return respond(context, { data: {
        id: data.id, objectVersionId: data.objectVersionId, status: data.status,
        expectedSizeBytes: data.expectedSizeBytes, expectedPartCount: data.expectedPartCount,
        partSizeBytes: data.partSizeBytes, expiresAt: data.expiresAt, uploadedParts: data.uploadedParts,
        scanStatus: "pending", attachable: false
      } }, 201);
    } catch (error) {
      if (multipart) await multipart.abort().catch(() => undefined);
      const mapped = mappedError(error);
      if (mapped) return respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status);
      return respond(context, { error: { code: "UPLOAD_CREATE_FAILED", message: "The Listing media upload could not be created." } }, 503);
    }
  });

  routes.get("/developers/:developerId/apps/:appId/listing-media-uploads", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId");
    if (![developerId, appId].every((value) => uuid.safeParse(value).success)) return respond(context, { error: { code: "NOT_FOUND", message: "The app was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-upload-list");
    if (rate) return rate;
    try { return respond(context, { data: await dependencies.media.listUploadSessions({ developerId, appId, actorCanonicalUserId: currentActor.canonicalUserId }) }); }
    catch (error) { const mapped = mappedError(error); return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status) : respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "Listing media upload history could not be loaded." } }, 500); }
  });

  routes.get("/developers/:developerId/apps/:appId/listing-media-uploads/:uploadId", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId"), uploadId = context.req.param("uploadId");
    if (![developerId, appId, uploadId].every((value) => uuid.safeParse(value).success)) return respond(context, { error: { code: "NOT_FOUND", message: "The upload session was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-upload-read");
    if (rate) return rate;
    try {
      const data = await dependencies.media.getUploadSession({ developerId, appId, uploadId, actorCanonicalUserId: currentActor.canonicalUserId });
      return respond(context, { data: { id: data.id, objectVersionId: data.objectVersionId, status: data.status,
        expectedSizeBytes: data.expectedSizeBytes, expectedPartCount: data.expectedPartCount, partSizeBytes: data.partSizeBytes,
        expiresAt: data.expiresAt, uploadedParts: data.uploadedParts, declaredMime: data.declaredMime,
        scanStatus: data.status === "uploaded_quarantined" ? "pending" : "not_started", attachable: false } });
    } catch (error) { const mapped = mappedError(error); return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status) : respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "Listing media upload status could not be loaded." } }, 500); }
  });

  routes.put("/developers/:developerId/apps/:appId/listing-media-uploads/:uploadId/parts/:partNumber", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId"), uploadId = context.req.param("uploadId");
    const partNumber = Number(context.req.param("partNumber"));
    if (![developerId, appId, uploadId].every((value) => uuid.safeParse(value).success) || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 64) return respond(context, { error: { code: "NOT_FOUND", message: "The upload part was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-upload-part");
    if (rate) return rate;
    const bucket = dependencies.quarantineBucket;
    if (!bucket) return unavailable(context);
    try {
      const session = await dependencies.media.getUploadSession({ developerId, appId, uploadId, actorCanonicalUserId: currentActor.canonicalUserId });
      if (session.status !== "uploading" || !session.r2UploadId || session.expiresAt.getTime() <= Date.now() || partNumber > session.expectedPartCount) return respond(context, { error: { code: "UPLOAD_NOT_ACTIVE", message: "The upload session is not accepting parts." } }, 409);
      const bytes = await context.req.arrayBuffer();
      const expectedSize = partNumber === session.expectedPartCount ? session.expectedSizeBytes - (session.expectedPartCount - 1) * PART_SIZE_BYTES : PART_SIZE_BYTES;
      if (bytes.byteLength !== expectedSize) return respond(context, { error: { code: "PART_SIZE_INVALID", message: "The part size does not match the upload session." } }, 400);
      const part = await bucket.resumeMultipartUpload(session.objectKey, session.r2UploadId).uploadPart(partNumber, bytes);
      const data = await dependencies.media.recordUploadPart({ uploadId, actorCanonicalUserId: currentActor.canonicalUserId, partNumber, etag: part.etag, sizeBytes: bytes.byteLength });
      return respond(context, { data });
    } catch (error) { const mapped = mappedError(error); return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status) : respond(context, { error: { code: "UPLOAD_PART_FAILED", message: "The Listing media part could not be uploaded." } }, 503); }
  });

  routes.post("/developers/:developerId/apps/:appId/listing-media-uploads/:uploadId/complete", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId"), uploadId = context.req.param("uploadId");
    if (![developerId, appId, uploadId].every((value) => uuid.safeParse(value).success)) return respond(context, { error: { code: "NOT_FOUND", message: "The upload session was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-upload-complete");
    if (rate) return rate;
    const bucket = dependencies.quarantineBucket;
    if (!bucket) return unavailable(context);
    try {
      const session = await dependencies.media.getUploadSession({ developerId, appId, uploadId, actorCanonicalUserId: currentActor.canonicalUserId });
      if (session.status === "uploaded_quarantined") return respond(context, { data: { id: session.id, status: session.status, scanStatus: "pending", attachable: false } });
      if (session.status !== "uploading" || session.expiresAt.getTime() <= Date.now()) return respond(context, { error: { code: "UPLOAD_NOT_ACTIVE", message: "The upload session is not active." } }, 409);
      if (session.uploadedParts.length !== session.expectedPartCount) return respond(context, { error: { code: "UPLOAD_PARTS_INCOMPLETE", message: "All upload parts must be present before completion." } }, 409);
      const parts: R2UploadedPart[] = session.uploadedParts.map((part) => ({ partNumber: part.partNumber, etag: part.etag }));
      const existingHead = await bucket.head(session.objectKey);
      const alreadyCompleted = existingHead?.size === session.expectedSizeBytes &&
        existingHead.customMetadata?.developerId === developerId &&
        existingHead.customMetadata?.appId === appId &&
        existingHead.customMetadata?.objectVersionId === session.objectVersionId;
      if (!alreadyCompleted && !session.r2UploadId) return respond(context, { error: { code: "UPLOAD_NOT_ACTIVE", message: "The multipart upload is no longer available." } }, 409);
      const completed = alreadyCompleted
        ? { etag: existingHead.etag }
        : await bucket.resumeMultipartUpload(session.objectKey, session.r2UploadId as string).complete(parts);
      const head = await bucket.head(session.objectKey);
      if (!head || head.size !== session.expectedSizeBytes || head.etag !== completed.etag ||
          head.customMetadata?.developerId !== developerId || head.customMetadata?.appId !== appId ||
          head.customMetadata?.objectVersionId !== session.objectVersionId ||
          head.customMetadata?.uploadId !== session.id || head.customMetadata?.uploadedBy !== currentActor.canonicalUserId) {
        await bucket.delete(session.objectKey).catch(() => undefined);
        await dependencies.media.abortUpload({ uploadId, developerId, actorCanonicalUserId: currentActor.canonicalUserId }).catch(() => undefined);
        return respond(context, { error: { code: "OBJECT_VERIFICATION_FAILED", message: "The uploaded object did not match its private quarantine session." } }, 409);
      }
      // Inspect only a bounded prefix at intake. Full decoding, digest evidence and scanning
      // remain the trusted scanner pipeline's responsibility; this never marks media clean.
      const signatureObject = await bucket.get(session.objectKey, { range: { offset: 0, length: 16 } });
      const signatureBytes = signatureObject ? new Uint8Array(await signatureObject.arrayBuffer()) : new Uint8Array();
      const detectedMime = detectListingMediaMime(signatureBytes);
      if (!detectedMime || detectedMime !== session.declaredMime) {
        await bucket.delete(session.objectKey).catch(() => undefined);
        await dependencies.media.abortUpload({ uploadId, developerId, actorCanonicalUserId: currentActor.canonicalUserId }).catch(() => undefined);
        return respond(context, { error: { code: "MEDIA_SIGNATURE_INVALID", message: "The uploaded bytes do not match a supported declared media format." } }, 415);
      }
      const data = await dependencies.media.completeUpload({ uploadId, actorCanonicalUserId: currentActor.canonicalUserId, objectEtag: head.etag, uploadedSizeBytes: head.size });
      return respond(context, { data: { ...data, scanStatus: "pending", attachable: false } });
    } catch (error) { const mapped = mappedError(error); return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status) : respond(context, { error: { code: "UPLOAD_COMPLETE_FAILED", message: "The Listing media upload could not be completed." } }, 503); }
  });

  routes.post("/developers/:developerId/apps/:appId/listing-media-uploads/:uploadId/abort", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId"), uploadId = context.req.param("uploadId");
    if (![developerId, appId, uploadId].every((value) => uuid.safeParse(value).success)) return respond(context, { error: { code: "NOT_FOUND", message: "The upload session was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-upload-abort");
    if (rate) return rate;
    const bucket = dependencies.quarantineBucket;
    if (!bucket) return unavailable(context);
    try {
      const session = await dependencies.media.getUploadSession({ developerId, appId, uploadId, actorCanonicalUserId: currentActor.canonicalUserId });
      if (session.status === "uploading" && session.r2UploadId) await bucket.resumeMultipartUpload(session.objectKey, session.r2UploadId).abort().catch(() => undefined);
      const data = await dependencies.media.abortUpload({ uploadId, developerId, actorCanonicalUserId: currentActor.canonicalUserId });
      return respond(context, { data });
    } catch (error) { const mapped = mappedError(error); return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status) : respond(context, { error: { code: "UPLOAD_ABORT_FAILED", message: "The Listing media upload could not be aborted." } }, 503); }
  });


  routes.get("/developers/:developerId/apps/:appId/revisions/:revisionId/media", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId"), revisionId = context.req.param("revisionId");
    if (![developerId, appId, revisionId].every((value) => uuid.safeParse(value).success)) return respond(context, { error: { code: "NOT_FOUND", message: "The draft Listing revision was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-revision-read");
    if (rate) return rate;
    try {
      return respond(context, { data: await dependencies.media.listRevisionMedia({ developerId, appId, revisionId, actorCanonicalUserId: currentActor.canonicalUserId }) });
    } catch (error) {
      const mapped = mappedError(error);
      return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status)
        : respond(context, { error: { code: "INTERNAL_SERVER_ERROR", message: "Listing revision media could not be loaded." } }, 500);
    }
  });

  routes.post("/developers/:developerId/apps/:appId/revisions/:revisionId/media", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId"), revisionId = context.req.param("revisionId");
    if (![developerId, appId, revisionId].every((value) => uuid.safeParse(value).success)) return respond(context, { error: { code: "NOT_FOUND", message: "The draft Listing revision was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-attach");
    if (rate) return rate;
    const parsed = attachSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "Media attachment metadata is invalid." } }, 400);
    try {
      const data = await dependencies.media.attachMedia({ developerId, appId, revisionId, actorCanonicalUserId: currentActor.canonicalUserId, ...parsed.data });
      return respond(context, { data }, 201);
    } catch (error) {
      const mapped = mappedError(error);
      return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status)
        : respond(context, { error: { code: "MEDIA_ATTACH_FAILED", message: "The media object could not be attached." } }, 503);
    }
  });

  routes.patch("/developers/:developerId/apps/:appId/revisions/:revisionId/media/order", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId"), revisionId = context.req.param("revisionId");
    if (![developerId, appId, revisionId].every((value) => uuid.safeParse(value).success)) return respond(context, { error: { code: "NOT_FOUND", message: "The draft Listing revision was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-reorder");
    if (rate) return rate;
    const parsed = reorderSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success || new Set(parsed.data?.mediaIds ?? []).size !== parsed.data?.mediaIds.length) return respond(context, { error: { code: "INVALID_INPUT", message: "The media order must contain unique media IDs." } }, 400);
    try {
      return respond(context, { data: await dependencies.media.reorderMedia({ developerId, appId, revisionId, mediaIds: parsed.data.mediaIds, actorCanonicalUserId: currentActor.canonicalUserId }) });
    } catch (error) {
      const mapped = mappedError(error);
      return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status)
        : respond(context, { error: { code: "MEDIA_REORDER_FAILED", message: "Listing media order could not be saved." } }, 503);
    }
  });

  routes.patch("/developers/:developerId/apps/:appId/revisions/:revisionId/media/:mediaId", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId"), revisionId = context.req.param("revisionId"), mediaId = context.req.param("mediaId");
    if (![developerId, appId, revisionId, mediaId].every((value) => uuid.safeParse(value).success)) return respond(context, { error: { code: "NOT_FOUND", message: "The Listing media item was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-replace");
    if (rate) return rate;
    const parsed = replaceSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return respond(context, { error: { code: "INVALID_INPUT", message: "Replacement media metadata is invalid." } }, 400);
    try {
      return respond(context, { data: await dependencies.media.replaceMedia({ developerId, appId, revisionId, mediaId, actorCanonicalUserId: currentActor.canonicalUserId, ...parsed.data }) });
    } catch (error) {
      const mapped = mappedError(error);
      return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status)
        : respond(context, { error: { code: "MEDIA_REPLACE_FAILED", message: "The Listing media item could not be replaced." } }, 503);
    }
  });

  routes.delete("/developers/:developerId/apps/:appId/revisions/:revisionId/media/:mediaId", async (context) => {
    const developerId = context.req.param("developerId"), appId = context.req.param("appId"), revisionId = context.req.param("revisionId"), mediaId = context.req.param("mediaId");
    if (![developerId, appId, revisionId, mediaId].every((value) => uuid.safeParse(value).success)) return respond(context, { error: { code: "NOT_FOUND", message: "The Listing media item was not found." } }, 404);
    const currentActor = await actor(context, dependencies);
    if (!currentActor) return respond(context, { error: { code: "UNAUTHORIZED", message: "A valid BrightGlobe session is required." } }, 401);
    const rate = await limited(context, dependencies, currentActor.canonicalUserId, developerId, "listing-media-remove");
    if (rate) return rate;
    try {
      return respond(context, { data: await dependencies.media.removeMedia({ developerId, appId, revisionId, mediaId, actorCanonicalUserId: currentActor.canonicalUserId }) });
    } catch (error) {
      const mapped = mappedError(error);
      return mapped ? respond(context, { error: { code: mapped.code, message: mapped.message } }, mapped.status)
        : respond(context, { error: { code: "MEDIA_REMOVE_FAILED", message: "The Listing media item could not be removed." } }, 503);
    }
  });

  return routes;
}
