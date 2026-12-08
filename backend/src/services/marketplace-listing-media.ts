import { and, asc, desc, eq, gt, inArray, like } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  apps, appListingRevisions, appListingRevisionMedia, auditEvents, developerMemberships, developers, domainOutbox,
  listingMediaObjectVersions, listingMediaScanEvidence, listingMediaUploadParts, listingMediaUploadSessions
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";

const PART_SIZE_BYTES = 8 * 1024 * 1024;
const MAX_SIZE_BYTES = 500 * 1024 * 1024;
const MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "video/mp4", "video/webm"] as const;
const UPLOAD_ROLES = ["owner", "admin", "release_manager"] as const;

export class MarketplaceListingMediaError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT" | "MEDIA_NOT_READY", message: string) {
    super(message);
    this.name = "MarketplaceListingMediaError";
  }
}

function audit(input: { id: string; actorId: string; action: string; targetId: string; now: Date; metadata?: Record<string, unknown>; targetType?: string }) {
  return {
    id: input.id, actorCanonicalUserId: input.actorId, actorType: "user" as const,
    action: input.action, targetType: input.targetType ?? "listing_media_upload_session", targetId: input.targetId,
    correlationId: crypto.randomUUID(), metadata: input.metadata ?? {}, createdAt: input.now
  };
}

function translateDatabaseError(error: unknown): never {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
    const candidate = current as { code?: unknown; cause?: unknown };
    if (candidate.code === "23505") throw new MarketplaceListingMediaError("CONFLICT", "The upload session or part already exists.");
    if (candidate.code === "23514" || candidate.code === "42501") throw new MarketplaceListingMediaError("CONFLICT", "The Listing media upload transition was rejected by its lifecycle guard.");
    current = candidate.cause;
  }
  throw error;
}

async function requireUploadRole(db: Pick<Database, "select">, developerId: string, actorCanonicalUserId: string) {
  const [membership] = await db.select({ role: developerMemberships.role, status: developerMemberships.status })
    .from(developerMemberships).where(and(
      eq(developerMemberships.developerId, developerId),
      eq(developerMemberships.canonicalUserId, actorCanonicalUserId)
    )).limit(1);
  if (!membership || membership.status !== "active" || !UPLOAD_ROLES.includes(membership.role as typeof UPLOAD_ROLES[number])) {
    throw new MarketplaceListingMediaError("NOT_FOUND", "The publisher organization or app was not found.");
  }
  return membership.role;
}

function appObjectPrefix(developerId: string, appId: string) {
  return `quarantine/listing-media/${developerId}/${appId}/`;
}

export async function createMarketplaceListingMediaUploadSession(db: Database, input: {
  id: string; objectVersionId: string; developerId: string; appId: string; actorCanonicalUserId: string;
  idempotencyKey: string; bucketName: string; objectKey: string; r2UploadId: string;
  declaredMime: string; expectedSizeBytes: number; expectedPartCount: number; expiresAt: Date; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!MIME_TYPES.includes(input.declaredMime as typeof MIME_TYPES[number]) ||
      !Number.isSafeInteger(input.expectedSizeBytes) || input.expectedSizeBytes < 1 || input.expectedSizeBytes > MAX_SIZE_BYTES ||
      input.expectedPartCount !== Math.ceil(input.expectedSizeBytes / PART_SIZE_BYTES) ||
      input.expectedPartCount < 1 || input.expectedPartCount > 64 ||
      !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey) ||
      !input.bucketName.trim() || !input.r2UploadId ||
      !input.objectKey.startsWith(appObjectPrefix(input.developerId, input.appId))) {
    throw new MarketplaceListingMediaError("INVALID_INPUT", "Listing media upload metadata is invalid.");
  }
  return db.transaction(async (tx) => {
    await requireUploadRole(tx, input.developerId, input.actorCanonicalUserId);
    const [app] = await tx.select({
      id: apps.id, developerStatus: developers.status, verificationStatus: developers.verificationStatus
    }).from(apps).innerJoin(developers, eq(apps.developerId, developers.id))
      .where(and(eq(apps.id, input.appId), eq(apps.developerId, input.developerId), eq(apps.status, "draft")))
      .for("update").limit(1);
    if (!app) throw new MarketplaceListingMediaError("NOT_FOUND", "The app was not found.");
    if (app.developerStatus !== "active" || app.verificationStatus !== "verified") {
      throw new MarketplaceListingMediaError("FORBIDDEN", "Publisher verification is required before uploading Listing media.");
    }
    const [existing] = await tx.select({
      id: listingMediaUploadSessions.id, objectVersionId: listingMediaUploadSessions.objectVersionId,
      developerId: listingMediaUploadSessions.developerId, uploadedByCanonicalUserId: listingMediaUploadSessions.uploadedByCanonicalUserId,
      idempotencyKey: listingMediaUploadSessions.idempotencyKey, r2UploadId: listingMediaUploadSessions.r2UploadId,
      expectedSizeBytes: listingMediaUploadSessions.expectedSizeBytes, expectedPartCount: listingMediaUploadSessions.expectedPartCount,
      partSizeBytes: listingMediaUploadSessions.partSizeBytes, status: listingMediaUploadSessions.status,
      expiresAt: listingMediaUploadSessions.expiresAt, completedAt: listingMediaUploadSessions.completedAt,
      objectKey: listingMediaObjectVersions.objectKey, declaredMime: listingMediaObjectVersions.declaredMime
    }).from(listingMediaUploadSessions).innerJoin(listingMediaObjectVersions, eq(listingMediaUploadSessions.objectVersionId, listingMediaObjectVersions.id))
      .where(and(eq(listingMediaUploadSessions.developerId, input.developerId),
        eq(listingMediaUploadSessions.uploadedByCanonicalUserId, input.actorCanonicalUserId),
        eq(listingMediaUploadSessions.idempotencyKey, input.idempotencyKey))).limit(1);
    if (existing) {
      if (existing.expectedSizeBytes !== input.expectedSizeBytes || existing.declaredMime !== input.declaredMime ||
          !existing.objectKey.startsWith(appObjectPrefix(input.developerId, input.appId))) {
        throw new MarketplaceListingMediaError("CONFLICT", "The idempotency key was already used with different upload metadata.");
      }
      const uploadedParts = await tx.select({
        partNumber: listingMediaUploadParts.partNumber, etag: listingMediaUploadParts.etag,
        sizeBytes: listingMediaUploadParts.sizeBytes
      }).from(listingMediaUploadParts).where(eq(listingMediaUploadParts.uploadSessionId, existing.id))
        .orderBy(asc(listingMediaUploadParts.partNumber));
      return { ...existing, uploadedParts, idempotentReplay: true };
    }
    await tx.insert(listingMediaObjectVersions).values({
      id: input.objectVersionId, developerId: input.developerId,
      uploadedByCanonicalUserId: input.actorCanonicalUserId, storageProvider: "r2",
      bucketName: input.bucketName, objectKey: input.objectKey, declaredMime: input.declaredMime,
      expectedSizeBytes: input.expectedSizeBytes, status: "uploading", createdAt: now, updatedAt: now
    });
    const [session] = await tx.insert(listingMediaUploadSessions).values({
      id: input.id, objectVersionId: input.objectVersionId, developerId: input.developerId,
      uploadedByCanonicalUserId: input.actorCanonicalUserId, idempotencyKey: input.idempotencyKey,
      r2UploadId: input.r2UploadId, expectedSizeBytes: input.expectedSizeBytes,
      partSizeBytes: PART_SIZE_BYTES, expectedPartCount: input.expectedPartCount,
      status: "uploading", expiresAt: input.expiresAt, createdAt: now, updatedAt: now
    }).returning({
      id: listingMediaUploadSessions.id, objectVersionId: listingMediaUploadSessions.objectVersionId,
      status: listingMediaUploadSessions.status, expectedSizeBytes: listingMediaUploadSessions.expectedSizeBytes,
      expectedPartCount: listingMediaUploadSessions.expectedPartCount, partSizeBytes: listingMediaUploadSessions.partSizeBytes,
      expiresAt: listingMediaUploadSessions.expiresAt
    });
    if (!session) throw new Error("Listing media upload session creation returned no row.");
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "listing_media.upload.started", targetId: input.id, now,
      metadata: { appId: input.appId, developerId: input.developerId, expectedSizeBytes: input.expectedSizeBytes, declaredMime: input.declaredMime }
    }));
    return { ...session, objectKey: input.objectKey, r2UploadId: input.r2UploadId, uploadedParts: [], idempotentReplay: false };
  }).catch(translateDatabaseError);
}

export async function listMarketplaceListingMediaUploadSessions(db: Database, input: {
  developerId: string; appId: string; actorCanonicalUserId: string;
}) {
  await requireUploadRole(db, input.developerId, input.actorCanonicalUserId);
  const rows = await db.select({
    id: listingMediaUploadSessions.id, objectVersionId: listingMediaUploadSessions.objectVersionId,
    status: listingMediaUploadSessions.status, expectedSizeBytes: listingMediaUploadSessions.expectedSizeBytes,
    expectedPartCount: listingMediaUploadSessions.expectedPartCount, partSizeBytes: listingMediaUploadSessions.partSizeBytes,
    expiresAt: listingMediaUploadSessions.expiresAt, completedAt: listingMediaUploadSessions.completedAt,
    declaredMime: listingMediaObjectVersions.declaredMime, objectKey: listingMediaObjectVersions.objectKey,
    objectStatus: listingMediaObjectVersions.status, detectedMime: listingMediaObjectVersions.detectedMime,
    sha256: listingMediaObjectVersions.sha256, createdAt: listingMediaUploadSessions.createdAt
  }).from(listingMediaUploadSessions).innerJoin(listingMediaObjectVersions, eq(listingMediaUploadSessions.objectVersionId, listingMediaObjectVersions.id))
    .where(and(eq(listingMediaUploadSessions.developerId, input.developerId),
      eq(listingMediaUploadSessions.uploadedByCanonicalUserId, input.actorCanonicalUserId),
      like(listingMediaObjectVersions.objectKey, appObjectPrefix(input.developerId, input.appId) + "%")))
    .orderBy(desc(listingMediaUploadSessions.createdAt)).limit(100);
  const objectIds = rows.map((row) => row.objectVersionId);
  const evidence = objectIds.length ? await db.select({
    objectVersionId: listingMediaScanEvidence.objectVersionId,
    objectSha256: listingMediaScanEvidence.objectSha256,
    detectedMime: listingMediaScanEvidence.detectedMime
  }).from(listingMediaScanEvidence).where(and(
    inArray(listingMediaScanEvidence.objectVersionId, objectIds),
    eq(listingMediaScanEvidence.scanStatus, "clean"),
    gt(listingMediaScanEvidence.validUntil, new Date())
  )).orderBy(desc(listingMediaScanEvidence.scannedAt)) : [];
  return rows.map(({ objectKey: _objectKey, sha256, ...row }) => {
    const hasEvidence = evidence.some((item) => item.objectVersionId === row.objectVersionId &&
      item.objectSha256 === sha256 && item.detectedMime === row.detectedMime);
    return {
      ...row, scanStatus: hasEvidence ? "clean" : row.objectStatus === "rejected" ? "rejected" : "pending",
      attachable: row.objectStatus === "clean" && hasEvidence
    };
  });
}

export async function getMarketplaceListingMediaUploadSession(db: Database, input: {
  developerId: string; appId: string; uploadId: string; actorCanonicalUserId: string;
}) {
  await requireUploadRole(db, input.developerId, input.actorCanonicalUserId);
  const [row] = await db.select({
    id: listingMediaUploadSessions.id, objectVersionId: listingMediaUploadSessions.objectVersionId,
    developerId: listingMediaUploadSessions.developerId, uploadedByCanonicalUserId: listingMediaUploadSessions.uploadedByCanonicalUserId,
    r2UploadId: listingMediaUploadSessions.r2UploadId, status: listingMediaUploadSessions.status,
    expectedSizeBytes: listingMediaUploadSessions.expectedSizeBytes, expectedPartCount: listingMediaUploadSessions.expectedPartCount,
    partSizeBytes: listingMediaUploadSessions.partSizeBytes, expiresAt: listingMediaUploadSessions.expiresAt,
    completedAt: listingMediaUploadSessions.completedAt, objectKey: listingMediaObjectVersions.objectKey,
    bucketName: listingMediaObjectVersions.bucketName, declaredMime: listingMediaObjectVersions.declaredMime,
    objectEtag: listingMediaObjectVersions.objectEtag, sizeBytes: listingMediaObjectVersions.sizeBytes
  }).from(listingMediaUploadSessions).innerJoin(listingMediaObjectVersions, eq(listingMediaUploadSessions.objectVersionId, listingMediaObjectVersions.id))
    .where(and(eq(listingMediaUploadSessions.id, input.uploadId), eq(listingMediaUploadSessions.developerId, input.developerId),
      like(listingMediaObjectVersions.objectKey, appObjectPrefix(input.developerId, input.appId) + "%"))).limit(1);
  if (!row || (row.uploadedByCanonicalUserId !== input.actorCanonicalUserId)) {
    throw new MarketplaceListingMediaError("NOT_FOUND", "The Listing media upload session was not found.");
  }
  const uploadedParts = await db.select({
    partNumber: listingMediaUploadParts.partNumber, etag: listingMediaUploadParts.etag,
    sizeBytes: listingMediaUploadParts.sizeBytes
  }).from(listingMediaUploadParts).where(eq(listingMediaUploadParts.uploadSessionId, input.uploadId))
    .orderBy(asc(listingMediaUploadParts.partNumber));
  return { ...row, uploadedParts };
}

export async function recordMarketplaceListingMediaUploadPart(db: Database, input: {
  uploadId: string; actorCanonicalUserId: string; partNumber: number; etag: string; sizeBytes: number; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!Number.isInteger(input.partNumber) || input.partNumber < 1 || input.partNumber > 64 ||
      !input.etag.trim() || input.etag.length > 255 || !Number.isSafeInteger(input.sizeBytes) ||
      input.sizeBytes < 1 || input.sizeBytes > PART_SIZE_BYTES) {
    throw new MarketplaceListingMediaError("INVALID_INPUT", "The uploaded Listing media part receipt is invalid.");
  }
  return db.transaction(async (tx) => {
    const [session] = await tx.select().from(listingMediaUploadSessions)
      .where(eq(listingMediaUploadSessions.id, input.uploadId)).for("update").limit(1);
    if (!session || session.uploadedByCanonicalUserId !== input.actorCanonicalUserId) {
      throw new MarketplaceListingMediaError("NOT_FOUND", "The Listing media upload session was not found.");
    }
    const expectedSize = input.partNumber === session.expectedPartCount
      ? session.expectedSizeBytes - (session.expectedPartCount - 1) * PART_SIZE_BYTES : PART_SIZE_BYTES;
    if (session.status !== "uploading" || session.expiresAt.getTime() <= now.getTime() ||
        input.partNumber > session.expectedPartCount || input.sizeBytes !== expectedSize) {
      throw new MarketplaceListingMediaError("CONFLICT", "The upload session does not accept this part.");
    }
    const [existing] = await tx.select().from(listingMediaUploadParts).where(and(
      eq(listingMediaUploadParts.uploadSessionId, input.uploadId), eq(listingMediaUploadParts.partNumber, input.partNumber)
    )).limit(1);
    if (existing) {
      if (existing.etag !== input.etag || existing.sizeBytes !== input.sizeBytes) {
        throw new MarketplaceListingMediaError("CONFLICT", "The part number was already recorded with different content.");
      }
      return { partNumber: existing.partNumber, etag: existing.etag, sizeBytes: existing.sizeBytes, idempotentReplay: true };
    }
    await tx.insert(listingMediaUploadParts).values({
      uploadSessionId: input.uploadId, partNumber: input.partNumber,
      uploadedByCanonicalUserId: input.actorCanonicalUserId, etag: input.etag, sizeBytes: input.sizeBytes, createdAt: now
    });
    return { partNumber: input.partNumber, etag: input.etag, sizeBytes: input.sizeBytes, idempotentReplay: false };
  }).catch(translateDatabaseError);
}

export async function completeMarketplaceListingMediaUpload(db: Database, input: {
  uploadId: string; actorCanonicalUserId: string; objectEtag: string; uploadedSizeBytes: number; now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [session] = await tx.select().from(listingMediaUploadSessions)
      .where(eq(listingMediaUploadSessions.id, input.uploadId)).for("update").limit(1);
    if (!session || session.uploadedByCanonicalUserId !== input.actorCanonicalUserId) {
      throw new MarketplaceListingMediaError("NOT_FOUND", "The Listing media upload session was not found.");
    }
    if (session.status === "uploaded_quarantined") return { id: session.id, status: session.status, idempotentReplay: true };
    if (session.status !== "uploading" || session.expiresAt.getTime() <= now.getTime() ||
        !input.objectEtag.trim() || input.objectEtag.length > 255 || input.uploadedSizeBytes !== session.expectedSizeBytes) {
      throw new MarketplaceListingMediaError("CONFLICT", "The Listing media upload cannot be completed in its current state.");
    }
    const parts = await tx.select().from(listingMediaUploadParts)
      .where(eq(listingMediaUploadParts.uploadSessionId, input.uploadId))
      .orderBy(asc(listingMediaUploadParts.partNumber));
    if (parts.length !== session.expectedPartCount ||
        parts.some((part, index) => part.partNumber !== index + 1) ||
        parts.reduce((sum, part) => sum + part.sizeBytes, 0) !== session.expectedSizeBytes) {
      throw new MarketplaceListingMediaError("CONFLICT", "All upload parts must be present and match the declared object size.");
    }
    await tx.update(listingMediaObjectVersions).set({
      status: "quarantined", sizeBytes: input.uploadedSizeBytes, objectEtag: input.objectEtag, updatedAt: now
    }).where(eq(listingMediaObjectVersions.id, session.objectVersionId));
    await tx.update(listingMediaUploadSessions).set({
      status: "uploaded_quarantined", completedAt: now, updatedAt: now
    }).where(eq(listingMediaUploadSessions.id, input.uploadId));
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "listing_media.upload.quarantined", targetId: input.uploadId, now,
      metadata: { objectVersionId: session.objectVersionId, sizeBytes: input.uploadedSizeBytes }
    }));
    await tx.insert(domainOutbox).values({
      eventId: createUuidV7(now.getTime()), eventType: "listing_media.upload.quarantined.v1",
      schemaVersion: 1, aggregateType: "listing_media_upload_session", aggregateId: input.uploadId,
      aggregateVersion: 1,
      payload: { uploadSessionId: input.uploadId, objectVersionId: session.objectVersionId, sizeBytes: input.uploadedSizeBytes },
      invalidationTags: ["developer:" + session.developerId, "listing-media:" + session.objectVersionId],
      occurredAt: now, createdAt: now
    });
    return { id: session.id, status: "uploaded_quarantined", objectVersionId: session.objectVersionId, idempotentReplay: false };
  }).catch(translateDatabaseError);
}


const MEDIA_TYPES = ["icon", "screenshot", "banner", "video"] as const;

async function requireDraftListingRevision(db: Pick<Database, "select">, input: {
  developerId: string; appId: string; revisionId: string;
}, lock = false) {
  const selectRevision = () => db.select({
    id: appListingRevisions.id, status: appListingRevisions.status,
    appStatus: apps.status, developerStatus: developers.status,
    verificationStatus: developers.verificationStatus
  }).from(appListingRevisions).innerJoin(apps, eq(appListingRevisions.appId, apps.id))
    .innerJoin(developers, eq(apps.developerId, developers.id))
    .where(and(
      eq(appListingRevisions.id, input.revisionId),
      eq(appListingRevisions.appId, input.appId),
      eq(apps.developerId, input.developerId)
    )).limit(1);
  let [revision] = await selectRevision();
  if (!revision) throw new MarketplaceListingMediaError("NOT_FOUND", "The draft Listing revision was not found.");
  if (lock) {
    const [lockedRevision] = await db.select({ id: appListingRevisions.id }).from(appListingRevisions)
      .where(and(eq(appListingRevisions.id, revision.id), eq(appListingRevisions.appId, input.appId)))
      .for("update").limit(1);
    if (!lockedRevision) throw new MarketplaceListingMediaError("NOT_FOUND", "The draft Listing revision was not found.");
    [revision] = await selectRevision();
    if (!revision) throw new MarketplaceListingMediaError("NOT_FOUND", "The draft Listing revision was not found.");
  }
  if (revision.status !== "draft" || revision.appStatus !== "draft") {
    throw new MarketplaceListingMediaError("CONFLICT", "Listing media can only be changed on a draft revision.");
  }
  if (revision.developerStatus !== "active" || revision.verificationStatus !== "verified") {
    throw new MarketplaceListingMediaError("FORBIDDEN", "An active verified publisher is required to manage Listing media.");
  }
}

async function requireCleanListingMedia(db: Pick<Database, "select">, input: {
  developerId: string; objectVersionId: string; mediaType: typeof MEDIA_TYPES[number]; now: Date;
}) {
  const [object] = await db.select({
    id: listingMediaObjectVersions.id, status: listingMediaObjectVersions.status,
    detectedMime: listingMediaObjectVersions.detectedMime, sha256: listingMediaObjectVersions.sha256,
    sizeBytes: listingMediaObjectVersions.sizeBytes
  }).from(listingMediaObjectVersions).where(and(
    eq(listingMediaObjectVersions.id, input.objectVersionId),
    eq(listingMediaObjectVersions.developerId, input.developerId)
  )).limit(1);
  if (!object) throw new MarketplaceListingMediaError("NOT_FOUND", "The Listing media object was not found.");
  if (object.status !== "clean" || !object.sha256 || !object.detectedMime) {
    throw new MarketplaceListingMediaError("MEDIA_NOT_READY", "The media object has not passed trusted validation and scanning.");
  }
  const mimeMatches = input.mediaType === "video"
    ? object.detectedMime.startsWith("video/")
    : object.detectedMime.startsWith("image/");
  if (!mimeMatches) throw new MarketplaceListingMediaError("INVALID_INPUT", "The selected media slot does not match the detected file type.");
  const [evidence] = await db.select({ id: listingMediaScanEvidence.id })
    .from(listingMediaScanEvidence).where(and(
      eq(listingMediaScanEvidence.objectVersionId, object.id),
      eq(listingMediaScanEvidence.scanStatus, "clean"),
      eq(listingMediaScanEvidence.objectSha256, object.sha256),
      eq(listingMediaScanEvidence.detectedMime, object.detectedMime),
      gt(listingMediaScanEvidence.validUntil, input.now)
    )).orderBy(desc(listingMediaScanEvidence.scannedAt)).limit(1);
  if (!evidence) throw new MarketplaceListingMediaError("MEDIA_NOT_READY", "The media object has no current clean scan evidence.");
  return object;
}

export async function listMarketplaceListingRevisionMedia(db: Database, input: {
  developerId: string; appId: string; revisionId: string; actorCanonicalUserId: string; now?: Date;
}) {
  await requireUploadRole(db, input.developerId, input.actorCanonicalUserId);
  await requireDraftListingRevision(db, input);
  const rows = await db.select({
    id: appListingRevisionMedia.id, revisionId: appListingRevisionMedia.revisionId,
    mediaType: appListingRevisionMedia.mediaType, objectVersionId: appListingRevisionMedia.objectVersionId,
    altText: appListingRevisionMedia.altText, sortOrder: appListingRevisionMedia.sortOrder,
    createdAt: appListingRevisionMedia.createdAt, objectStatus: listingMediaObjectVersions.status,
    detectedMime: listingMediaObjectVersions.detectedMime, sizeBytes: listingMediaObjectVersions.sizeBytes,
    sha256: listingMediaObjectVersions.sha256
  }).from(appListingRevisionMedia)
    .innerJoin(listingMediaObjectVersions, eq(appListingRevisionMedia.objectVersionId, listingMediaObjectVersions.id))
    .where(eq(appListingRevisionMedia.revisionId, input.revisionId))
    .orderBy(asc(appListingRevisionMedia.sortOrder), asc(appListingRevisionMedia.createdAt));
  const objectIds = [...new Set(rows.map((row) => row.objectVersionId))];
  const now = input.now ?? new Date();
  const evidenceRows = objectIds.length ? await db.select({
    objectVersionId: listingMediaScanEvidence.objectVersionId,
    objectSha256: listingMediaScanEvidence.objectSha256,
    detectedMime: listingMediaScanEvidence.detectedMime
  }).from(listingMediaScanEvidence).where(and(
    inArray(listingMediaScanEvidence.objectVersionId, objectIds),
    eq(listingMediaScanEvidence.scanStatus, "clean"),
    gt(listingMediaScanEvidence.validUntil, now)
  )).orderBy(desc(listingMediaScanEvidence.scannedAt)) : [];
  return rows.map(({ sha256, ...row }) => {
    const evidence = evidenceRows.find((candidate) => candidate.objectVersionId === row.objectVersionId &&
      candidate.objectSha256 === sha256 && candidate.detectedMime === row.detectedMime);
    return { ...row, scanStatus: evidence ? "clean" : "pending", attachable: row.objectStatus === "clean" && Boolean(evidence) };
  });
}

export async function attachMarketplaceListingMedia(db: Database, input: {
  developerId: string; appId: string; revisionId: string; objectVersionId: string;
  actorCanonicalUserId: string; mediaType: string; altText: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!MEDIA_TYPES.includes(input.mediaType as typeof MEDIA_TYPES[number]) ||
      !input.altText.trim() || input.altText.trim().length > 240) {
    throw new MarketplaceListingMediaError("INVALID_INPUT", "Media type and alternative text are invalid.");
  }
  return db.transaction(async (tx) => {
    await requireUploadRole(tx, input.developerId, input.actorCanonicalUserId);
    await requireDraftListingRevision(tx, input, true);
    await requireCleanListingMedia(tx, {
      developerId: input.developerId, objectVersionId: input.objectVersionId,
      mediaType: input.mediaType as typeof MEDIA_TYPES[number], now
    });
    const [duplicate] = await tx.select({
      id: appListingRevisionMedia.id, mediaType: appListingRevisionMedia.mediaType,
      altText: appListingRevisionMedia.altText, sortOrder: appListingRevisionMedia.sortOrder
    }).from(appListingRevisionMedia).where(and(
      eq(appListingRevisionMedia.revisionId, input.revisionId),
      eq(appListingRevisionMedia.objectVersionId, input.objectVersionId)
    )).limit(1);
    if (duplicate) {
      if (duplicate.mediaType === input.mediaType && duplicate.altText === input.altText.trim()) {
        return { id: duplicate.id, revisionId: input.revisionId, objectVersionId: input.objectVersionId,
          mediaType: input.mediaType, altText: duplicate.altText, sortOrder: duplicate.sortOrder, idempotentReplay: true };
      }
      throw new MarketplaceListingMediaError("CONFLICT", "This media object is already attached to the revision with different metadata.");
    }
    const existing = await tx.select({ sortOrder: appListingRevisionMedia.sortOrder })
      .from(appListingRevisionMedia).where(eq(appListingRevisionMedia.revisionId, input.revisionId));
    const sortOrder = existing.reduce((max, row) => Math.max(max, row.sortOrder), -1) + 1;
    const id = createUuidV7(now.getTime());
    await tx.insert(appListingRevisionMedia).values({
      id, revisionId: input.revisionId, mediaType: input.mediaType,
      objectVersionId: input.objectVersionId, altText: input.altText.trim(), sortOrder, createdAt: now
    });
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "listing_media.attached", targetType: "app_listing_revision_media",
      targetId: id, now, metadata: { developerId: input.developerId, appId: input.appId, revisionId: input.revisionId, objectVersionId: input.objectVersionId, mediaType: input.mediaType, sortOrder }
    }));
    return { id, revisionId: input.revisionId, objectVersionId: input.objectVersionId, mediaType: input.mediaType, altText: input.altText.trim(), sortOrder, idempotentReplay: false };
  }).catch(translateDatabaseError);
}

export async function replaceMarketplaceListingMedia(db: Database, input: {
  developerId: string; appId: string; revisionId: string; mediaId: string;
  objectVersionId: string; actorCanonicalUserId: string; altText: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!input.altText.trim() || input.altText.trim().length > 240) {
    throw new MarketplaceListingMediaError("INVALID_INPUT", "Alternative text must contain 1–240 characters.");
  }
  return db.transaction(async (tx) => {
    await requireUploadRole(tx, input.developerId, input.actorCanonicalUserId);
    await requireDraftListingRevision(tx, input, true);
    const [existing] = await tx.select().from(appListingRevisionMedia).where(and(
      eq(appListingRevisionMedia.id, input.mediaId), eq(appListingRevisionMedia.revisionId, input.revisionId)
    )).for("update").limit(1);
    if (!existing) throw new MarketplaceListingMediaError("NOT_FOUND", "The Listing media item was not found.");
    if (existing.objectVersionId === input.objectVersionId && existing.altText === input.altText.trim()) {
      return { id: input.mediaId, objectVersionId: input.objectVersionId, altText: existing.altText, idempotentReplay: true };
    }
    await requireCleanListingMedia(tx, {
      developerId: input.developerId, objectVersionId: input.objectVersionId,
      mediaType: existing.mediaType as typeof MEDIA_TYPES[number], now
    });
    const [duplicate] = await tx.select({ id: appListingRevisionMedia.id }).from(appListingRevisionMedia)
      .where(and(eq(appListingRevisionMedia.revisionId, input.revisionId),
        eq(appListingRevisionMedia.objectVersionId, input.objectVersionId))).limit(1);
    if (duplicate && duplicate.id !== input.mediaId) throw new MarketplaceListingMediaError("CONFLICT", "This media object is already attached to the revision.");
    await tx.update(appListingRevisionMedia).set({
      objectVersionId: input.objectVersionId, altText: input.altText.trim()
    }).where(eq(appListingRevisionMedia.id, input.mediaId));
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "listing_media.replaced", targetType: "app_listing_revision_media",
      targetId: input.mediaId, now, metadata: { developerId: input.developerId, appId: input.appId, revisionId: input.revisionId, previousObjectVersionId: existing.objectVersionId, objectVersionId: input.objectVersionId }
    }));
    return { id: input.mediaId, objectVersionId: input.objectVersionId, altText: input.altText.trim(), idempotentReplay: false };
  }).catch(translateDatabaseError);
}

export async function removeMarketplaceListingMedia(db: Database, input: {
  developerId: string; appId: string; revisionId: string; mediaId: string;
  actorCanonicalUserId: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    await requireUploadRole(tx, input.developerId, input.actorCanonicalUserId);
    await requireDraftListingRevision(tx, input, true);
    const [existing] = await tx.select({ id: appListingRevisionMedia.id, objectVersionId: appListingRevisionMedia.objectVersionId })
      .from(appListingRevisionMedia).where(and(
        eq(appListingRevisionMedia.id, input.mediaId), eq(appListingRevisionMedia.revisionId, input.revisionId)
      )).for("update").limit(1);
    if (!existing) return { id: input.mediaId, removed: true, idempotentReplay: true };
    await tx.delete(appListingRevisionMedia).where(eq(appListingRevisionMedia.id, input.mediaId));
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "listing_media.removed", targetType: "app_listing_revision_media",
      targetId: input.mediaId, now, metadata: { developerId: input.developerId, appId: input.appId, revisionId: input.revisionId, objectVersionId: existing.objectVersionId }
    }));
    return { id: input.mediaId, removed: true, idempotentReplay: false };
  }).catch(translateDatabaseError);
}

export async function reorderMarketplaceListingMedia(db: Database, input: {
  developerId: string; appId: string; revisionId: string; mediaIds: string[];
  actorCanonicalUserId: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (input.mediaIds.length > 100 || new Set(input.mediaIds).size !== input.mediaIds.length ||
      input.mediaIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) {
    throw new MarketplaceListingMediaError("INVALID_INPUT", "The media order is invalid.");
  }
  return db.transaction(async (tx) => {
    await requireUploadRole(tx, input.developerId, input.actorCanonicalUserId);
    await requireDraftListingRevision(tx, input, true);
    const rows = await tx.select({ id: appListingRevisionMedia.id, sortOrder: appListingRevisionMedia.sortOrder })
      .from(appListingRevisionMedia).where(eq(appListingRevisionMedia.revisionId, input.revisionId))
      .orderBy(asc(appListingRevisionMedia.sortOrder)).for("update");
    if (rows.length !== input.mediaIds.length || rows.some((row) => !input.mediaIds.includes(row.id))) {
      throw new MarketplaceListingMediaError("CONFLICT", "The order must include every current media item exactly once.");
    }
    if (rows.every((row, index) => row.id === input.mediaIds[index])) {
      return { revisionId: input.revisionId, mediaIds: input.mediaIds, idempotentReplay: true };
    }
    for (const [sortOrder, id] of input.mediaIds.entries()) {
      await tx.update(appListingRevisionMedia).set({ sortOrder })
        .where(and(eq(appListingRevisionMedia.id, id), eq(appListingRevisionMedia.revisionId, input.revisionId)));
    }
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "listing_media.reordered", targetType: "app_listing_revision",
      targetId: input.revisionId, now, metadata: { developerId: input.developerId, appId: input.appId, mediaIds: input.mediaIds }
    }));
    return { revisionId: input.revisionId, mediaIds: input.mediaIds, idempotentReplay: false };
  }).catch(translateDatabaseError);
}

export async function abortMarketplaceListingMediaUpload(db: Database, input: {
  uploadId: string; developerId: string; actorCanonicalUserId: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [session] = await tx.select().from(listingMediaUploadSessions)
      .where(and(eq(listingMediaUploadSessions.id, input.uploadId), eq(listingMediaUploadSessions.developerId, input.developerId)))
      .for("update").limit(1);
    if (!session || session.uploadedByCanonicalUserId !== input.actorCanonicalUserId) {
      throw new MarketplaceListingMediaError("NOT_FOUND", "The Listing media upload session was not found.");
    }
    if (session.status === "aborted") return { id: session.id, status: session.status, idempotentReplay: true };
    if (session.status !== "uploading") throw new MarketplaceListingMediaError("CONFLICT", "Only an active Listing media upload can be aborted.");
    await tx.update(listingMediaObjectVersions).set({ status: "aborted", updatedAt: now })
      .where(eq(listingMediaObjectVersions.id, session.objectVersionId));
    await tx.update(listingMediaUploadSessions).set({ status: "aborted", updatedAt: now })
      .where(eq(listingMediaUploadSessions.id, input.uploadId));
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "listing_media.upload.aborted", targetId: input.uploadId, now
    }));
    return { id: session.id, status: "aborted", idempotentReplay: false };
  }).catch(translateDatabaseError);
}
