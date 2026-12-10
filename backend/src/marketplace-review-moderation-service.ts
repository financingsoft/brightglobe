import { and, desc, eq } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { reviewModerationAssignments, reviewModerationEvents, reviewRevisions, reviews } from "./db/marketplace-schema.js";
import { staffAuditEvents } from "./db/schema.js";
import { createUuidV7, isUuidV7 } from "./identity/ids.js";

export class ReviewModerationAssignmentError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "INVALID_STATE" | "ALREADY_ASSIGNED" | "IDEMPOTENCY_CONFLICT", message: string) {
    super(message);
    this.name = "ReviewModerationAssignmentError";
  }
}

export async function claimReviewModeration(db: Database, input: { reviewId: string; staffPrincipalId: string; reason: string; idempotencyKey: string; now?: Date }): Promise<{ assignmentId: string; reviewId: string; revisionId: string; status: "active"; replayed: boolean }> {
  const now = input.now ?? new Date();
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  if (!isUuidV7(input.reviewId) || !isUuidV7(input.staffPrincipalId) || reason.length < 8 || reason.length > 1000 || key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key) || Number.isNaN(now.getTime())) {
    throw new ReviewModerationAssignmentError("INVALID_INPUT", "A valid review, staff principal, claim reason and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [review] = await tx.select({ id: reviews.id, status: reviews.status, pendingRevisionId: reviews.pendingRevisionId }).from(reviews).where(eq(reviews.id, input.reviewId)).limit(1).for("update");
    if (!review) throw new ReviewModerationAssignmentError("NOT_FOUND", "The review was not found.");
    if (!review.pendingRevisionId || !["pending", "published"].includes(review.status)) throw new ReviewModerationAssignmentError("INVALID_STATE", "The review has no pending revision to moderate.");
    const [revision] = await tx.select({ id: reviewRevisions.id, moderationStatus: reviewRevisions.moderationStatus }).from(reviewRevisions).where(and(eq(reviewRevisions.id, review.pendingRevisionId), eq(reviewRevisions.reviewId, review.id))).limit(1);
    if (!revision || revision.moderationStatus !== "pending") throw new ReviewModerationAssignmentError("INVALID_STATE", "The pending review revision is no longer awaiting moderation.");
    const [prior] = await tx.select({ id: reviewModerationEvents.id, eventType: reviewModerationEvents.eventType, note: reviewModerationEvents.note }).from(reviewModerationEvents).where(and(eq(reviewModerationEvents.reviewId, review.id), eq(reviewModerationEvents.actorStaffPrincipalId, input.staffPrincipalId), eq(reviewModerationEvents.idempotencyKey, key))).limit(1);
    if (prior) {
      if (prior.eventType !== "assigned" || prior.note !== reason) throw new ReviewModerationAssignmentError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for another review action.");
      const [existing] = await tx.select({ id: reviewModerationAssignments.id, status: reviewModerationAssignments.status }).from(reviewModerationAssignments).where(and(eq(reviewModerationAssignments.reviewId, review.id), eq(reviewModerationAssignments.revisionId, revision.id), eq(reviewModerationAssignments.reviewerStaffPrincipalId, input.staffPrincipalId))).orderBy(desc(reviewModerationAssignments.assignedAt)).limit(1);
      if (!existing || existing.status !== "active") throw new ReviewModerationAssignmentError("INVALID_STATE", "The original review assignment is no longer active.");
      return { assignmentId: existing.id, reviewId: review.id, revisionId: revision.id, status: "active", replayed: true };
    }
    const [active] = await tx.select({ id: reviewModerationAssignments.id, reviewerStaffPrincipalId: reviewModerationAssignments.reviewerStaffPrincipalId }).from(reviewModerationAssignments).where(and(eq(reviewModerationAssignments.revisionId, revision.id), eq(reviewModerationAssignments.status, "active"))).limit(1);
    if (active) {
      if (active.reviewerStaffPrincipalId === input.staffPrincipalId) return { assignmentId: active.id, reviewId: review.id, revisionId: revision.id, status: "active", replayed: true };
      throw new ReviewModerationAssignmentError("ALREADY_ASSIGNED", "This review revision is already assigned to another reviewer.");
    }
    const assignmentId = createUuidV7(now.getTime());
    await tx.insert(reviewModerationAssignments).values({ id: assignmentId, reviewId: review.id, revisionId: revision.id, reviewerStaffPrincipalId: input.staffPrincipalId, assignedByStaffPrincipalId: input.staffPrincipalId, status: "active", assignedAt: now, completedAt: null, reason });
    await tx.insert(reviewModerationEvents).values({ id: createUuidV7(now.getTime() + 1), reviewId: review.id, revisionId: revision.id, actorStaffPrincipalId: input.staffPrincipalId, eventType: "assigned", reasonCode: "reviewer_claimed", note: reason, evidence: {}, idempotencyKey: key, createdAt: now });
    await tx.insert(staffAuditEvents).values({ id: createUuidV7(now.getTime() + 2), actorStaffId: input.staffPrincipalId, subjectStaffId: null, action: "globe.play.review.claim", reason, metadata: { reviewId: review.id, revisionId: revision.id, assignmentId }, createdAt: now });
    return { assignmentId, reviewId: review.id, revisionId: revision.id, status: "active", replayed: false };
  });
}

export type ReviewModerationDecision = "approved" | "rejected";

export class ReviewModerationDecisionError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "INVALID_STATE" | "NOT_ASSIGNED" | "FINDING_REQUIRED" | "IDEMPOTENCY_CONFLICT", message: string) {
    super(message);
    this.name = "ReviewModerationDecisionError";
  }
}

const REVIEW_REASON_CODES = new Set(["spam_or_advertising", "off_topic_or_not_firsthand", "abusive_or_hateful", "threat_or_violence", "personal_or_sensitive_data", "impersonation_or_fraud", "illegal_or_dangerous_content", "sexual_or_exploitative_content", "copyright_or_ip", "undisclosed_publisher_affiliation", "coordinated_rating_manipulation", "other_policy_violation"]);

export async function recordReviewModerationFinding(db: Database, input: { reviewId: string; staffPrincipalId: string; idempotencyKey: string; reasonCode: string; note: string; now?: Date }): Promise<{ eventId: string; replayed: boolean }> {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reasonCode = typeof input.reasonCode === "string" ? input.reasonCode.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!isUuidV7(input.reviewId) || !isUuidV7(input.staffPrincipalId) || key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key) || !/^[a-z][a-z0-9_.-]{1,47}$/.test(reasonCode) || note.length < 1 || note.length > 10000 || Number.isNaN(now.getTime())) throw new ReviewModerationDecisionError("INVALID_INPUT", "A valid review, idempotency key, finding code and note are required.");
  return db.transaction(async (tx) => {
    const [review] = await tx.select({ id: reviews.id, pendingRevisionId: reviews.pendingRevisionId }).from(reviews).where(eq(reviews.id, input.reviewId)).limit(1).for("update");
    if (!review) throw new ReviewModerationDecisionError("NOT_FOUND", "The review was not found.");
    if (!review.pendingRevisionId) throw new ReviewModerationDecisionError("INVALID_STATE", "The review has no pending revision.");
    const [prior] = await tx.select({ id: reviewModerationEvents.id, eventType: reviewModerationEvents.eventType, reasonCode: reviewModerationEvents.reasonCode, note: reviewModerationEvents.note }).from(reviewModerationEvents).where(and(eq(reviewModerationEvents.reviewId, review.id), eq(reviewModerationEvents.revisionId, review.pendingRevisionId), eq(reviewModerationEvents.actorStaffPrincipalId, input.staffPrincipalId), eq(reviewModerationEvents.idempotencyKey, key))).limit(1);
    if (prior) {
      if (prior.eventType !== "finding" || prior.reasonCode !== reasonCode || prior.note !== note) throw new ReviewModerationDecisionError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for another review action.");
      return { eventId: prior.id, replayed: true };
    }
    const [assignment] = await tx.select({ id: reviewModerationAssignments.id }).from(reviewModerationAssignments).where(and(eq(reviewModerationAssignments.reviewId, review.id), eq(reviewModerationAssignments.revisionId, review.pendingRevisionId), eq(reviewModerationAssignments.reviewerStaffPrincipalId, input.staffPrincipalId), eq(reviewModerationAssignments.status, "active"))).limit(1);
    if (!assignment) throw new ReviewModerationDecisionError("NOT_ASSIGNED", "An active reviewer assignment is required to record findings.");
    const eventId = createUuidV7(now.getTime());
    await tx.insert(reviewModerationEvents).values({ id: eventId, reviewId: review.id, revisionId: review.pendingRevisionId, actorStaffPrincipalId: input.staffPrincipalId, eventType: "finding", reasonCode, note, evidence: {}, idempotencyKey: key, createdAt: now });
    await tx.insert(staffAuditEvents).values({ id: createUuidV7(now.getTime() + 1), actorStaffId: input.staffPrincipalId, subjectStaffId: null, action: "globe.play.review.finding", reason: note.slice(0, 1000), metadata: { reviewId: review.id, revisionId: review.pendingRevisionId, reasonCode }, createdAt: now });
    return { eventId, replayed: false };
  });
}

export async function decideReviewModeration(db: Database, input: { reviewId: string; staffPrincipalId: string; idempotencyKey: string; decision: ReviewModerationDecision; reasonCode: string; note: string; now?: Date }): Promise<{ reviewId: string; revisionId: string; status: "published" | "rejected"; eventId: string; replayed: boolean }> {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reasonCode = typeof input.reasonCode === "string" ? input.reasonCode.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!isUuidV7(input.reviewId) || !isUuidV7(input.staffPrincipalId) || key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key) || (input.decision !== "approved" && input.decision !== "rejected") || !REVIEW_REASON_CODES.has(reasonCode) || note.length < 8 || note.length > 10000 || Number.isNaN(now.getTime())) throw new ReviewModerationDecisionError("INVALID_INPUT", "A valid decision, idempotency key, policy reason and meaningful note are required.");
  return db.transaction(async (tx) => {
    const [review] = await tx.select({ id: reviews.id, status: reviews.status, publishedRevisionId: reviews.publishedRevisionId, pendingRevisionId: reviews.pendingRevisionId, publishedAt: reviews.publishedAt }).from(reviews).where(eq(reviews.id, input.reviewId)).limit(1).for("update");
    if (!review) throw new ReviewModerationDecisionError("NOT_FOUND", "The review was not found.");
    const [prior] = await tx.select({ id: reviewModerationEvents.id, eventType: reviewModerationEvents.eventType, reasonCode: reviewModerationEvents.reasonCode, note: reviewModerationEvents.note, revisionId: reviewModerationEvents.revisionId }).from(reviewModerationEvents).where(and(eq(reviewModerationEvents.reviewId, review.id), eq(reviewModerationEvents.actorStaffPrincipalId, input.staffPrincipalId), eq(reviewModerationEvents.idempotencyKey, key))).limit(1);
    if (prior) {
      if (prior.eventType !== input.decision || prior.reasonCode !== reasonCode || prior.note !== note) throw new ReviewModerationDecisionError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for another review action.");
      return { reviewId: review.id, revisionId: prior.revisionId, status: input.decision === "approved" ? "published" : (review.publishedRevisionId ? "published" : "rejected"), eventId: prior.id, replayed: true };
    }
    if (!review.pendingRevisionId || !["pending", "published"].includes(review.status)) throw new ReviewModerationDecisionError("INVALID_STATE", "The review has no pending revision awaiting a decision.");
    const revisionId = review.pendingRevisionId;
    const [assignment] = await tx.select({ id: reviewModerationAssignments.id }).from(reviewModerationAssignments).where(and(eq(reviewModerationAssignments.reviewId, review.id), eq(reviewModerationAssignments.revisionId, revisionId), eq(reviewModerationAssignments.reviewerStaffPrincipalId, input.staffPrincipalId), eq(reviewModerationAssignments.status, "active"))).limit(1);
    if (!assignment) throw new ReviewModerationDecisionError("NOT_ASSIGNED", "An active assignment to this staff principal is required.");
    const [finding] = await tx.select({ id: reviewModerationEvents.id }).from(reviewModerationEvents).where(and(eq(reviewModerationEvents.reviewId, review.id), eq(reviewModerationEvents.revisionId, revisionId), eq(reviewModerationEvents.actorStaffPrincipalId, input.staffPrincipalId), eq(reviewModerationEvents.eventType, "finding"))).limit(1);
    if (!finding) throw new ReviewModerationDecisionError("FINDING_REQUIRED", "Record at least one moderation finding before the final decision.");
    await tx.update(reviewRevisions).set({ moderationStatus: input.decision, reviewedByStaffPrincipalId: input.staffPrincipalId, decisionCode: reasonCode, reviewedAt: now }).where(and(eq(reviewRevisions.id, revisionId), eq(reviewRevisions.moderationStatus, "pending")));
    const nextStatus = input.decision === "approved" ? "published" : (review.publishedRevisionId ? "published" : "rejected");
    await tx.update(reviews).set({ status: nextStatus, publishedRevisionId: input.decision === "approved" ? revisionId : review.publishedRevisionId, pendingRevisionId: null, publishedAt: input.decision === "approved" ? (review.publishedAt ?? now) : review.publishedAt, updatedAt: now }).where(eq(reviews.id, review.id));
    await tx.update(reviewModerationAssignments).set({ status: "completed", completedAt: now }).where(eq(reviewModerationAssignments.id, assignment.id));
    const eventId = createUuidV7(now.getTime());
    await tx.insert(reviewModerationEvents).values({ id: eventId, reviewId: review.id, revisionId, actorStaffPrincipalId: input.staffPrincipalId, eventType: input.decision, reasonCode, note, evidence: {}, idempotencyKey: key, createdAt: now });
    await tx.insert(staffAuditEvents).values({ id: createUuidV7(now.getTime() + 1), actorStaffId: input.staffPrincipalId, subjectStaffId: null, action: "globe.play.review." + input.decision, reason: note.slice(0, 1000), metadata: { reviewId: review.id, revisionId, reasonCode, status: nextStatus }, createdAt: now });
    return { reviewId: review.id, revisionId, status: nextStatus, eventId, replayed: false };
  });
}
