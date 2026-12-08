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
    return { eventId, submissionId: submission.id, status: "recorded", replayed: false };
  });
}
