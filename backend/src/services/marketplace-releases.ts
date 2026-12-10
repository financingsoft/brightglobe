import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appArtifactScanProviderEvidence, appArtifactScanProviderJobs, appArtifactScanRuns,
  appArtifactSecurityReviews, appArtifacts, appReleaseEvents, appReleaseTracks,
  appReleases, appVersions, apps, storageObjectVersions
} from "../db/marketplace-schema.js";
import { createUuidV7, isUuidV7 } from "../identity/ids.js";

export class MarketplaceReleaseError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "INVALID_STATE" | "FOUR_EYES_REQUIRED" | "EVIDENCE_REQUIRED" | "IDEMPOTENCY_CONFLICT", message: string) {
    super(message);
    this.name = "MarketplaceReleaseError";
  }
}

function validKey(value: string) {
  return /^[A-Za-z0-9._:-]{16,128}$/.test(value);
}
function validNote(value: string) {
  return typeof value === "string" && value.trim().length >= 8 && value.trim().length <= 2000;
}

async function requireReleaseEvidence(tx: Parameters<Parameters<Database["transaction"]>[0]>[0], artifactId: string, approvedBucketName: string) {
  const [artifact] = await tx.select({
    artifact: appArtifacts, version: appVersions, app: apps,
    object: storageObjectVersions
  }).from(appArtifacts)
    .innerJoin(appVersions, eq(appArtifacts.appVersionId, appVersions.id))
    .innerJoin(apps, eq(appVersions.appId, apps.id))
    .innerJoin(storageObjectVersions, eq(appArtifacts.storageObjectVersionId, storageObjectVersions.id))
    .where(eq(appArtifacts.id, artifactId)).limit(1).for("update");
  if (!artifact) throw new MarketplaceReleaseError("NOT_FOUND", "The artifact was not found.");
  if (artifact.artifact.approvalStatus !== "pending" || artifact.artifact.scanStatus === "malicious" || artifact.artifact.scanStatus === "error") {
    throw new MarketplaceReleaseError("INVALID_STATE", "The artifact is not eligible for release approval.");
  }
  if (artifact.object.status !== "approved" || artifact.object.bucketName !== approvedBucketName || !artifact.object.sha256 || artifact.object.sha256 !== artifact.artifact.sha256 ||
      !artifact.object.objectEtag || artifact.object.sizeBytes !== artifact.artifact.sizeBytes ||
      !artifact.object.objectKey.startsWith("approved/")) {
    throw new MarketplaceReleaseError("EVIDENCE_REQUIRED", "The APK must be promoted to immutable approved storage before release approval.");
  }
  if (!artifact.artifact.signerFingerprint || !/^[a-f0-9]{64}$/.test(artifact.artifact.signerFingerprint) ||
      artifact.artifact.packageIdentifier !== artifact.version.packageIdentifier) {
    throw new MarketplaceReleaseError("EVIDENCE_REQUIRED", "A verified package identity and signer fingerprint are required.");
  }
  const [review] = await tx.select().from(appArtifactSecurityReviews)
    .where(eq(appArtifactSecurityReviews.artifactId, artifactId)).limit(1);
  if (!review || review.status !== "security_cleared" || !review.reviewerStaffPrincipalId) {
    throw new MarketplaceReleaseError("EVIDENCE_REQUIRED", "Independent artifact security clearance is required.");
  }
  const [scan] = await tx.select({ id: appArtifactScanRuns.id, sha256: appArtifactScanRuns.sha256 })
    .from(appArtifactScanRuns).where(and(
      eq(appArtifactScanRuns.appVersionId, artifact.version.id),
      eq(appArtifactScanRuns.sha256, artifact.artifact.sha256)
    )).orderBy(desc(appArtifactScanRuns.completedAt)).limit(1);
  if (!scan) throw new MarketplaceReleaseError("EVIDENCE_REQUIRED", "A completed primary provider scan is required.");
  const evidence = await tx.select({ normalizedEvidence: appArtifactScanProviderEvidence.normalizedEvidence })
    .from(appArtifactScanProviderEvidence)
    .innerJoin(appArtifactScanProviderJobs, eq(appArtifactScanProviderEvidence.providerJobId, appArtifactScanProviderJobs.id))
    .where(eq(appArtifactScanProviderJobs.scanRunId, scan.id))
    .orderBy(desc(appArtifactScanProviderEvidence.createdAt)).limit(20);
  const primaryClean = evidence.some((entry) => {
    const value = entry.normalizedEvidence as Record<string, unknown>;
    const manifest = value.apkManifest as Record<string, unknown> | null;
    return value.provider === "opswat-metadefender" && value.providerVerdict === "clean" &&
      value.fileSha256 === artifact.artifact.sha256 && manifest !== null &&
      manifest.packageIdentifier === artifact.version.packageIdentifier && manifest.debuggable === false;
  });
  if (!primaryClean) throw new MarketplaceReleaseError("EVIDENCE_REQUIRED", "The primary malware scan and exact APK identity evidence are not clean.");
  return { ...artifact, review, scan };
}

export async function approveMarketplaceRelease(db: Database, input: {
  artifactId: string; staffPrincipalId: string; approvedBucketName: string; trackType: "internal" | "beta" | "production";
  publicAccess?: boolean; idempotencyKey: string; note: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!isUuidV7(input.artifactId) || !isUuidV7(input.staffPrincipalId) || !/^[a-z0-9-]{3,128}$/.test(input.approvedBucketName) ||
      !["internal", "beta", "production"].includes(input.trackType) ||
      (input.trackType === "production" && input.publicAccess === false) ||
      !validKey(input.idempotencyKey) || !validNote(input.note)) {
    throw new MarketplaceReleaseError("INVALID_INPUT", "A valid artifact, release track, approval note and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [existing] = await tx.select({
      id: appReleases.id, status: appReleases.status, artifactId: appReleases.artifactId, approvedByStaffPrincipalId: appReleases.approvedByStaffPrincipalId
    }).from(appReleases).where(eq(appReleases.idempotencyKey, input.idempotencyKey)).limit(1);
    if (existing) {
      if (existing.artifactId !== input.artifactId || existing.approvedByStaffPrincipalId !== input.staffPrincipalId) throw new MarketplaceReleaseError("IDEMPOTENCY_CONFLICT", "The idempotency key belongs to another artifact release or approver.");
      return { releaseId: existing.id, status: existing.status, replayed: true };
    }
    const artifact = await requireReleaseEvidence(tx, input.artifactId, input.approvedBucketName);
    if (artifact.review.reviewerStaffPrincipalId === input.staffPrincipalId) {
      throw new MarketplaceReleaseError("FOUR_EYES_REQUIRED", "The artifact security reviewer cannot approve its release.");
    }
    const publicAccess = input.trackType === "production" ? true : input.trackType === "beta" ? input.publicAccess === true : false;
    const [track] = await tx.insert(appReleaseTracks).values({
      id: createUuidV7(now.getTime()), appId: artifact.app.id, trackType: input.trackType,
      status: "active", publicAccess, rolloutPercent: 100, regionPolicy: {}, createdAt: now, updatedAt: now
    }).onConflictDoNothing({ target: [appReleaseTracks.appId, appReleaseTracks.trackType] }).returning();
    const releaseTrack = track ?? (await tx.select().from(appReleaseTracks).where(and(
      eq(appReleaseTracks.appId, artifact.app.id), eq(appReleaseTracks.trackType, input.trackType)
    )).limit(1).for("update"))[0];
    if (!releaseTrack || releaseTrack.status !== "active" || releaseTrack.publicAccess !== publicAccess) {
      throw new MarketplaceReleaseError("INVALID_STATE", "The release track is paused or its public access policy conflicts with the requested release.");
    }
    const releaseId = createUuidV7(now.getTime() + 1);
    await tx.insert(appReleases).values({
      id: releaseId, appVersionId: artifact.version.id, artifactId: input.artifactId,
      trackId: releaseTrack.id, status: "approved", rolloutPercent: 0,
      idempotencyKey: input.idempotencyKey, approvedByStaffPrincipalId: input.staffPrincipalId,
      approvedAt: now, createdAt: now, updatedAt: now
    });
    await tx.update(appArtifacts).set({ approvalStatus: "approved" }).where(eq(appArtifacts.id, input.artifactId));
    await tx.update(appVersions).set({ status: "approved", updatedAt: now }).where(eq(appVersions.id, artifact.version.id));
    await tx.insert(appReleaseEvents).values({
      id: createUuidV7(now.getTime() + 2), releaseId, actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "approved", reasonCode: "security_approved_release",
      note: input.note.trim(), metadata: { artifactId: input.artifactId, trackType: input.trackType, signerFingerprint: artifact.artifact.signerFingerprint },
      idempotencyKey: input.idempotencyKey, createdAt: now
    });
    return { releaseId, trackId: releaseTrack.id, status: "approved" as const, replayed: false };
  });
}

export async function activateMarketplaceRelease(db: Database, input: {
  releaseId: string; staffPrincipalId: string; rolloutPercent: number; note: string; idempotencyKey: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!isUuidV7(input.releaseId) || !isUuidV7(input.staffPrincipalId) ||
      !Number.isInteger(input.rolloutPercent) || input.rolloutPercent < 1 || input.rolloutPercent > 100 ||
      !validNote(input.note) || !validKey(input.idempotencyKey)) {
    throw new MarketplaceReleaseError("INVALID_INPUT", "A valid release, rollout percentage, note and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [release] = await tx.select().from(appReleases).where(eq(appReleases.id, input.releaseId)).for("update").limit(1);
    if (!release) throw new MarketplaceReleaseError("NOT_FOUND", "The release was not found.");
    const [replay] = await tx.select({
      actorStaffPrincipalId: appReleaseEvents.actorStaffPrincipalId,
      eventType: appReleaseEvents.eventType, note: appReleaseEvents.note,
      metadata: appReleaseEvents.metadata
    }).from(appReleaseEvents)
      .where(and(eq(appReleaseEvents.releaseId, release.id), eq(appReleaseEvents.idempotencyKey, input.idempotencyKey))).limit(1);
    if (replay) {
      const metadata = replay.metadata as Record<string, unknown>;
      if (replay.actorStaffPrincipalId !== input.staffPrincipalId || replay.eventType !== "activated" ||
          replay.note !== input.note.trim() || metadata.rolloutPercent !== input.rolloutPercent) {
        throw new MarketplaceReleaseError("IDEMPOTENCY_CONFLICT", "The activation idempotency key was reused with different data.");
      }
      return { releaseId: release.id, status: release.status, rolloutPercent: release.rolloutPercent, replayed: true };
    }
    if (!["approved", "paused"].includes(release.status)) throw new MarketplaceReleaseError("INVALID_STATE", "Only an approved or paused release can be activated.");
    const [track] = await tx.select().from(appReleaseTracks).where(eq(appReleaseTracks.id, release.trackId)).for("update").limit(1);
    if (!track || track.status !== "active") throw new MarketplaceReleaseError("INVALID_STATE", "The release track is not active.");
    const [previous] = await tx.select().from(appReleases).where(and(
      eq(appReleases.trackId, release.trackId), eq(appReleases.status, "active")
    )).for("update").limit(1);
    if (previous && previous.id !== release.id) {
      await tx.update(appReleases).set({ status: "paused", pausedAt: now, updatedAt: now }).where(eq(appReleases.id, previous.id));
      await tx.insert(appReleaseEvents).values({
        id: createUuidV7(now.getTime() + 1), releaseId: previous.id,
        actorStaffPrincipalId: input.staffPrincipalId, eventType: "paused",
        reasonCode: "superseded_by_new_release", note: "The release was paused when a newer release was activated.",
        metadata: { replacementReleaseId: release.id }, idempotencyKey: input.idempotencyKey.slice(0, 105) + ".previous." + release.id.slice(-8), createdAt: now
      }).onConflictDoNothing();
    }
    await tx.update(appReleases).set({
      status: "active", rolloutPercent: input.rolloutPercent,
      activatedAt: now, pausedAt: null,
      rollbackTargetReleaseId: previous?.id ?? release.rollbackTargetReleaseId,
      updatedAt: now
    }).where(eq(appReleases.id, release.id));
    await tx.insert(appReleaseEvents).values({
      id: createUuidV7(now.getTime() + 2), releaseId: release.id,
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "activated",
      reasonCode: "staged_rollout", note: input.note.trim(),
      metadata: { rolloutPercent: input.rolloutPercent, rollbackTargetReleaseId: previous?.id ?? null },
      idempotencyKey: input.idempotencyKey, createdAt: now
    });
    await tx.update(appReleaseTracks).set({ rolloutPercent: input.rolloutPercent, updatedAt: now }).where(eq(appReleaseTracks.id, track.id));
    return { releaseId: release.id, status: "active" as const, rolloutPercent: input.rolloutPercent, rollbackTargetReleaseId: previous?.id ?? null, replayed: false };
  });
}

export async function changeMarketplaceReleaseRollout(db: Database, input: {
  releaseId: string; staffPrincipalId: string; rolloutPercent: number; note: string; idempotencyKey: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!isUuidV7(input.releaseId) || !isUuidV7(input.staffPrincipalId) ||
      !Number.isInteger(input.rolloutPercent) || input.rolloutPercent < 1 || input.rolloutPercent > 100 ||
      !validNote(input.note) || !validKey(input.idempotencyKey)) {
    throw new MarketplaceReleaseError("INVALID_INPUT", "A valid rollout change is required.");
  }
  return db.transaction(async (tx) => {
    const [release] = await tx.select().from(appReleases).where(eq(appReleases.id, input.releaseId)).for("update").limit(1);
    if (!release) throw new MarketplaceReleaseError("NOT_FOUND", "The release was not found.");
    const [replay] = await tx.select({
      actorStaffPrincipalId: appReleaseEvents.actorStaffPrincipalId,
      eventType: appReleaseEvents.eventType, note: appReleaseEvents.note, metadata: appReleaseEvents.metadata
    }).from(appReleaseEvents).where(and(
      eq(appReleaseEvents.releaseId, release.id), eq(appReleaseEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (replay) {
      const metadata = replay.metadata as Record<string, unknown>;
      if (replay.actorStaffPrincipalId !== input.staffPrincipalId || replay.eventType !== "rollout_changed" ||
          replay.note !== input.note.trim() || metadata.rolloutPercent !== input.rolloutPercent) {
        throw new MarketplaceReleaseError("IDEMPOTENCY_CONFLICT", "The rollout idempotency key was reused with different data.");
      }
      return { releaseId: release.id, status: release.status, rolloutPercent: release.rolloutPercent };
    }
    if (release.status !== "active") throw new MarketplaceReleaseError("INVALID_STATE", "Only an active release can change rollout.");
    await tx.update(appReleases).set({ rolloutPercent: input.rolloutPercent, updatedAt: now }).where(eq(appReleases.id, release.id));
    await tx.update(appReleaseTracks).set({ rolloutPercent: input.rolloutPercent, updatedAt: now }).where(eq(appReleaseTracks.id, release.trackId));
    await tx.insert(appReleaseEvents).values({
      id: createUuidV7(now.getTime()), releaseId: release.id,
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "rollout_changed",
      reasonCode: "staged_rollout_adjustment", note: input.note.trim(),
      metadata: { previousRolloutPercent: release.rolloutPercent, rolloutPercent: input.rolloutPercent },
      idempotencyKey: input.idempotencyKey, createdAt: now
    }).onConflictDoNothing();
    return { releaseId: release.id, status: release.status, rolloutPercent: input.rolloutPercent };
  });
}

export async function pauseMarketplaceRelease(db: Database, input: {
  releaseId: string; staffPrincipalId: string; note: string; idempotencyKey: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!isUuidV7(input.releaseId) || !isUuidV7(input.staffPrincipalId) || !validNote(input.note) || !validKey(input.idempotencyKey)) {
    throw new MarketplaceReleaseError("INVALID_INPUT", "A valid release, pause note and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [release] = await tx.select().from(appReleases).where(eq(appReleases.id, input.releaseId)).for("update").limit(1);
    if (!release) throw new MarketplaceReleaseError("NOT_FOUND", "The release was not found.");
    const [replay] = await tx.select({
      actorStaffPrincipalId: appReleaseEvents.actorStaffPrincipalId, eventType: appReleaseEvents.eventType,
      note: appReleaseEvents.note
    }).from(appReleaseEvents).where(and(
      eq(appReleaseEvents.releaseId, release.id), eq(appReleaseEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (replay) {
      if (replay.actorStaffPrincipalId !== input.staffPrincipalId || replay.eventType !== "paused" || replay.note !== input.note.trim()) {
        throw new MarketplaceReleaseError("IDEMPOTENCY_CONFLICT", "The pause idempotency key was reused with different data.");
      }
      return { releaseId: release.id, status: release.status };
    }
    if (!["active", "approved"].includes(release.status)) throw new MarketplaceReleaseError("INVALID_STATE", "Only an active or approved release can be paused.");
    await tx.update(appReleases).set({ status: "paused", pausedAt: now, updatedAt: now }).where(eq(appReleases.id, release.id));
    await tx.insert(appReleaseEvents).values({
      id: createUuidV7(now.getTime()), releaseId: release.id,
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "paused",
      reasonCode: "operator_pause", note: input.note.trim(), metadata: {},
      idempotencyKey: input.idempotencyKey, createdAt: now
    }).onConflictDoNothing();
    return { releaseId: release.id, status: "paused" as const };
  });
}

export async function withdrawMarketplaceRelease(db: Database, input: {
  releaseId: string; staffPrincipalId: string; note: string; idempotencyKey: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!isUuidV7(input.releaseId) || !isUuidV7(input.staffPrincipalId) || !validNote(input.note) || !validKey(input.idempotencyKey)) {
    throw new MarketplaceReleaseError("INVALID_INPUT", "A valid release, withdrawal note and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [release] = await tx.select().from(appReleases).where(eq(appReleases.id, input.releaseId)).for("update").limit(1);
    if (!release) throw new MarketplaceReleaseError("NOT_FOUND", "The release was not found.");
    const [replay] = await tx.select({
      actorStaffPrincipalId: appReleaseEvents.actorStaffPrincipalId, eventType: appReleaseEvents.eventType,
      note: appReleaseEvents.note
    }).from(appReleaseEvents).where(and(
      eq(appReleaseEvents.releaseId, release.id), eq(appReleaseEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (replay) {
      if (replay.actorStaffPrincipalId !== input.staffPrincipalId || replay.eventType !== "withdrawn" || replay.note !== input.note.trim()) {
        throw new MarketplaceReleaseError("IDEMPOTENCY_CONFLICT", "The withdrawal idempotency key was reused with different data.");
      }
      return { releaseId: release.id, status: release.status, replayed: true };
    }
    if (["withdrawn", "rolled_back"].includes(release.status)) throw new MarketplaceReleaseError("INVALID_STATE", "The release is already withdrawn or rolled back.");
    await tx.update(appReleases).set({ status: "withdrawn", withdrawnAt: now, updatedAt: now }).where(eq(appReleases.id, release.id));
    await tx.insert(appReleaseEvents).values({
      id: createUuidV7(now.getTime()), releaseId: release.id,
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "withdrawn",
      reasonCode: "operator_withdrawal", note: input.note.trim(), metadata: {},
      idempotencyKey: input.idempotencyKey, createdAt: now
    }).onConflictDoNothing();
    return { releaseId: release.id, status: "withdrawn" as const, replayed: false };
  });
}

export async function rollbackMarketplaceRelease(db: Database, input: {
  releaseId: string; targetReleaseId: string; staffPrincipalId: string; note: string; idempotencyKey: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!isUuidV7(input.releaseId) || !isUuidV7(input.targetReleaseId) || !isUuidV7(input.staffPrincipalId) ||
      input.releaseId === input.targetReleaseId || !validNote(input.note) || !validKey(input.idempotencyKey)) {
    throw new MarketplaceReleaseError("INVALID_INPUT", "A valid current release, rollback target, note and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(appReleases).where(eq(appReleases.id, input.releaseId)).for("update").limit(1);
    const [target] = await tx.select().from(appReleases).where(eq(appReleases.id, input.targetReleaseId)).for("update").limit(1);
    if (!current || !target) throw new MarketplaceReleaseError("NOT_FOUND", "The current release or rollback target was not found.");
    const [replay] = await tx.select({
      actorStaffPrincipalId: appReleaseEvents.actorStaffPrincipalId, eventType: appReleaseEvents.eventType,
      note: appReleaseEvents.note, metadata: appReleaseEvents.metadata
    }).from(appReleaseEvents).where(and(
      eq(appReleaseEvents.releaseId, current.id), eq(appReleaseEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (replay) {
      const metadata = replay.metadata as Record<string, unknown>;
      if (replay.actorStaffPrincipalId !== input.staffPrincipalId || replay.eventType !== "rolled_back" ||
          replay.note !== input.note.trim() || metadata.targetReleaseId !== target.id) {
        throw new MarketplaceReleaseError("IDEMPOTENCY_CONFLICT", "The rollback idempotency key was reused with different data.");
      }
      return { releaseId: current.id, targetReleaseId: target.id, status: current.status };
    }
    if (current.trackId !== target.trackId || current.status !== "active" || !["paused", "approved"].includes(target.status)) {
      throw new MarketplaceReleaseError("INVALID_STATE", "The rollback target must be a paused or approved release on the same track.");
    }
    await tx.update(appReleases).set({ status: "rolled_back", rollbackTargetReleaseId: target.id, updatedAt: now }).where(eq(appReleases.id, current.id));
    await tx.update(appReleases).set({ status: "active", rolloutPercent: 100, activatedAt: now, pausedAt: null, updatedAt: now }).where(eq(appReleases.id, target.id));
    await tx.update(appReleaseTracks).set({ rolloutPercent: 100, updatedAt: now }).where(eq(appReleaseTracks.id, current.trackId));
    await tx.insert(appReleaseEvents).values({
      id: createUuidV7(now.getTime()), releaseId: current.id,
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "rolled_back",
      reasonCode: "operator_rollback", note: input.note.trim(),
      metadata: { targetReleaseId: target.id }, idempotencyKey: input.idempotencyKey, createdAt: now
    });
    await tx.insert(appReleaseEvents).values({
      id: createUuidV7(now.getTime() + 1), releaseId: target.id,
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "activated",
      reasonCode: "rollback_restoration", note: input.note.trim(),
      metadata: { rolledBackReleaseId: current.id }, idempotencyKey: input.idempotencyKey.slice(0, 105) + ".target." + target.id.slice(-8), createdAt: now
    });
    return { releaseId: current.id, targetReleaseId: target.id, status: "rolled_back" as const };
  });
}

export async function listMarketplaceReleases(db: Database, input: { appId: string; limit?: number }) {
  if (!isUuidV7(input.appId)) throw new MarketplaceReleaseError("INVALID_INPUT", "A valid app identifier is required.");
  const limit = input.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new MarketplaceReleaseError("INVALID_INPUT", "The release limit is invalid.");
  return db.select({
    id: appReleases.id, status: appReleases.status, rolloutPercent: appReleases.rolloutPercent,
    trackType: appReleaseTracks.trackType, trackStatus: appReleaseTracks.status,
    publicAccess: appReleaseTracks.publicAccess, appVersionId: appReleases.appVersionId,
    artifactId: appReleases.artifactId, approvedAt: appReleases.approvedAt,
    activatedAt: appReleases.activatedAt, withdrawnAt: appReleases.withdrawnAt
  }).from(appReleases).innerJoin(appReleaseTracks, eq(appReleases.trackId, appReleaseTracks.id))
    .where(eq(appReleaseTracks.appId, input.appId))
    .orderBy(desc(appReleases.createdAt)).limit(limit);
}

export async function listPendingArtifactReleaseApprovals(db: Database, limit = 50) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new MarketplaceReleaseError("INVALID_INPUT", "The release approval limit is invalid.");
  return db.select({
    id: appArtifacts.id, artifactId: appArtifacts.id,
    appId: apps.id, appSlug: apps.slug, appName: apps.displayName,
    appVersionId: appVersions.id, versionName: appVersions.versionName,
    versionCode: appVersions.versionCode, packageIdentifier: appVersions.packageIdentifier,
    sha256: appArtifacts.sha256, sizeBytes: appArtifacts.sizeBytes,
    scanStatus: appArtifacts.scanStatus, approvalStatus: appArtifacts.approvalStatus,
    signerFingerprint: appArtifacts.signerFingerprint,
    securityReviewerStaffPrincipalId: appArtifactSecurityReviews.reviewerStaffPrincipalId,
    securityReviewedAt: appArtifactSecurityReviews.completedAt,
    storageStatus: storageObjectVersions.status
  }).from(appArtifacts)
    .innerJoin(appArtifactSecurityReviews, eq(appArtifactSecurityReviews.artifactId, appArtifacts.id))
    .innerJoin(appVersions, eq(appArtifacts.appVersionId, appVersions.id))
    .innerJoin(apps, eq(appVersions.appId, apps.id))
    .innerJoin(storageObjectVersions, eq(appArtifacts.storageObjectVersionId, storageObjectVersions.id))
    .where(and(
      eq(appArtifactSecurityReviews.status, "security_cleared"),
      eq(appArtifacts.approvalStatus, "pending"),
      inArray(storageObjectVersions.status, ["quarantined", "approved"])
    )).orderBy(desc(appArtifactSecurityReviews.completedAt)).limit(limit);
}

export async function listMarketplaceReleaseQueue(db: Database, limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new MarketplaceReleaseError("INVALID_INPUT", "The release queue limit is invalid.");
  return db.select({
    id: appReleases.id, appId: apps.id, appSlug: apps.slug, appName: apps.displayName,
    appVersionId: appVersions.id, versionName: appVersions.versionName, versionCode: appVersions.versionCode,
    packageIdentifier: appVersions.packageIdentifier, artifactId: appArtifacts.id,
    sha256: appArtifacts.sha256, status: appReleases.status,
    rolloutPercent: appReleases.rolloutPercent, trackType: appReleaseTracks.trackType,
    trackStatus: appReleaseTracks.status, publicAccess: appReleaseTracks.publicAccess,
    approvedAt: appReleases.approvedAt, activatedAt: appReleases.activatedAt,
    withdrawnAt: appReleases.withdrawnAt
  }).from(appReleases)
    .innerJoin(appReleaseTracks, eq(appReleases.trackId, appReleaseTracks.id))
    .innerJoin(appArtifacts, eq(appReleases.artifactId, appArtifacts.id))
    .innerJoin(appVersions, eq(appReleases.appVersionId, appVersions.id))
    .innerJoin(apps, eq(appVersions.appId, apps.id))
    .orderBy(desc(appReleases.updatedAt)).limit(limit);
}

export async function getMarketplaceRelease(db: Database, releaseId: string) {
  if (!isUuidV7(releaseId)) throw new MarketplaceReleaseError("NOT_FOUND", "The release was not found.");
  const [release] = await db.select({
    id: appReleases.id, status: appReleases.status, rolloutPercent: appReleases.rolloutPercent,
    idempotencyKey: appReleases.idempotencyKey, approvedByStaffPrincipalId: appReleases.approvedByStaffPrincipalId,
    approvedAt: appReleases.approvedAt, activatedAt: appReleases.activatedAt,
    pausedAt: appReleases.pausedAt, withdrawnAt: appReleases.withdrawnAt,
    rollbackTargetReleaseId: appReleases.rollbackTargetReleaseId,
    trackId: appReleaseTracks.id, trackType: appReleaseTracks.trackType,
    trackStatus: appReleaseTracks.status, publicAccess: appReleaseTracks.publicAccess,
    appId: apps.id, appSlug: apps.slug, appName: apps.displayName,
    appVersionId: appVersions.id, versionName: appVersions.versionName,
    versionCode: appVersions.versionCode, packageIdentifier: appVersions.packageIdentifier,
    artifactId: appArtifacts.id, sha256: appArtifacts.sha256,
    signerFingerprint: appArtifacts.signerFingerprint,
    approvalStatus: appArtifacts.approvalStatus
  }).from(appReleases)
    .innerJoin(appReleaseTracks, eq(appReleases.trackId, appReleaseTracks.id))
    .innerJoin(appArtifacts, eq(appReleases.artifactId, appArtifacts.id))
    .innerJoin(appVersions, eq(appReleases.appVersionId, appVersions.id))
    .innerJoin(apps, eq(appVersions.appId, apps.id))
    .where(eq(appReleases.id, releaseId)).limit(1);
  if (!release) throw new MarketplaceReleaseError("NOT_FOUND", "The release was not found.");
  const events = await db.select().from(appReleaseEvents)
    .where(eq(appReleaseEvents.releaseId, releaseId))
    .orderBy(desc(appReleaseEvents.createdAt)).limit(100);
  return { ...release, events };
}
