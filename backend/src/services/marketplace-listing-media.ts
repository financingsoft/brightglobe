import { and, asc, desc, eq, like } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  apps, auditEvents, developerMemberships, developers, domainOutbox,
  listingMediaObjectVersions, listingMediaUploadParts, listingMediaUploadSessions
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

function audit(input: { id: string; actorId: string; action: string; targetId: string; now: Date; metadata?: Record<string, unknown> }) {
  return {
    id: input.id, actorCanonicalUserId: input.actorId, actorType: "user" as const,
    action: input.action, targetType: "listing_media_upload_session", targetId: input.targetId,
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
    createdAt: listingMediaUploadSessions.createdAt
  }).from(listingMediaUploadSessions).innerJoin(listingMediaObjectVersions, eq(listingMediaUploadSessions.objectVersionId, listingMediaObjectVersions.id))
    .where(and(eq(listingMediaUploadSessions.developerId, input.developerId),
      eq(listingMediaUploadSessions.uploadedByCanonicalUserId, input.actorCanonicalUserId),
      like(listingMediaObjectVersions.objectKey, appObjectPrefix(input.developerId, input.appId) + "%")))
    .orderBy(desc(listingMediaUploadSessions.createdAt)).limit(100);
  return rows.map(({ objectKey: _objectKey, ...row }) => row);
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
