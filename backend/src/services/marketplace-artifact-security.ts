import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appArtifactScanProviderEvidence, appArtifactScanProviderJobs, appArtifactScanRuns,
  appArtifactSecurityReviewEvents, appArtifactSecurityReviews, appArtifacts,
  appVersions, apps
} from "../db/marketplace-schema.js";
import { createUuidV7, isUuidV7 } from "../identity/ids.js";

export class ArtifactSecurityReviewError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "INVALID_STATE" | "ALREADY_ASSIGNED" | "NOT_ASSIGNED" | "IDEMPOTENCY_CONFLICT" | "EVIDENCE_REQUIRED" | "SIGNER_MISMATCH", message: string) {
    super(message);
    this.name = "ArtifactSecurityReviewError";
  }
}

function validKey(value: string) {
  return /^[A-Za-z0-9._:-]{16,128}$/.test(value);
}

function validNote(value: string) {
  return typeof value === "string" && value.trim().length >= 8 && value.trim().length <= 2000;
}

export async function listArtifactSecurityReviews(
  db: Database,
  input: { limit?: number; assignment?: "all" | "mine" | "unassigned"; staffPrincipalId: string }
) {
  const limit = input.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !isUuidV7(input.staffPrincipalId)) {
    throw new ArtifactSecurityReviewError("INVALID_INPUT", "A valid page limit and staff principal are required.");
  }
  const rows = await db.select({
    id: appArtifacts.id,
    reviewId: appArtifactSecurityReviews.id,
    artifactId: appArtifacts.id,
    reviewStatus: appArtifactSecurityReviews.status,
    reviewerStaffPrincipalId: appArtifactSecurityReviews.reviewerStaffPrincipalId,
    claimedAt: appArtifactSecurityReviews.claimedAt,
    createdAt: appArtifactSecurityReviews.createdAt,
    appId: apps.id,
    appSlug: apps.slug,
    appName: apps.displayName,
    appVersionId: appVersions.id,
    versionName: appVersions.versionName,
    versionCode: appVersions.versionCode,
    packageIdentifier: appVersions.packageIdentifier,
    sha256: appArtifacts.sha256,
    sizeBytes: appArtifacts.sizeBytes,
    scanStatus: appArtifacts.scanStatus,
    approvalStatus: appArtifacts.approvalStatus,
    signerFingerprint: appArtifacts.signerFingerprint
  }).from(appArtifactSecurityReviews)
    .innerJoin(appArtifacts, eq(appArtifactSecurityReviews.artifactId, appArtifacts.id))
    .innerJoin(appVersions, eq(appArtifacts.appVersionId, appVersions.id))
    .innerJoin(apps, eq(appVersions.appId, apps.id))
    .where(and(
      inArray(appArtifactSecurityReviews.status, ["pending", "in_review"]),
      input.assignment === "mine" ? eq(appArtifactSecurityReviews.reviewerStaffPrincipalId, input.staffPrincipalId) : undefined,
      input.assignment === "unassigned" ? eq(appArtifactSecurityReviews.status, "pending") : undefined
    ))
    .orderBy(asc(appArtifactSecurityReviews.createdAt), asc(appArtifactSecurityReviews.id))
    .limit(limit);
  return rows;
}

export async function getArtifactSecurityReview(db: Database, artifactId: string) {
  if (!isUuidV7(artifactId)) throw new ArtifactSecurityReviewError("NOT_FOUND", "The artifact review was not found.");
  const [row] = await db.select({
    reviewId: appArtifactSecurityReviews.id,
    reviewStatus: appArtifactSecurityReviews.status,
    reviewerStaffPrincipalId: appArtifactSecurityReviews.reviewerStaffPrincipalId,
    claimedAt: appArtifactSecurityReviews.claimedAt,
    completedAt: appArtifactSecurityReviews.completedAt,
    reasonCode: appArtifactSecurityReviews.reasonCode,
    reviewNote: appArtifactSecurityReviews.note,
    artifactId: appArtifacts.id,
    sha256: appArtifacts.sha256,
    sizeBytes: appArtifacts.sizeBytes,
    scanStatus: appArtifacts.scanStatus,
    approvalStatus: appArtifacts.approvalStatus,
    signerFingerprint: appArtifacts.signerFingerprint,
    provenance: appArtifacts.provenance,
    appId: apps.id,
    appSlug: apps.slug,
    appName: apps.displayName,
    appVersionId: appVersions.id,
    versionName: appVersions.versionName,
    versionCode: appVersions.versionCode,
    packageIdentifier: appVersions.packageIdentifier
  }).from(appArtifactSecurityReviews)
    .innerJoin(appArtifacts, eq(appArtifactSecurityReviews.artifactId, appArtifacts.id))
    .innerJoin(appVersions, eq(appArtifacts.appVersionId, appVersions.id))
    .innerJoin(apps, eq(appVersions.appId, apps.id))
    .where(eq(appArtifacts.id, artifactId)).limit(1);
  if (!row) throw new ArtifactSecurityReviewError("NOT_FOUND", "The artifact review was not found.");
  const events = await db.select({
    id: appArtifactSecurityReviewEvents.id,
    actorStaffPrincipalId: appArtifactSecurityReviewEvents.actorStaffPrincipalId,
    eventType: appArtifactSecurityReviewEvents.eventType,
    reasonCode: appArtifactSecurityReviewEvents.reasonCode,
    note: appArtifactSecurityReviewEvents.note,
    evidence: appArtifactSecurityReviewEvents.evidence,
    createdAt: appArtifactSecurityReviewEvents.createdAt
  }).from(appArtifactSecurityReviewEvents)
    .innerJoin(appArtifactSecurityReviews, eq(appArtifactSecurityReviewEvents.securityReviewId, appArtifactSecurityReviews.id))
    .where(eq(appArtifactSecurityReviews.artifactId, artifactId))
    .orderBy(desc(appArtifactSecurityReviewEvents.createdAt)).limit(100);
  return { ...row, events };
}

export async function claimArtifactSecurityReview(db: Database, input: {
  artifactId: string; staffPrincipalId: string; reason: string; idempotencyKey: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (!isUuidV7(input.artifactId) || !isUuidV7(input.staffPrincipalId) || !validNote(input.reason) || !validKey(input.idempotencyKey) || Number.isNaN(now.getTime())) {
    throw new ArtifactSecurityReviewError("INVALID_INPUT", "A valid artifact, staff principal, claim reason and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [review] = await tx.select().from(appArtifactSecurityReviews)
      .where(eq(appArtifactSecurityReviews.artifactId, input.artifactId)).for("update").limit(1);
    if (!review) throw new ArtifactSecurityReviewError("NOT_FOUND", "The artifact review was not found.");
    const [replay] = await tx.select({
      id: appArtifactSecurityReviewEvents.id, actorStaffPrincipalId: appArtifactSecurityReviewEvents.actorStaffPrincipalId,
      eventType: appArtifactSecurityReviewEvents.eventType, note: appArtifactSecurityReviewEvents.note
    }).from(appArtifactSecurityReviewEvents).where(and(
      eq(appArtifactSecurityReviewEvents.securityReviewId, review.id),
      eq(appArtifactSecurityReviewEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (replay) {
      if (replay.actorStaffPrincipalId !== input.staffPrincipalId || replay.eventType !== "claimed" || replay.note !== input.reason.trim()) {
        throw new ArtifactSecurityReviewError("IDEMPOTENCY_CONFLICT", "The idempotency key was reused with different claim data.");
      }
      return { reviewId: review.id, artifactId: input.artifactId, status: review.status, replayed: true };
    }
    if (review.status !== "pending") {
      if (review.status === "in_review" && review.reviewerStaffPrincipalId === input.staffPrincipalId) {
        throw new ArtifactSecurityReviewError("IDEMPOTENCY_CONFLICT", "Use a new idempotency key for the existing assignment.");
      }
      throw new ArtifactSecurityReviewError("ALREADY_ASSIGNED", "The artifact is already assigned or has been decided.");
    }
    await tx.update(appArtifactSecurityReviews).set({
      status: "in_review", reviewerStaffPrincipalId: input.staffPrincipalId,
      claimedAt: now, updatedAt: now
    }).where(and(eq(appArtifactSecurityReviews.id, review.id), eq(appArtifactSecurityReviews.status, "pending")));
    await tx.insert(appArtifactSecurityReviewEvents).values({
      id: createUuidV7(now.getTime()), securityReviewId: review.id,
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "claimed",
      note: input.reason.trim(), evidence: {}, idempotencyKey: input.idempotencyKey, createdAt: now
    });
    return { reviewId: review.id, artifactId: input.artifactId, status: "in_review" as const, replayed: false };
  });
}

export async function recordArtifactSecurityFinding(db: Database, input: {
  artifactId: string; staffPrincipalId: string; reasonCode: string; note: string;
  evidence?: Record<string, unknown>; idempotencyKey: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  const evidence = input.evidence ?? {};
  if (!isUuidV7(input.artifactId) || !isUuidV7(input.staffPrincipalId) ||
      !/^[a-z0-9][a-z0-9._-]{2,79}$/.test(input.reasonCode) || !validNote(input.note) ||
      !validKey(input.idempotencyKey) || JSON.stringify(evidence).length > 16_000) {
    throw new ArtifactSecurityReviewError("INVALID_INPUT", "A valid finding, note, evidence and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [review] = await tx.select().from(appArtifactSecurityReviews)
      .where(eq(appArtifactSecurityReviews.artifactId, input.artifactId)).for("update").limit(1);
    if (!review) throw new ArtifactSecurityReviewError("NOT_FOUND", "The artifact review was not found.");
    if (review.status !== "in_review" || review.reviewerStaffPrincipalId !== input.staffPrincipalId) {
      throw new ArtifactSecurityReviewError("NOT_ASSIGNED", "Only the assigned security reviewer may record findings.");
    }
    const [existing] = await tx.select({
      actorStaffPrincipalId: appArtifactSecurityReviewEvents.actorStaffPrincipalId,
      eventType: appArtifactSecurityReviewEvents.eventType,
      reasonCode: appArtifactSecurityReviewEvents.reasonCode,
      note: appArtifactSecurityReviewEvents.note,
      evidence: appArtifactSecurityReviewEvents.evidence
    }).from(appArtifactSecurityReviewEvents).where(and(
      eq(appArtifactSecurityReviewEvents.securityReviewId, review.id),
      eq(appArtifactSecurityReviewEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (existing) {
      if (existing.actorStaffPrincipalId !== input.staffPrincipalId || existing.eventType !== "finding" ||
          existing.reasonCode !== input.reasonCode || existing.note !== input.note.trim() ||
          JSON.stringify(existing.evidence) !== JSON.stringify(evidence)) {
        throw new ArtifactSecurityReviewError("IDEMPOTENCY_CONFLICT", "The idempotency key was reused with different finding data.");
      }
      return { reviewId: review.id, replayed: true };
    }
    await tx.insert(appArtifactSecurityReviewEvents).values({
      id: createUuidV7(now.getTime()), securityReviewId: review.id,
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "finding",
      reasonCode: input.reasonCode, note: input.note.trim(), evidence,
      idempotencyKey: input.idempotencyKey, createdAt: now
    });
    return { reviewId: review.id, replayed: false };
  });
}

export async function decideArtifactSecurityReview(db: Database, input: {
  artifactId: string; staffPrincipalId: string; decision: "security_cleared" | "rejected";
  reasonCode: string; note: string; signerFingerprint?: string;
  evidence?: Record<string, unknown>; idempotencyKey: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  const evidence = input.evidence ?? {};
  if (!isUuidV7(input.artifactId) || !isUuidV7(input.staffPrincipalId) ||
      !["security_cleared", "rejected"].includes(input.decision) ||
      !/^[a-z0-9][a-z0-9._-]{2,79}$/.test(input.reasonCode) || !validNote(input.note) ||
      !validKey(input.idempotencyKey) || JSON.stringify(evidence).length > 16_000 ||
      (input.decision === "security_cleared" && (!/^[a-f0-9]{64}$/.test(input.signerFingerprint ?? "") || typeof evidence.signerCertificateEvidenceHash !== "string" || !/^[a-f0-9]{64}$/.test(evidence.signerCertificateEvidenceHash)))) {
    throw new ArtifactSecurityReviewError("INVALID_INPUT", "A valid security decision and signer fingerprint are required.");
  }
  return db.transaction(async (tx) => {
    const [review] = await tx.select().from(appArtifactSecurityReviews)
      .where(eq(appArtifactSecurityReviews.artifactId, input.artifactId)).for("update").limit(1);
    if (!review) throw new ArtifactSecurityReviewError("NOT_FOUND", "The artifact review was not found.");
    const expectedEventEvidence = {
      ...evidence,
      ...(input.signerFingerprint ? { signerFingerprint: input.signerFingerprint } : {})
    };
    const [replay] = await tx.select({
      actorStaffPrincipalId: appArtifactSecurityReviewEvents.actorStaffPrincipalId,
      eventType: appArtifactSecurityReviewEvents.eventType,
      reasonCode: appArtifactSecurityReviewEvents.reasonCode,
      note: appArtifactSecurityReviewEvents.note,
      evidence: appArtifactSecurityReviewEvents.evidence
    }).from(appArtifactSecurityReviewEvents).where(and(
      eq(appArtifactSecurityReviewEvents.securityReviewId, review.id),
      eq(appArtifactSecurityReviewEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (replay) {
      if (replay.actorStaffPrincipalId !== input.staffPrincipalId || replay.eventType !== input.decision ||
          replay.reasonCode !== input.reasonCode || replay.note !== input.note.trim() ||
          JSON.stringify(replay.evidence) !== JSON.stringify(expectedEventEvidence)) {
        throw new ArtifactSecurityReviewError("IDEMPOTENCY_CONFLICT", "The idempotency key was reused with different decision data.");
      }
      return { reviewId: review.id, artifactId: input.artifactId, status: review.status, signerFingerprint: input.signerFingerprint ?? null, replayed: true };
    }
    if (review.status !== "in_review" || review.reviewerStaffPrincipalId !== input.staffPrincipalId) {
      throw new ArtifactSecurityReviewError("NOT_ASSIGNED", "Only the assigned security reviewer may decide this review.");
    }
    const [artifact] = await tx.select({
      artifact: appArtifacts, appVersion: appVersions, app: apps
    }).from(appArtifacts)
      .innerJoin(appVersions, eq(appArtifacts.appVersionId, appVersions.id))
      .innerJoin(apps, eq(appVersions.appId, apps.id))
      .where(eq(appArtifacts.id, input.artifactId)).limit(1).for("update");
    if (!artifact) throw new ArtifactSecurityReviewError("NOT_FOUND", "The artifact was not found.");
    if (input.decision === "security_cleared") {
      if (artifact.artifact.scanStatus === "malicious" || artifact.artifact.scanStatus === "error") {
        throw new ArtifactSecurityReviewError("EVIDENCE_REQUIRED", "A malicious or failed scan cannot be cleared by manual review.");
      }
      const [scan] = await tx.select({ id: appArtifactScanRuns.id, sha256: appArtifactScanRuns.sha256 })
        .from(appArtifactScanRuns).where(and(
          eq(appArtifactScanRuns.appVersionId, artifact.appVersion.id),
          eq(appArtifactScanRuns.sha256, artifact.artifact.sha256)
        )).orderBy(desc(appArtifactScanRuns.completedAt)).limit(1);
      if (!scan) throw new ArtifactSecurityReviewError("EVIDENCE_REQUIRED", "A completed provider scan is required before security clearance.");
      const providerEvidence = await tx.select({
        normalizedEvidence: appArtifactScanProviderEvidence.normalizedEvidence
      }).from(appArtifactScanProviderEvidence)
        .innerJoin(appArtifactScanProviderJobs, eq(appArtifactScanProviderEvidence.providerJobId, appArtifactScanProviderJobs.id))
        .where(eq(appArtifactScanProviderJobs.scanRunId, scan.id))
        .orderBy(desc(appArtifactScanProviderEvidence.createdAt)).limit(20);
      const primaryClean = providerEvidence.some((entry) => {
        const value = entry.normalizedEvidence as Record<string, unknown>;
        const manifest = value.apkManifest as Record<string, unknown> | null;
        return value.provider === "opswat-metadefender" && value.providerVerdict === "clean" &&
          value.fileSha256 === artifact.artifact.sha256 && manifest !== null &&
          manifest.packageIdentifier === artifact.appVersion.packageIdentifier && manifest.debuggable === false;
      });
      if (!primaryClean) throw new ArtifactSecurityReviewError("EVIDENCE_REQUIRED", "The primary malware scan, APK package identity and non-debuggable manifest evidence are not clean.");
      const prior = await tx.select({ signerFingerprint: appArtifacts.signerFingerprint })
        .from(appArtifacts).innerJoin(appVersions, eq(appArtifacts.appVersionId, appVersions.id))
        .where(and(eq(appVersions.appId, artifact.app.id), eq(appArtifacts.approvalStatus, "approved")))
        .orderBy(desc(appArtifacts.createdAt)).limit(1);
      const previousSigner = prior[0]?.signerFingerprint;
      if (previousSigner && previousSigner !== input.signerFingerprint &&
          (typeof evidence.signerRotationEvidenceHash !== "string" || !/^[a-f0-9]{64}$/.test(evidence.signerRotationEvidenceHash))) {
        throw new ArtifactSecurityReviewError("SIGNER_MISMATCH", "A signer change requires a reviewed signing-certificate rotation evidence hash.");
      }
      const provenance = {
        ...artifact.artifact.provenance,
        securityReview: {
          reviewerStaffPrincipalId: input.staffPrincipalId,
          signerFingerprint: input.signerFingerprint,
          verificationMethod: "manual_security_review",
          signerRotationEvidenceHash: evidence.signerRotationEvidenceHash ?? null,
          evidence
        }
      };
      await tx.update(appArtifacts).set({
        signerFingerprint: input.signerFingerprint, provenance
      }).where(eq(appArtifacts.id, input.artifactId));
    } else {
      await tx.update(appArtifacts).set({ approvalStatus: "rejected" }).where(eq(appArtifacts.id, input.artifactId));
    }
    await tx.update(appArtifactSecurityReviews).set({
      status: input.decision, completedAt: now, reasonCode: input.reasonCode,
      note: input.note.trim(), updatedAt: now
    }).where(eq(appArtifactSecurityReviews.id, review.id));
    await tx.insert(appArtifactSecurityReviewEvents).values({
      id: createUuidV7(now.getTime()), securityReviewId: review.id,
      actorStaffPrincipalId: input.staffPrincipalId, eventType: input.decision,
      reasonCode: input.reasonCode, note: input.note.trim(), evidence: {
        ...evidence,
        ...(input.signerFingerprint ? { signerFingerprint: input.signerFingerprint } : {})
      }, idempotencyKey: input.idempotencyKey, createdAt: now
    });
    return { reviewId: review.id, artifactId: input.artifactId, status: input.decision, signerFingerprint: input.signerFingerprint ?? null };
  });
}
