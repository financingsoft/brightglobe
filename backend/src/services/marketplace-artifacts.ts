import { and, asc, desc, eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appArtifactUploadParts, appArtifactUploadSessions, appVersions, apps, auditEvents, developerMemberships,
  storageObjectVersions,
  developers, domainOutbox
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";

export class MarketplaceArtifactError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT", message: string) {
    super(message);
    this.name = "MarketplaceArtifactError";
  }
}

const UPLOAD_ROLES = ["owner", "admin", "release_manager"] as const;

async function requireUploadRole(
  db: Pick<Database, "select">,
  developerId: string,
  actorCanonicalUserId: string
) {
  const [membership] = await db.select({ role: developerMemberships.role, status: developerMemberships.status })
    .from(developerMemberships)
    .where(and(
      eq(developerMemberships.developerId, developerId),
      eq(developerMemberships.canonicalUserId, actorCanonicalUserId)
    )).limit(1);
  if (!membership || membership.status !== "active" || !UPLOAD_ROLES.includes(membership.role as typeof UPLOAD_ROLES[number])) {
    throw new MarketplaceArtifactError("NOT_FOUND", "The publisher organization or app was not found.");
  }
  return membership.role;
}

function translateDatabaseError(error: unknown): never {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
    const candidate = current as { code?: unknown; cause?: unknown };
    if (candidate.code === "23505") {
      throw new MarketplaceArtifactError("CONFLICT", "The app version or upload session already exists.");
    }
    if (candidate.code === "23514") {
      throw new MarketplaceArtifactError("CONFLICT", "The requested artifact transition violates the upload lifecycle.");
    }
    current = candidate.cause;
  }
  throw error;
}

function audit(input: {
  id: string; actorId: string; action: string; targetId: string; targetType?: string; now: Date; metadata?: Record<string, unknown>;
}) {
  return {
    id: input.id,
    actorCanonicalUserId: input.actorId,
    actorType: "user" as const,
    action: input.action,
    targetType: input.targetType ?? "artifact_upload_session",
    targetId: input.targetId,
    correlationId: crypto.randomUUID(),
    metadata: input.metadata ?? {},
    createdAt: input.now
  };
}

const VERSION_READ_ROLES = [...UPLOAD_ROLES, "analyst", "support_readonly"];

async function requireVersionReadRole(db: Pick<Database, "select">, developerId: string, actorCanonicalUserId: string) {
  const [membership] = await db.select({ role: developerMemberships.role, status: developerMemberships.status })
    .from(developerMemberships)
    .where(and(
      eq(developerMemberships.developerId, developerId),
      eq(developerMemberships.canonicalUserId, actorCanonicalUserId)
    )).limit(1);
  if (!membership || membership.status !== "active" || !VERSION_READ_ROLES.includes(membership.role)) {
    throw new MarketplaceArtifactError("NOT_FOUND", "The publisher organization or app was not found.");
  }
  return membership.role;
}

export async function listMarketplaceAppVersions(db: Database, input: {
  developerId: string; appId: string; actorCanonicalUserId: string;
}) {
  await requireVersionReadRole(db, input.developerId, input.actorCanonicalUserId);
  const [app] = await db.select({ id: apps.id }).from(apps)
    .where(and(eq(apps.id, input.appId), eq(apps.developerId, input.developerId))).limit(1);
  if (!app) throw new MarketplaceArtifactError("NOT_FOUND", "The app was not found.");
  return db.select({
    id: appVersions.id, platform: appVersions.platform, versionName: appVersions.versionName,
    versionCode: appVersions.versionCode, packageIdentifier: appVersions.packageIdentifier, status: appVersions.status,
    createdAt: appVersions.createdAt, updatedAt: appVersions.updatedAt
  }).from(appVersions).where(eq(appVersions.appId, input.appId))
    .orderBy(desc(appVersions.createdAt), desc(appVersions.id)).limit(50);
}

export async function listMarketplaceArtifactUploadSessions(db: Database, input: {
  developerId: string; appId: string; appVersionId: string; actorCanonicalUserId: string;
}) {
  await requireVersionReadRole(db, input.developerId, input.actorCanonicalUserId);
  const [version] = await db.select({ id: appVersions.id }).from(appVersions)
    .innerJoin(apps, eq(appVersions.appId, apps.id))
    .where(and(
      eq(appVersions.id, input.appVersionId), eq(apps.id, input.appId), eq(apps.developerId, input.developerId)
    )).limit(1);
  if (!version) throw new MarketplaceArtifactError("NOT_FOUND", "The Android app version was not found.");
  return db.select({
    id: appArtifactUploadSessions.id, status: appArtifactUploadSessions.status,
    originalFileName: appArtifactUploadSessions.originalFileName,
    expectedSizeBytes: appArtifactUploadSessions.expectedSizeBytes,
    claimedSha256: appArtifactUploadSessions.claimedSha256,
    uploadedSizeBytes: appArtifactUploadSessions.uploadedSizeBytes,
    expiresAt: appArtifactUploadSessions.expiresAt,
    completedAt: appArtifactUploadSessions.completedAt,
    createdAt: appArtifactUploadSessions.createdAt
  }).from(appArtifactUploadSessions).where(and(
    eq(appArtifactUploadSessions.developerId, input.developerId),
    eq(appArtifactUploadSessions.appVersionId, input.appVersionId)
  )).orderBy(desc(appArtifactUploadSessions.createdAt)).limit(50);
}

export async function createMarketplaceAppVersion(db: Database, input: {
  developerId: string;
  appId: string;
  actorCanonicalUserId: string;
  versionName: string;
  packageIdentifier: string;
  versionCode: string;
  releaseNotes?: string | null;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const versionName = input.versionName.trim();
  const versionCode = input.versionCode.trim();
  const packageIdentifier = input.packageIdentifier.trim();
  if (!versionName || versionName.length > 80 || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageIdentifier) || !/^\d{1,10}$/.test(versionCode) ||
      Number(versionCode) < 1 || Number(versionCode) > 2_100_000_000 ||
      (input.releaseNotes?.length ?? 0) > 20_000) {
    throw new MarketplaceArtifactError("INVALID_INPUT", "Android version metadata is invalid.");
  }
  return db.transaction(async (tx) => {
    await requireUploadRole(tx, input.developerId, input.actorCanonicalUserId);
    const [app] = await tx.select({
      id: apps.id, status: apps.status, developerId: apps.developerId,
      developerStatus: developers.status, verificationStatus: developers.verificationStatus
    }).from(apps).innerJoin(developers, eq(apps.developerId, developers.id))
      .where(and(eq(apps.id, input.appId), eq(apps.developerId, input.developerId))).for("update").limit(1);
    if (!app || !["draft", "published"].includes(app.status)) {
      throw new MarketplaceArtifactError("NOT_FOUND", "The app was not found.");
    }
    if (app.developerStatus !== "active" || app.verificationStatus !== "verified") {
      throw new MarketplaceArtifactError("FORBIDDEN", "Publisher verification is required before uploading Android artifacts.");
    }
    const [existingPackage] = await tx.select({ packageIdentifier: appVersions.packageIdentifier })
      .from(appVersions).where(and(eq(appVersions.appId, input.appId), eq(appVersions.platform, "android"))).limit(1);
    if (existingPackage?.packageIdentifier && existingPackage.packageIdentifier !== packageIdentifier) {
      throw new MarketplaceArtifactError("CONFLICT", "The Android package identifier cannot change between app versions.");
    }
    const id = createUuidV7(now.getTime());
    const [version] = await tx.insert(appVersions).values({
      id, appId: input.appId, platform: "android", versionName, packageIdentifier, versionCode,
      releaseNotes: input.releaseNotes?.trim() || null, status: "draft",
      createdByCanonicalUserId: input.actorCanonicalUserId, createdAt: now, updatedAt: now
    }).returning({
      id: appVersions.id, appId: appVersions.appId, platform: appVersions.platform,
      versionName: appVersions.versionName, versionCode: appVersions.versionCode,
      packageIdentifier: appVersions.packageIdentifier, status: appVersions.status, createdAt: appVersions.createdAt
    });
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "app.version.created", targetType: "app_version", targetId: id, now,
      metadata: { appId: input.appId, developerId: input.developerId, platform: "android" }
    }));
    return version;
  }).catch(translateDatabaseError);
}

export async function createMarketplaceArtifactUploadSession(db: Database, input: {
  id: string; appId: string; appVersionId: string; developerId: string; actorCanonicalUserId: string; idempotencyKey: string;
  bucketName: string; objectKey: string; r2UploadId: string; storageObjectVersionId: string;
  originalFileName: string; declaredMime: string; expectedSizeBytes: number;
  claimedSha256?: string | null; partSizeBytes: number; expectedPartCount: number;
  expiresAt: Date; now?: Date;
}) {
  const now = input.now ?? new Date();
  const safeFileName = input.originalFileName.toLowerCase().endsWith(".apk") &&
    !input.originalFileName.includes("/") && !input.originalFileName.includes("\\") &&
    !Array.from(input.originalFileName).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
  if (input.declaredMime !== "application/vnd.android.package-archive" ||
      !Number.isSafeInteger(input.expectedSizeBytes) || input.expectedSizeBytes < 1 ||
      input.expectedSizeBytes > 2_147_483_648 ||
      (input.claimedSha256 != null && !/^[a-f0-9]{64}$/.test(input.claimedSha256)) ||
      input.partSizeBytes !== 8 * 1024 * 1024 ||
      input.expectedPartCount !== Math.ceil(input.expectedSizeBytes / input.partSizeBytes) ||
      input.expectedPartCount < 1 || input.expectedPartCount > 256 ||
      !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey) ||
      !input.objectKey.startsWith("quarantine/") || !input.r2UploadId ||
      !safeFileName) {
    throw new MarketplaceArtifactError("INVALID_INPUT", "Artifact upload metadata is invalid.");
  }
  return db.transaction(async (tx) => {
    await requireUploadRole(tx, input.developerId, input.actorCanonicalUserId);
    const [version] = await tx.select({
      id: appVersions.id, platform: appVersions.platform, status: appVersions.status,
      appId: appVersions.appId, developerStatus: developers.status,
      verificationStatus: developers.verificationStatus
    }).from(appVersions).innerJoin(apps, eq(appVersions.appId, apps.id))
      .innerJoin(developers, eq(apps.developerId, developers.id))
      .where(and(
        eq(appVersions.id, input.appVersionId),
        eq(apps.id, input.appId),
        eq(apps.developerId, input.developerId)
      )).for("update").limit(1);
    if (!version || version.platform !== "android" || version.status !== "draft") {
      throw new MarketplaceArtifactError("NOT_FOUND", "The Android app version was not found.");
    }
    if (version.developerStatus !== "active" || version.verificationStatus !== "verified") {
      throw new MarketplaceArtifactError("FORBIDDEN", "Publisher verification is required before uploading Android artifacts.");
    }
    const [existing] = await tx.select({
      id: appArtifactUploadSessions.id, appVersionId: appArtifactUploadSessions.appVersionId,
      status: appArtifactUploadSessions.status, expectedSizeBytes: appArtifactUploadSessions.expectedSizeBytes,
      claimedSha256: appArtifactUploadSessions.claimedSha256, originalFileName: appArtifactUploadSessions.originalFileName,
      expectedPartCount: appArtifactUploadSessions.expectedPartCount, partSizeBytes: appArtifactUploadSessions.partSizeBytes,
      expiresAt: appArtifactUploadSessions.expiresAt
    }).from(appArtifactUploadSessions).where(and(
      eq(appArtifactUploadSessions.developerId, input.developerId),
      eq(appArtifactUploadSessions.appVersionId, input.appVersionId),
      eq(appArtifactUploadSessions.uploadedByCanonicalUserId, input.actorCanonicalUserId),
      eq(appArtifactUploadSessions.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (existing) {
      if (existing.expectedSizeBytes !== input.expectedSizeBytes ||
          existing.claimedSha256 !== (input.claimedSha256 ?? null) ||
          existing.originalFileName !== input.originalFileName ||
          existing.expectedPartCount !== input.expectedPartCount) {
        throw new MarketplaceArtifactError("CONFLICT", "The idempotency key was already used with different upload metadata.");
      }
      if (!["uploading", "uploaded_quarantined"].includes(existing.status)) {
        throw new MarketplaceArtifactError("CONFLICT", "The previous upload session for this idempotency key is no longer resumable.");
      }
      const uploadedParts = await tx.select({
        partNumber: appArtifactUploadParts.partNumber, etag: appArtifactUploadParts.etag,
        sizeBytes: appArtifactUploadParts.sizeBytes
      }).from(appArtifactUploadParts)
        .where(eq(appArtifactUploadParts.uploadSessionId, existing.id))
        .orderBy(asc(appArtifactUploadParts.partNumber));
      return { ...existing, uploadedParts, idempotentReplay: true };
    }
    await tx.insert(storageObjectVersions).values({
      id: input.storageObjectVersionId, storageProvider: "r2", bucketName: input.bucketName,
      objectKey: input.objectKey, expectedSizeBytes: input.expectedSizeBytes,
      contentType: input.declaredMime, status: "uploading", createdAt: now, updatedAt: now
    });
    const [session] = await tx.insert(appArtifactUploadSessions).values({
      id: input.id, appVersionId: input.appVersionId, developerId: input.developerId,
      uploadedByCanonicalUserId: input.actorCanonicalUserId, idempotencyKey: input.idempotencyKey, objectKey: input.objectKey,
      r2UploadId: input.r2UploadId, storageObjectVersionId: input.storageObjectVersionId,
      originalFileName: input.originalFileName, declaredMime: input.declaredMime,
      expectedSizeBytes: input.expectedSizeBytes, claimedSha256: input.claimedSha256 ?? null,
      partSizeBytes: input.partSizeBytes, expectedPartCount: input.expectedPartCount,
      status: "uploading", expiresAt: input.expiresAt, createdAt: now, updatedAt: now
    }).returning({
      id: appArtifactUploadSessions.id, appVersionId: appArtifactUploadSessions.appVersionId,
      status: appArtifactUploadSessions.status, expectedSizeBytes: appArtifactUploadSessions.expectedSizeBytes,
      expectedPartCount: appArtifactUploadSessions.expectedPartCount, partSizeBytes: appArtifactUploadSessions.partSizeBytes,
      expiresAt: appArtifactUploadSessions.expiresAt
    });
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "artifact.upload.started", targetId: input.id, now,
      metadata: { appVersionId: input.appVersionId, developerId: input.developerId, expectedSizeBytes: input.expectedSizeBytes, expectedPartCount: input.expectedPartCount }
    }));
    return { ...session, uploadedParts: [], idempotentReplay: false };
  }).catch(translateDatabaseError);
}

export async function getMarketplaceArtifactUploadSession(db: Database, input: {
  developerId: string; appId: string; appVersionId: string; uploadId: string;
  actorCanonicalUserId: string; uploaderOnly?: boolean; now?: Date;
}) {
  const [row] = await db.select({
    id: appArtifactUploadSessions.id, appVersionId: appArtifactUploadSessions.appVersionId,
    developerId: appArtifactUploadSessions.developerId,
    uploadedByCanonicalUserId: appArtifactUploadSessions.uploadedByCanonicalUserId,
    objectKey: appArtifactUploadSessions.objectKey, r2UploadId: appArtifactUploadSessions.r2UploadId,
    storageObjectVersionId: appArtifactUploadSessions.storageObjectVersionId,
    expectedSizeBytes: appArtifactUploadSessions.expectedSizeBytes,
    claimedSha256: appArtifactUploadSessions.claimedSha256,
    partSizeBytes: appArtifactUploadSessions.partSizeBytes,
    expectedPartCount: appArtifactUploadSessions.expectedPartCount,
    status: appArtifactUploadSessions.status, expiresAt: appArtifactUploadSessions.expiresAt,
    objectEtag: appArtifactUploadSessions.objectEtag, uploadedSizeBytes: appArtifactUploadSessions.uploadedSizeBytes,
    completedAt: appArtifactUploadSessions.completedAt,
    appId: appVersions.appId
  }).from(appArtifactUploadSessions)
    .innerJoin(appVersions, eq(appArtifactUploadSessions.appVersionId, appVersions.id))
    .where(and(
      eq(appArtifactUploadSessions.id, input.uploadId),
      eq(appArtifactUploadSessions.developerId, input.developerId),
      eq(appArtifactUploadSessions.appVersionId, input.appVersionId),
      eq(appVersions.appId, input.appId)
    )).limit(1);
  if (!row) throw new MarketplaceArtifactError("NOT_FOUND", "The artifact upload session was not found.");
  const role = input.uploaderOnly
    ? await requireUploadRole(db, input.developerId, input.actorCanonicalUserId)
    : await requireVersionReadRole(db, input.developerId, input.actorCanonicalUserId);
  if (input.uploaderOnly && row.uploadedByCanonicalUserId !== input.actorCanonicalUserId) {
    throw new MarketplaceArtifactError("NOT_FOUND", "The artifact upload session was not found.");
  }
  if (!input.uploaderOnly && row.uploadedByCanonicalUserId !== input.actorCanonicalUserId && !["owner", "admin"].includes(role)) {
    throw new MarketplaceArtifactError("NOT_FOUND", "The artifact upload session was not found.");
  }
  if (row.status === "uploading" && row.expiresAt.getTime() <= (input.now ?? new Date()).getTime()) {
    const now = input.now ?? new Date();
    const expired = await db.transaction(async (tx) => {
      const [current] = await tx.select({
        id: appArtifactUploadSessions.id, status: appArtifactUploadSessions.status,
        expiresAt: appArtifactUploadSessions.expiresAt,
        storageObjectVersionId: appArtifactUploadSessions.storageObjectVersionId
      }).from(appArtifactUploadSessions)
        .where(eq(appArtifactUploadSessions.id, input.uploadId)).for("update").limit(1);
      if (!current || current.status !== "uploading" || current.expiresAt.getTime() > now.getTime()) return false;
      await tx.update(storageObjectVersions).set({ status: "expired", updatedAt: now })
        .where(eq(storageObjectVersions.id, current.storageObjectVersionId));
      await tx.update(appArtifactUploadSessions).set({ status: "expired", updatedAt: now })
        .where(and(eq(appArtifactUploadSessions.id, input.uploadId), eq(appArtifactUploadSessions.status, "uploading")));
      await tx.insert(auditEvents).values(audit({
        id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
        action: "artifact.upload.expired", targetId: input.uploadId, now
      }));
      return true;
    });
    if (expired) throw new MarketplaceArtifactError("CONFLICT", "The artifact upload session has expired.");
  }
  const [freshRow] = await db.select({
    id: appArtifactUploadSessions.id, appVersionId: appArtifactUploadSessions.appVersionId,
    developerId: appArtifactUploadSessions.developerId,
    uploadedByCanonicalUserId: appArtifactUploadSessions.uploadedByCanonicalUserId,
    objectKey: appArtifactUploadSessions.objectKey, r2UploadId: appArtifactUploadSessions.r2UploadId,
    storageObjectVersionId: appArtifactUploadSessions.storageObjectVersionId,
    expectedSizeBytes: appArtifactUploadSessions.expectedSizeBytes,
    claimedSha256: appArtifactUploadSessions.claimedSha256,
    partSizeBytes: appArtifactUploadSessions.partSizeBytes,
    expectedPartCount: appArtifactUploadSessions.expectedPartCount,
    status: appArtifactUploadSessions.status, expiresAt: appArtifactUploadSessions.expiresAt,
    objectEtag: appArtifactUploadSessions.objectEtag, uploadedSizeBytes: appArtifactUploadSessions.uploadedSizeBytes,
    completedAt: appArtifactUploadSessions.completedAt,
    appId: appVersions.appId
  }).from(appArtifactUploadSessions)
    .innerJoin(appVersions, eq(appArtifactUploadSessions.appVersionId, appVersions.id))
    .where(and(
      eq(appArtifactUploadSessions.id, input.uploadId),
      eq(appArtifactUploadSessions.developerId, input.developerId),
      eq(appArtifactUploadSessions.appVersionId, input.appVersionId),
      eq(appVersions.appId, input.appId)
    )).limit(1);
  if (!freshRow) throw new MarketplaceArtifactError("NOT_FOUND", "The artifact upload session was not found.");
  const uploadedParts = await db.select({
    partNumber: appArtifactUploadParts.partNumber, etag: appArtifactUploadParts.etag,
    sizeBytes: appArtifactUploadParts.sizeBytes
  }).from(appArtifactUploadParts)
    .where(eq(appArtifactUploadParts.uploadSessionId, input.uploadId))
    .orderBy(asc(appArtifactUploadParts.partNumber));
  return { ...freshRow, uploadedParts };
}

export async function recordMarketplaceArtifactUploadPart(db: Database, input: {
  uploadId: string; actorCanonicalUserId: string; partNumber: number; etag: string; sizeBytes: number; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!Number.isInteger(input.partNumber) || input.partNumber < 1 || input.partNumber > 256 ||
      !input.etag.trim() || input.etag.length > 255 || !Number.isSafeInteger(input.sizeBytes) ||
      input.sizeBytes < 1 || input.sizeBytes > 8 * 1024 * 1024) {
    throw new MarketplaceArtifactError("INVALID_INPUT", "The uploaded part receipt is invalid.");
  }
  return db.transaction(async (tx) => {
    const [session] = await tx.select().from(appArtifactUploadSessions)
      .where(eq(appArtifactUploadSessions.id, input.uploadId)).for("update").limit(1);
    if (!session || session.uploadedByCanonicalUserId !== input.actorCanonicalUserId) {
      throw new MarketplaceArtifactError("NOT_FOUND", "The artifact upload session was not found.");
    }
    if (session.status !== "uploading" || session.expiresAt.getTime() <= now.getTime() ||
        input.partNumber > session.expectedPartCount) {
      throw new MarketplaceArtifactError("CONFLICT", "The upload session does not accept additional parts.");
    }
    const expectedSize = input.partNumber < session.expectedPartCount
      ? session.partSizeBytes
      : session.expectedSizeBytes - session.partSizeBytes * (session.expectedPartCount - 1);
    if (input.sizeBytes !== expectedSize) {
      throw new MarketplaceArtifactError("INVALID_INPUT", "The part size does not match the upload session.");
    }
    const [part] = await tx.insert(appArtifactUploadParts).values({
      uploadSessionId: input.uploadId, partNumber: input.partNumber,
      uploadedByCanonicalUserId: input.actorCanonicalUserId,
      etag: input.etag, sizeBytes: input.sizeBytes, createdAt: now, updatedAt: now
    }).onConflictDoUpdate({
      target: [appArtifactUploadParts.uploadSessionId, appArtifactUploadParts.partNumber],
      set: { etag: input.etag, sizeBytes: input.sizeBytes, updatedAt: now }
    }).returning({
      partNumber: appArtifactUploadParts.partNumber, etag: appArtifactUploadParts.etag,
      sizeBytes: appArtifactUploadParts.sizeBytes
    });
    return part;
  }).catch(translateDatabaseError);
}

export async function completeMarketplaceArtifactUpload(db: Database, input: {
  uploadId: string; actorCanonicalUserId: string; objectEtag: string; uploadedSizeBytes: number; now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(appArtifactUploadSessions)
      .where(eq(appArtifactUploadSessions.id, input.uploadId)).for("update").limit(1);
    if (!current || current.uploadedByCanonicalUserId !== input.actorCanonicalUserId) {
      throw new MarketplaceArtifactError("NOT_FOUND", "The artifact upload session was not found.");
    }
    if (current.status === "uploaded_quarantined" && current.objectEtag === input.objectEtag &&
        current.uploadedSizeBytes === input.uploadedSizeBytes) {
      return { id: current.id, status: current.status, uploadedSizeBytes: current.uploadedSizeBytes, completedAt: current.completedAt, idempotentReplay: true };
    }
    if (current.status !== "uploading" || current.expiresAt.getTime() <= now.getTime() ||
        input.uploadedSizeBytes !== current.expectedSizeBytes || !input.objectEtag) {
      throw new MarketplaceArtifactError("CONFLICT", "The artifact upload cannot be completed in its current state.");
    }
    const recordedParts = await tx.select({
      partNumber: appArtifactUploadParts.partNumber, sizeBytes: appArtifactUploadParts.sizeBytes
    }).from(appArtifactUploadParts)
      .where(eq(appArtifactUploadParts.uploadSessionId, input.uploadId))
      .orderBy(asc(appArtifactUploadParts.partNumber));
    if (recordedParts.length !== current.expectedPartCount ||
        recordedParts.reduce((total, part) => total + part.sizeBytes, 0) !== current.expectedSizeBytes ||
        recordedParts.some((part, index) => part.partNumber !== index + 1)) {
      throw new MarketplaceArtifactError("CONFLICT", "All expected APK parts must be recorded before quarantine completion.");
    }
    await tx.update(storageObjectVersions).set({
      status: "quarantined", objectEtag: input.objectEtag,
      sizeBytes: input.uploadedSizeBytes, updatedAt: now
    }).where(eq(storageObjectVersions.id, current.storageObjectVersionId));
    const [updated] = await tx.update(appArtifactUploadSessions).set({
      status: "uploaded_quarantined", objectEtag: input.objectEtag,
      uploadedSizeBytes: input.uploadedSizeBytes, completedAt: now, updatedAt: now
    }).where(and(
      eq(appArtifactUploadSessions.id, input.uploadId),
      eq(appArtifactUploadSessions.status, "uploading")
    )).returning({
      id: appArtifactUploadSessions.id, appVersionId: appArtifactUploadSessions.appVersionId,
      developerId: appArtifactUploadSessions.developerId, storageObjectVersionId: appArtifactUploadSessions.storageObjectVersionId,
      claimedSha256: appArtifactUploadSessions.claimedSha256, expectedSizeBytes: appArtifactUploadSessions.expectedSizeBytes,
      status: appArtifactUploadSessions.status, uploadedSizeBytes: appArtifactUploadSessions.uploadedSizeBytes,
      completedAt: appArtifactUploadSessions.completedAt
    });
    if (!updated) throw new MarketplaceArtifactError("CONFLICT", "The artifact upload was completed by another request.");
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "artifact.upload.quarantined", targetId: input.uploadId, now,
      metadata: { appVersionId: updated.appVersionId, developerId: updated.developerId, sizeBytes: updated.uploadedSizeBytes }
    }));
    const [version] = await tx.select({ appId: appVersions.appId }).from(appVersions)
      .where(eq(appVersions.id, updated.appVersionId)).limit(1);
    if (!version) throw new MarketplaceArtifactError("NOT_FOUND", "The app version was not found.");
    await tx.insert(domainOutbox).values({
      eventId: createUuidV7(now.getTime()), eventType: "artifact.upload.quarantined.v1",
      schemaVersion: 1, aggregateType: "artifact_upload_session", aggregateId: input.uploadId,
      aggregateVersion: 1,
      payload: {
        uploadSessionId: input.uploadId, appVersionId: updated.appVersionId,
        developerId: updated.developerId, storageObjectVersionId: updated.storageObjectVersionId,
        claimedSha256: updated.claimedSha256, sizeBytes: updated.expectedSizeBytes
      },
      invalidationTags: ["app:" + version.appId, "developer:" + updated.developerId],
      occurredAt: now, createdAt: now
    });
    return { id: updated.id, status: updated.status, uploadedSizeBytes: updated.uploadedSizeBytes, completedAt: updated.completedAt, idempotentReplay: false };
  }).catch(translateDatabaseError);
}

export async function abortMarketplaceArtifactUpload(db: Database, input: {
  uploadId: string; developerId: string; actorCanonicalUserId: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(appArtifactUploadSessions)
      .where(and(eq(appArtifactUploadSessions.id, input.uploadId), eq(appArtifactUploadSessions.developerId, input.developerId))).for("update").limit(1);
    if (!current) throw new MarketplaceArtifactError("NOT_FOUND", "The artifact upload session was not found.");
    const role = await requireUploadRole(tx, input.developerId, input.actorCanonicalUserId);
    if (current.uploadedByCanonicalUserId !== input.actorCanonicalUserId && !["owner", "admin"].includes(role)) {
      throw new MarketplaceArtifactError("NOT_FOUND", "The artifact upload session was not found.");
    }
    if (current.status === "aborted") return { id: current.id, status: current.status, idempotentReplay: true };
    if (current.status !== "uploading") throw new MarketplaceArtifactError("CONFLICT", "Only an active upload can be aborted.");
    await tx.update(storageObjectVersions).set({ status: "aborted", updatedAt: now })
      .where(eq(storageObjectVersions.id, current.storageObjectVersionId));
    await tx.update(appArtifactUploadSessions).set({ status: "aborted", updatedAt: now })
      .where(and(eq(appArtifactUploadSessions.id, input.uploadId), eq(appArtifactUploadSessions.status, "uploading")));
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "artifact.upload.aborted", targetId: input.uploadId, now
    }));
    return { id: current.id, status: "aborted", idempotentReplay: false };
  }).catch(translateDatabaseError);
}

export async function rejectMarketplaceArtifactUpload(db: Database, input: {
  uploadId: string; actorCanonicalUserId: string; reasonCode: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(appArtifactUploadSessions)
      .where(eq(appArtifactUploadSessions.id, input.uploadId)).for("update").limit(1);
    if (!current || current.uploadedByCanonicalUserId !== input.actorCanonicalUserId || current.status !== "uploading") {
      throw new MarketplaceArtifactError("CONFLICT", "The artifact upload cannot be rejected in its current state.");
    }
    await tx.update(storageObjectVersions).set({ status: "rejected", updatedAt: now })
      .where(eq(storageObjectVersions.id, current.storageObjectVersionId));
    await tx.update(appArtifactUploadSessions).set({ status: "rejected", updatedAt: now })
      .where(eq(appArtifactUploadSessions.id, input.uploadId));
    await tx.insert(auditEvents).values(audit({
      id: createUuidV7(now.getTime()), actorId: input.actorCanonicalUserId,
      action: "artifact.upload.rejected", targetId: input.uploadId, now,
      metadata: { reasonCode: input.reasonCode }
    }));
    return { id: current.id, status: "rejected" };
  }).catch(translateDatabaseError);
}
