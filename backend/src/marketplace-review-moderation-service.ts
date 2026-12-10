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
