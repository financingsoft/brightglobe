import { and, eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appArtifactSecurityReviews, appArtifacts, storageObjectVersions } from "../db/marketplace-schema.js";
import { createUuidV7, isUuidV7 } from "../identity/ids.js";

export interface ArtifactR2ObjectBody {
  body: ReadableStream<Uint8Array>;
  size: number;
  etag: string;
  httpMetadata?: { contentType?: string; contentDisposition?: string; cacheControl?: string };
  customMetadata?: Record<string, string>;
}
export interface ArtifactR2Bucket {
  get(key: string): Promise<ArtifactR2ObjectBody | null>;
  put(key: string, value: ReadableStream<Uint8Array>, options?: {
    httpMetadata?: { contentType?: string; contentDisposition?: string; cacheControl?: string };
    customMetadata?: Record<string, string>;
  }): Promise<{ etag: string; size: number; version?: string }>;
}

export class ArtifactPromotionError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "INVALID_STATE" | "SOURCE_MISMATCH" | "DESTINATION_CONFLICT", message: string) {
    super(message);
    this.name = "ArtifactPromotionError";
  }
}

export async function promoteMarketplaceArtifactToApprovedStorage(db: Database, input: {
  artifactId: string; quarantineBucket: ArtifactR2Bucket; approvedBucket: ArtifactR2Bucket;
  quarantineBucketName: string; approvedBucketName: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!isUuidV7(input.artifactId) || !/^[a-z0-9-]{3,128}$/.test(input.quarantineBucketName) ||
      !/^[a-z0-9-]{3,128}$/.test(input.approvedBucketName) || input.quarantineBucketName === input.approvedBucketName) {
    throw new ArtifactPromotionError("INVALID_INPUT", "Artifact promotion bucket configuration is invalid.");
  }
  const [artifact] = await db.select({
    artifact: appArtifacts,
    storage: storageObjectVersions,
    review: appArtifactSecurityReviews
  }).from(appArtifacts)
    .innerJoin(storageObjectVersions, eq(appArtifacts.storageObjectVersionId, storageObjectVersions.id))
    .innerJoin(appArtifactSecurityReviews, eq(appArtifactSecurityReviews.artifactId, appArtifacts.id))
    .where(eq(appArtifacts.id, input.artifactId)).limit(1);
  if (!artifact) throw new ArtifactPromotionError("NOT_FOUND", "The artifact was not found.");
  if (artifact.review.status !== "security_cleared" || artifact.artifact.approvalStatus !== "pending") {
    throw new ArtifactPromotionError("INVALID_STATE", "Only a security-cleared, not-yet-approved artifact can be promoted.");
  }
  if (artifact.storage.bucketName === input.approvedBucketName && artifact.storage.objectKey.startsWith("approved/") &&
      artifact.storage.status === "approved" && artifact.storage.sha256 === artifact.artifact.sha256) {
    return { artifactId: input.artifactId, storageObjectVersionId: artifact.storage.id, objectKey: artifact.storage.objectKey, replayed: true };
  }
  if (artifact.storage.bucketName !== input.quarantineBucketName || !artifact.storage.objectKey.startsWith("quarantine/") ||
      artifact.storage.status !== "quarantined" || artifact.storage.objectEtag === null ||
      artifact.storage.sizeBytes !== artifact.artifact.sizeBytes || artifact.storage.sha256 !== artifact.artifact.sha256) {
    throw new ArtifactPromotionError("SOURCE_MISMATCH", "The quarantine object metadata does not match the approved scan evidence.");
  }
  const source = await input.quarantineBucket.get(artifact.storage.objectKey);
  if (!source || source.etag !== artifact.storage.objectEtag || source.size !== artifact.storage.sizeBytes ||
      source.httpMetadata?.contentType !== "application/vnd.android.package-archive") {
    throw new ArtifactPromotionError("SOURCE_MISMATCH", "The quarantine R2 object no longer matches its immutable metadata.");
  }
  const destinationKey = "approved/" + artifact.artifact.appVersionId + "/" + artifact.artifact.id + ".apk";
  let destination = await input.approvedBucket.get(destinationKey);
  let destinationEtag: string;
  let destinationSize: number;
  if (destination) {
    if (destination.customMetadata?.artifactId !== input.artifactId ||
        destination.customMetadata?.sha256 !== artifact.artifact.sha256 ||
        destination.size !== artifact.artifact.sizeBytes) {
      throw new ArtifactPromotionError("DESTINATION_CONFLICT", "An approved object already exists with different artifact metadata.");
    }
    destinationEtag = destination.etag;
    destinationSize = destination.size;
  } else {
    const stored = await input.approvedBucket.put(destinationKey, source.body, {
      httpMetadata: {
        contentType: "application/vnd.android.package-archive",
        contentDisposition: "attachment; filename=\"application.apk\"",
        cacheControl: "private, no-store"
      },
      customMetadata: {
        artifactId: input.artifactId,
        sha256: artifact.artifact.sha256,
        sourceEtag: artifact.storage.objectEtag
      }
    });
    destinationEtag = stored.etag;
    destinationSize = stored.size;
  }
  if (!destinationEtag || destinationSize !== artifact.artifact.sizeBytes) {
    throw new ArtifactPromotionError("DESTINATION_CONFLICT", "The approved R2 copy failed its size or ETag verification.");
  }
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(storageObjectVersions).where(and(
      eq(storageObjectVersions.bucketName, input.approvedBucketName),
      eq(storageObjectVersions.objectKey, destinationKey)
    )).limit(1);
    const storageObjectVersionId = existing?.id ?? createUuidV7(now.getTime());
    if (!existing) {
      await tx.insert(storageObjectVersions).values({
        id: storageObjectVersionId, storageProvider: "r2",
        bucketName: input.approvedBucketName, objectKey: destinationKey,
        expectedSizeBytes: artifact.artifact.sizeBytes, sizeBytes: destinationSize,
        contentType: "application/vnd.android.package-archive",
        objectEtag: destinationEtag, sha256: artifact.artifact.sha256,
        status: "approved", createdAt: now, updatedAt: now, verifiedAt: now
      });
    } else if (existing.status !== "approved" || existing.sha256 !== artifact.artifact.sha256 ||
        existing.objectEtag !== destinationEtag || existing.sizeBytes !== artifact.artifact.sizeBytes) {
      throw new ArtifactPromotionError("DESTINATION_CONFLICT", "The approved storage record conflicts with the destination R2 object.");
    }
    const provenance = {
      ...artifact.artifact.provenance,
      approvedStoragePromotion: {
        sourceStorageObjectVersionId: artifact.storage.id,
        approvedStorageObjectVersionId: storageObjectVersionId,
        approvedBucketName: input.approvedBucketName,
        approvedObjectKey: destinationKey,
        approvedObjectEtag: destinationEtag,
        promotedAt: now.toISOString()
      }
    };
    const [updated] = await tx.update(appArtifacts).set({
      storageObjectVersionId, provenance
    }).where(and(
      eq(appArtifacts.id, input.artifactId),
      eq(appArtifacts.storageObjectVersionId, artifact.storage.id),
      eq(appArtifacts.approvalStatus, "pending")
    )).returning({ id: appArtifacts.id });
    if (!updated) {
      const [current] = await tx.select({ storageObjectVersionId: appArtifacts.storageObjectVersionId })
        .from(appArtifacts).where(eq(appArtifacts.id, input.artifactId)).limit(1);
      if (current?.storageObjectVersionId !== storageObjectVersionId) {
        throw new ArtifactPromotionError("INVALID_STATE", "The artifact changed while the approved copy was being committed.");
      }
    }
    return { artifactId: input.artifactId, storageObjectVersionId, objectKey: destinationKey, replayed: Boolean(existing || !updated) };
  });
}
