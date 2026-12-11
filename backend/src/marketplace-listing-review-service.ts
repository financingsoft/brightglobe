import { and, eq, inArray, desc } from "drizzle-orm";
import type { Database } from "./db/client.js";
import {
  appListingReviewAssignments,
  appListingReviewEvents,
  appListingSubmissions,
  appListingSubmissionRevisions,
  appListingRevisions,
  appListingRevisionCategories,
  appListingRevisionMedia,
  appListingPlatformTargets,
  apps
} from "./db/marketplace-schema.js";
import { staffAuditEvents } from "./db/schema.js";
import { appendTamperEvidentStaffAuditEvent, type StaffAuditKeyring } from "./staff-audit-chain.js";
import { createUuidV7, isUuidV7 } from "./identity/ids.js";
import { createMarketplaceNotificationInTransaction } from "./marketplace-notification-service.js";

export type ListingReviewAssignmentErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "INVALID_STATE"
  | "ALREADY_ASSIGNED"
  | "IDEMPOTENCY_CONFLICT"
  | "NOT_ASSIGNED";

export class ListingReviewAssignmentError extends Error {
  constructor(readonly code: ListingReviewAssignmentErrorCode, message: string) {
    super(message);
    this.name = "ListingReviewAssignmentError";
  }
}

/**
 * Atomically claims a submitted listing for the authenticated staff reviewer.
 * The staff principal ID must come from server-side Better Auth/RBAC middleware.
 * Submission state and assignment/event writes share one database transaction.
 */
export async function claimListingReview(
  db: Database,
  input: {
    submissionId: string;
    staffPrincipalId: string;
    reason: string;
    now?: Date;
    auditKeyring: StaffAuditKeyring;
  }
): Promise<{ assignmentId: string; submissionId: string; status: "active" }> {
  const now = input.now ?? new Date();
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!isUuidV7(input.submissionId) || !isUuidV7(input.staffPrincipalId) ||
      reason.length < 8 || reason.length > 1000 || Number.isNaN(now.getTime())) {
    throw new ListingReviewAssignmentError("INVALID_INPUT", "A valid submission, staff principal and reason are required.");
  }

  return db.transaction(async (tx) => {
    const [submission] = await tx.select({
      id: appListingSubmissions.id,
      status: appListingSubmissions.status,
      submittedByCanonicalUserId: appListingSubmissions.submittedByCanonicalUserId
    }).from(appListingSubmissions)
      .where(eq(appListingSubmissions.id, input.submissionId))
      .limit(1)
      .for("update");

    if (!submission) {
      throw new ListingReviewAssignmentError("NOT_FOUND", "The listing submission was not found.");
    }
    if (submission.status !== "submitted" && submission.status !== "in_review") {
      throw new ListingReviewAssignmentError("INVALID_STATE", "Only submitted or in-review listings can be claimed.");
    }

    const [activeAssignment] = await tx.select({ id: appListingReviewAssignments.id })
      .from(appListingReviewAssignments)
      .where(and(
        eq(appListingReviewAssignments.submissionId, submission.id),
        eq(appListingReviewAssignments.status, "active")
      ))
      .limit(1);
    if (activeAssignment) {
      throw new ListingReviewAssignmentError("ALREADY_ASSIGNED", "This listing already has an active reviewer assignment.");
    }

    const assignmentId = createUuidV7(now.getTime());
    await tx.insert(appListingReviewAssignments).values({
      id: assignmentId,
      submissionId: submission.id,
      reviewerStaffPrincipalId: input.staffPrincipalId,
      assignedByStaffPrincipalId: input.staffPrincipalId,
      status: "active",
      assignedAt: now,
      completedAt: null,
      reason
    });
    await tx.update(appListingSubmissions)
      .set({ status: "in_review", updatedAt: now })
      .where(eq(appListingSubmissions.id, submission.id));
    await tx.insert(appListingReviewEvents).values({
      id: createUuidV7(now.getTime() + 1),
      submissionId: submission.id,
      actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "assigned",
      reasonCode: "reviewer_claimed",
      note: reason,
      evidence: { assignmentId },
      createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.staffPrincipalId,
      subjectStaffId: null,
      action: "globe.play.listing.review.claim",
      reason,
      metadata: { submissionId: submission.id, assignmentId },
      now: now
    });

    return { assignmentId, submissionId: submission.id, status: "active" };
  });
}



function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export type ListingReviewFindingInput = {
  submissionId: string;
  staffPrincipalId: string;
  idempotencyKey: string;
  reasonCode: string;
  note: string;
  evidence?: Record<string, unknown>;
  now?: Date;
  auditKeyring: StaffAuditKeyring;
};

export class ListingReviewFindingError extends Error {
  constructor(readonly code: ListingReviewAssignmentErrorCode, message: string) {
    super(message);
    this.name = "ListingReviewFindingError";
  }
}

export async function recordListingReviewFinding(
  db: Database,
  input: ListingReviewFindingInput
): Promise<{ eventId: string; submissionId: string; status: "recorded"; replayed: boolean }> {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reasonCode = typeof input.reasonCode === "string" ? input.reasonCode.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  const evidence = input.evidence ?? {};
  let evidenceJson = "";
  try { evidenceJson = stableJson(evidence); } catch { evidenceJson = ""; }
  if (!isUuidV7(input.submissionId) || !isUuidV7(input.staffPrincipalId) ||
      key.length < 16 || key.length > 128 ||
      !/^[a-z][a-z0-9_.-]{1,47}$/.test(reasonCode) ||
      note.length < 1 || note.length > 10000 ||
      !evidence || typeof evidence !== "object" || Array.isArray(evidence) ||
      !evidenceJson || new TextEncoder().encode(evidenceJson).byteLength > 16384 ||
      Number.isNaN(now.getTime())) {
    throw new ListingReviewFindingError("INVALID_INPUT", "A valid idempotency key, reason code, note and bounded evidence object are required.");
  }

  return db.transaction(async (tx) => {
    const [submission] = await tx.select({ id: appListingSubmissions.id })
      .from(appListingSubmissions)
      .where(eq(appListingSubmissions.id, input.submissionId))
      .limit(1)
      .for("update");
    if (!submission) throw new ListingReviewFindingError("NOT_FOUND", "The listing submission was not found.");

    const [prior] = await tx.select({
      id: appListingReviewEvents.id,
      eventType: appListingReviewEvents.eventType,
      reasonCode: appListingReviewEvents.reasonCode,
      note: appListingReviewEvents.note,
      evidence: appListingReviewEvents.evidence
    }).from(appListingReviewEvents)
      .where(and(
        eq(appListingReviewEvents.submissionId, submission.id),
        eq(appListingReviewEvents.actorStaffPrincipalId, input.staffPrincipalId),
        eq(appListingReviewEvents.idempotencyKey, key)
      ))
      .limit(1);
    if (prior) {
      const same = prior.eventType === "finding" &&
        prior.reasonCode === reasonCode && prior.note === note &&
        stableJson(prior.evidence) === evidenceJson;
      if (!same) throw new ListingReviewFindingError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different review finding.");
      return { eventId: prior.id, submissionId: submission.id, status: "recorded", replayed: true };
    }

    const [assignment] = await tx.select({ id: appListingReviewAssignments.id })
      .from(appListingReviewAssignments)
      .where(and(
        eq(appListingReviewAssignments.submissionId, submission.id),
        eq(appListingReviewAssignments.reviewerStaffPrincipalId, input.staffPrincipalId),
        eq(appListingReviewAssignments.status, "active")
      ))
      .limit(1);
    if (!assignment) throw new ListingReviewFindingError("NOT_ASSIGNED", "An active reviewer assignment is required to record findings.");

    const eventId = createUuidV7(now.getTime());
    await tx.insert(appListingReviewEvents).values({
      id: eventId,
      submissionId: submission.id,
      actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "finding",
      reasonCode,
      note,
      evidence,
      idempotencyKey: key,
      createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.staffPrincipalId,
      subjectStaffId: null,
      action: "globe.play.listing.review.finding",
      reason: note.slice(0, 1000),
      metadata: { submissionId: submission.id, eventId, reasonCode },
      now: now
    });
    return { eventId, submissionId: submission.id, status: "recorded", replayed: false };
  });
}


export type ListingReviewChangesRequestedInput = {
  submissionId: string;
  staffPrincipalId: string;
  idempotencyKey: string;
  reasonCode: string;
  note: string;
  now?: Date;
  auditKeyring: StaffAuditKeyring;
};

export class ListingReviewChangesRequestedError extends Error {
  constructor(readonly code: ListingReviewAssignmentErrorCode | "DRAFT_EXISTS", message: string) {
    super(message);
    this.name = "ListingReviewChangesRequestedError";
  }
}

/**
 * Completes the current review assignment and creates new editable draft
 * revisions copied from the immutable submitted revision set. The original
 * submission envelope, snapshot, membership and submitted revisions are never
 * reopened or mutated.
 */
export async function requestListingChanges(
  db: Database,
  input: ListingReviewChangesRequestedInput
): Promise<{ submissionId: string; status: "changes_requested"; draftRevisionIds: string[]; replayed: boolean }> {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reasonCode = typeof input.reasonCode === "string" ? input.reasonCode.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!isUuidV7(input.submissionId) || !isUuidV7(input.staffPrincipalId) ||
      key.length < 16 || key.length > 128 ||
      !/^[a-z][a-z0-9_.-]{1,47}$/.test(reasonCode) ||
      note.length < 8 || note.length > 10000 || Number.isNaN(now.getTime())) {
    throw new ListingReviewChangesRequestedError("INVALID_INPUT", "A valid idempotency key, reason code and meaningful change request note are required.");
  }

  return db.transaction(async (tx) => {
    const [submission] = await tx.select({
      id: appListingSubmissions.id,
      appId: appListingSubmissions.appId,
      status: appListingSubmissions.status,
      submittedByCanonicalUserId: appListingSubmissions.submittedByCanonicalUserId
    }).from(appListingSubmissions)
      .where(eq(appListingSubmissions.id, input.submissionId))
      .limit(1)
      .for("update");
    if (!submission) throw new ListingReviewChangesRequestedError("NOT_FOUND", "The listing submission was not found.");

    const [prior] = await tx.select({
      id: appListingReviewEvents.id,
      eventType: appListingReviewEvents.eventType,
      reasonCode: appListingReviewEvents.reasonCode,
      note: appListingReviewEvents.note,
      evidence: appListingReviewEvents.evidence
    }).from(appListingReviewEvents)
      .where(and(
        eq(appListingReviewEvents.submissionId, submission.id),
        eq(appListingReviewEvents.actorStaffPrincipalId, input.staffPrincipalId),
        eq(appListingReviewEvents.idempotencyKey, key)
      )).limit(1);
    if (prior) {
      if (prior.eventType !== "changes_requested" || prior.reasonCode !== reasonCode || prior.note !== note) {
        throw new ListingReviewChangesRequestedError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for another review action.");
      }
      const draftRevisionIds = Array.isArray(prior.evidence?.draftRevisionIds)
        ? prior.evidence.draftRevisionIds.filter((value): value is string => typeof value === "string")
        : [];
      return { submissionId: submission.id, status: "changes_requested", draftRevisionIds, replayed: true };
    }
    if (submission.status !== "in_review") {
      throw new ListingReviewChangesRequestedError("INVALID_STATE", "Changes can only be requested for a listing currently under review.");
    }
    const [assignment] = await tx.select({ id: appListingReviewAssignments.id })
      .from(appListingReviewAssignments)
      .where(and(
        eq(appListingReviewAssignments.submissionId, submission.id),
        eq(appListingReviewAssignments.reviewerStaffPrincipalId, input.staffPrincipalId),
        eq(appListingReviewAssignments.status, "active")
      )).limit(1);
    if (!assignment) throw new ListingReviewChangesRequestedError("NOT_ASSIGNED", "An active reviewer assignment is required.");

    const [app] = await tx.select({ id: apps.id }).from(apps)
      .where(eq(apps.id, submission.appId)).limit(1).for("update");
    if (!app) throw new ListingReviewChangesRequestedError("NOT_FOUND", "The listing app was not found.");

    const memberships = await tx.select({
      revisionId: appListingSubmissionRevisions.revisionId,
      contentLocale: appListingSubmissionRevisions.contentLocale
    }).from(appListingSubmissionRevisions)
      .where(eq(appListingSubmissionRevisions.submissionId, submission.id));
    if (memberships.length === 0 || memberships.length > 8) {
      throw new ListingReviewChangesRequestedError("INVALID_STATE", "The immutable submission revision set is incomplete.");
    }
    const oldIds = memberships.map((row) => row.revisionId);
    const oldRevisions = await tx.select().from(appListingRevisions)
      .where(inArray(appListingRevisions.id, oldIds));
    if (oldRevisions.length !== memberships.length) {
      throw new ListingReviewChangesRequestedError("INVALID_STATE", "The submitted revision set could not be reconstructed.");
    }

    const locales = oldRevisions.map((revision) => revision.contentLocale);
    const existingDrafts = await tx.select({ id: appListingRevisions.id })
      .from(appListingRevisions)
      .where(and(eq(appListingRevisions.appId, submission.appId), eq(appListingRevisions.status, "draft"), inArray(appListingRevisions.contentLocale, locales)));
    if (existingDrafts.length > 0) {
      throw new ListingReviewChangesRequestedError("DRAFT_EXISTS", "A draft already exists for one of the submitted locales; automatic revision creation is blocked to avoid overwriting developer work.");
    }

    const oldCategories = await tx.select().from(appListingRevisionCategories)
      .where(inArray(appListingRevisionCategories.revisionId, oldIds));
    const oldMedia = await tx.select().from(appListingRevisionMedia)
      .where(inArray(appListingRevisionMedia.revisionId, oldIds));
    const oldTargets = await tx.select().from(appListingPlatformTargets)
      .where(inArray(appListingPlatformTargets.revisionId, oldIds));

    const draftIdByOldId = new Map<string, string>();
    const draftRevisionIds: string[] = [];
    for (const old of oldRevisions) {
      const [latest] = await tx.select({ revisionNumber: appListingRevisions.revisionNumber })
        .from(appListingRevisions)
        .where(and(eq(appListingRevisions.appId, submission.appId), eq(appListingRevisions.contentLocale, old.contentLocale)))
        .orderBy(desc(appListingRevisions.revisionNumber)).limit(1);
      const draftId = createUuidV7(now.getTime() + draftRevisionIds.length);
      draftIdByOldId.set(old.id, draftId);
      draftRevisionIds.push(draftId);
      await tx.insert(appListingRevisions).values({
        id: draftId,
        appId: old.appId,
        revisionNumber: (latest?.revisionNumber ?? old.revisionNumber) + 1,
        contentLocale: old.contentLocale,
        name: old.name,
        tagline: old.tagline,
        description: old.description,
        websiteUrl: old.websiteUrl,
        privacyPolicyUrl: old.privacyPolicyUrl,
        supportUrl: old.supportUrl,
        contentRating: old.contentRating,
        privacyDisclosure: old.privacyDisclosure,
        rightsConfirmed: old.rightsConfirmed,
        metadataChecksum: old.metadataChecksum,
        status: "draft",
        submittedByCanonicalUserId: null,
        decisionCode: null,
        decisionNote: null,
        submittedAt: null,
        reviewedAt: null,
        publishedAt: null,
        createdAt: now,
        updatedAt: now
      });
    }

    if (oldCategories.length) await tx.insert(appListingRevisionCategories).values(oldCategories.map((row) => ({
      revisionId: draftIdByOldId.get(row.revisionId)!,
      categoryId: row.categoryId
    })));
    if (oldMedia.length) await tx.insert(appListingRevisionMedia).values(oldMedia.map((row, index) => ({
      id: createUuidV7(now.getTime() + 20 + index),
      revisionId: draftIdByOldId.get(row.revisionId)!,
      mediaType: row.mediaType,
      objectVersionId: row.objectVersionId,
      altText: row.altText,
      sortOrder: row.sortOrder,
      createdAt: now
    })));
    if (oldTargets.length) await tx.insert(appListingPlatformTargets).values(oldTargets.map((row, index) => ({
      id: createUuidV7(now.getTime() + 40 + index),
      revisionId: draftIdByOldId.get(row.revisionId)!,
      platform: row.platform,
      architecture: row.architecture,
      minimumOsVersion: row.minimumOsVersion,
      maximumOsVersion: row.maximumOsVersion,
      availabilityStatus: row.availabilityStatus,
      regionAllowlist: row.regionAllowlist,
      deviceFamilies: row.deviceFamilies
    })));

    await tx.update(appListingReviewAssignments)
      .set({ status: "completed", completedAt: now })
      .where(eq(appListingReviewAssignments.id, assignment.id));
    await tx.update(appListingSubmissions)
      .set({
        status: "changes_requested",
        reviewedByStaffPrincipalId: input.staffPrincipalId,
        reviewedAt: now,
        decisionCode: reasonCode,
        decisionNote: note,
        updatedAt: now
      })
      .where(eq(appListingSubmissions.id, submission.id));
    await tx.insert(appListingReviewEvents).values({
      id: createUuidV7(now.getTime() + 100),
      submissionId: submission.id,
      actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "changes_requested",
      reasonCode,
      note,
      evidence: { draftRevisionIds },
      idempotencyKey: key,
      createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.staffPrincipalId,
      subjectStaffId: null,
      action: "globe.play.listing.review.request_changes",
      reason: note.slice(0, 1000),
      metadata: { submissionId: submission.id, draftRevisionIds, reasonCode },
      now: now
    });
    await createMarketplaceNotificationInTransaction(tx, {
      recipientCanonicalUserId: submission.submittedByCanonicalUserId,
      eventType: "listing.review.changes_requested",
      category: "review",
      classification: "optional",
      title: "Your app listing needs changes",
      body: "The listing review has requested changes. Open the developer console to review the requested next steps.",
      idempotencyKey: "listing-review-changes-requested:" + submission.id,
      now
    });
    return { submissionId: submission.id, status: "changes_requested", draftRevisionIds, replayed: false };
  });
}


export type ListingReviewDecision = "approved" | "rejected";
export class ListingReviewDecisionError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "INVALID_STATE" | "NOT_ASSIGNED" | "FOUR_EYES_REQUIRED" | "IDEMPOTENCY_CONFLICT", message: string) {
    super(message);
    this.name = "ListingReviewDecisionError";
  }
}

/**
 * Records an independent, TOTP-gated listing decision. The approval authority
 * must be distinct from the assigned reviewer who recorded findings.
 * Listing approval does not authorize artifact scanning, release approval,
 * publication projection changes, or distribution.
 */
export async function decideListingReview(
  db: Database,
  input: {
    submissionId: string;
    approverStaffPrincipalId: string;
    idempotencyKey: string;
    decision: ListingReviewDecision;
    reasonCode: string;
    note: string;
    now?: Date;
    auditKeyring: StaffAuditKeyring;
  }
): Promise<{ submissionId: string; status: ListingReviewDecision; eventId: string; replayed: boolean }> {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reasonCode = typeof input.reasonCode === "string" ? input.reasonCode.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!isUuidV7(input.submissionId) || !isUuidV7(input.approverStaffPrincipalId) ||
      key.length < 16 || key.length > 128 ||
      (input.decision !== "approved" && input.decision !== "rejected") ||
      !/^[a-z][a-z0-9_.-]{1,47}$/.test(reasonCode) ||
      note.length < 8 || note.length > 10000 || Number.isNaN(now.getTime())) {
    throw new ListingReviewDecisionError("INVALID_INPUT", "A valid decision, idempotency key, reason code and meaningful decision note are required.");
  }

  return db.transaction(async (tx) => {
    const [submission] = await tx.select({
      id: appListingSubmissions.id,
      appId: appListingSubmissions.appId,
      status: appListingSubmissions.status,
      submittedByCanonicalUserId: appListingSubmissions.submittedByCanonicalUserId
    }).from(appListingSubmissions)
      .where(eq(appListingSubmissions.id, input.submissionId))
      .limit(1)
      .for("update");
    if (!submission) throw new ListingReviewDecisionError("NOT_FOUND", "The listing submission was not found.");

    const [prior] = await tx.select({
      id: appListingReviewEvents.id,
      eventType: appListingReviewEvents.eventType,
      reasonCode: appListingReviewEvents.reasonCode,
      note: appListingReviewEvents.note
    }).from(appListingReviewEvents)
      .where(and(
        eq(appListingReviewEvents.submissionId, submission.id),
        eq(appListingReviewEvents.actorStaffPrincipalId, input.approverStaffPrincipalId),
        eq(appListingReviewEvents.idempotencyKey, key)
      )).limit(1);
    if (prior) {
      if (prior.eventType !== input.decision || prior.reasonCode !== reasonCode || prior.note !== note) {
        throw new ListingReviewDecisionError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for another review action.");
      }
      return { submissionId: submission.id, status: input.decision, eventId: prior.id, replayed: true };
    }
    if (submission.status !== "in_review") {
      throw new ListingReviewDecisionError("INVALID_STATE", "Only a listing currently under review can receive a final decision.");
    }

    const [assignment] = await tx.select({
      id: appListingReviewAssignments.id,
      reviewerStaffPrincipalId: appListingReviewAssignments.reviewerStaffPrincipalId
    }).from(appListingReviewAssignments)
      .where(and(
        eq(appListingReviewAssignments.submissionId, submission.id),
        eq(appListingReviewAssignments.status, "active")
      )).limit(1);
    if (!assignment) throw new ListingReviewDecisionError("NOT_ASSIGNED", "An active reviewer assignment is required.");
    if (assignment.reviewerStaffPrincipalId === input.approverStaffPrincipalId) {
      throw new ListingReviewDecisionError("FOUR_EYES_REQUIRED", "The listing approver must be a different staff principal from the assigned reviewer.");
    }

    const [finding] = await tx.select({ id: appListingReviewEvents.id })
      .from(appListingReviewEvents)
      .where(and(
        eq(appListingReviewEvents.submissionId, submission.id),
        eq(appListingReviewEvents.actorStaffPrincipalId, assignment.reviewerStaffPrincipalId),
        eq(appListingReviewEvents.eventType, "finding")
      )).limit(1);
    if (!finding) {
      throw new ListingReviewDecisionError("FOUR_EYES_REQUIRED", "The assigned reviewer must record at least one finding before an independent decision.");
    }

    const revisions = await tx.select({ revisionId: appListingSubmissionRevisions.revisionId })
      .from(appListingSubmissionRevisions)
      .where(eq(appListingSubmissionRevisions.submissionId, submission.id));
    if (revisions.length === 0 || revisions.length > 8) {
      throw new ListingReviewDecisionError("INVALID_STATE", "The immutable submitted revision set is incomplete.");
    }
    const revisionIds = revisions.map((row) => row.revisionId);
    const [app] = await tx.select({ id: apps.id }).from(apps)
      .where(eq(apps.id, submission.appId)).limit(1).for("update");
    if (!app) throw new ListingReviewDecisionError("NOT_FOUND", "The listing app was not found.");

    await tx.update(appListingSubmissions).set({
      status: input.decision,
      reviewedByStaffPrincipalId: input.approverStaffPrincipalId,
      reviewedAt: now,
      decisionCode: reasonCode,
      decisionNote: note,
      updatedAt: now
    }).where(eq(appListingSubmissions.id, submission.id));
    await tx.update(appListingRevisions).set({
      status: input.decision,
      reviewedByStaffPrincipalId: input.approverStaffPrincipalId,
      reviewedAt: now,
      decisionCode: reasonCode,
      decisionNote: note,
      updatedAt: now
    }).where(inArray(appListingRevisions.id, revisionIds));
    await tx.update(appListingReviewAssignments).set({
      status: "completed",
      completedAt: now
    }).where(eq(appListingReviewAssignments.id, assignment.id));

    const eventId = createUuidV7(now.getTime());
    await tx.insert(appListingReviewEvents).values({
      id: eventId,
      submissionId: submission.id,
      actorStaffPrincipalId: input.approverStaffPrincipalId,
      eventType: input.decision,
      reasonCode,
      note,
      evidence: { reviewerStaffPrincipalId: assignment.reviewerStaffPrincipalId, revisionIds },
      idempotencyKey: key,
      createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.approverStaffPrincipalId,
      subjectStaffId: assignment.reviewerStaffPrincipalId,
      action: "globe.play.listing." + input.decision,
      reason: note.slice(0, 1000),
      metadata: { submissionId: submission.id, reasonCode, revisionIds },
      now: now
    });
    await createMarketplaceNotificationInTransaction(tx, {
      recipientCanonicalUserId: submission.submittedByCanonicalUserId,
      eventType: "listing.review." + input.decision,
      category: "review",
      classification: "optional",
      title: input.decision === "approved" ? "Your app listing was approved" : "Your app listing was not approved",
      body: input.decision === "approved"
        ? "Your app listing passed its review. Continue in the developer console for the next steps."
        : "Your app listing review is complete. Open the developer console to review the decision and next steps.",
      idempotencyKey: "listing-review-decision:" + submission.id,
      now
    });
    return { submissionId: submission.id, status: input.decision, eventId, replayed: false };
  });
}
