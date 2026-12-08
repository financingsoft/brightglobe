import { and, eq } from "drizzle-orm";
import type { Database } from "./db/client.js";
import {
  appListingReviewAssignments,
  appListingReviewEvents,
  appListingSubmissions
} from "./db/marketplace-schema.js";
import { createUuidV7, isUuidV7 } from "./identity/ids.js";

export type ListingReviewAssignmentErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "INVALID_STATE"
  | "ALREADY_ASSIGNED";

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
      status: appListingSubmissions.status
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

    return { assignmentId, submissionId: submission.id, status: "active" };
  });
}
