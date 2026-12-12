import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { apps, auditEvents, developerMemberships, marketplaceAnalyticsEvents, moderationCases, reviewAppeals, reviewModerationAssignments, reviewRevisions, reviews, reviewVotes } from "./db/marketplace-schema.js";
import { applyReviewRatingTransition, emitReviewProjectionEvent } from "./marketplace-review-moderation-service.js";
import { createUuidV7, isUuidV7 } from "./identity/ids.js";
import { buildTrustedMarketplaceAnalyticsEvent } from "./marketplace/round-10-analytics-event.js";

export type MarketplaceReviewErrorCode = "INVALID_INPUT" | "NOT_FOUND" | "CONFLICT" | "INVALID_STATE";
export class MarketplaceReviewError extends Error {
  constructor(readonly code: MarketplaceReviewErrorCode, message: string) {
    super(message);
    this.name = "MarketplaceReviewError";
  }
}

function validateText(input: { appId?: string; reviewId?: string; canonicalUserId: string; rating?: number; title?: string | null; body?: string }) {
  if (!isUuidV7(input.canonicalUserId) ||
      (input.appId !== undefined && !isUuidV7(input.appId)) ||
      (input.reviewId !== undefined && !isUuidV7(input.reviewId)) ||
      (input.rating !== undefined && (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5)) ||
      (input.title !== undefined && input.title !== null && (typeof input.title !== "string" || input.title.trim().length > 160)) ||
      (input.body !== undefined && (typeof input.body !== "string" || input.body.trim().length < 1 || input.body.trim().length > 5000))) {
    throw new MarketplaceReviewError("INVALID_INPUT", "Review fields or canonical identifiers are invalid.");
  }
}

async function createModerationCase(tx: Parameters<Parameters<Database["transaction"]>[0]>[0], reviewId: string, userId: string, revisionId: string, now: Date) {
  const details = "Review revision " + revisionId + " submitted for moderation.";
  const [existing] = await tx.select({ id: moderationCases.id }).from(moderationCases)
    .where(and(
      eq(moderationCases.targetType, "review"),
      eq(moderationCases.targetId, reviewId),
      inArray(moderationCases.status, ["open", "investigating"])
    )).limit(1).for("update");
  if (existing) {
    await tx.update(moderationCases).set({ details, updatedAt: now }).where(eq(moderationCases.id, existing.id));
    return;
  }
  await tx.insert(moderationCases).values({
    id: createUuidV7(now.getTime() + 2),
    targetType: "review",
    targetId: reviewId,
    reporterCanonicalUserId: userId,
    reasonCode: "review_submitted",
    details,
    status: "open",
    createdAt: now,
    updatedAt: now
  });
}

export async function submitMarketplaceReview(db: Database, input: {
  appId: string; canonicalUserId: string; rating: number; title?: string | null; body: string; now?: Date;
}) {
  validateText(input);
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) throw new MarketplaceReviewError("INVALID_INPUT", "A valid timestamp is required.");
  return db.transaction(async (tx) => {
    const [app] = await tx.select({ id: apps.id, developerId: apps.developerId }).from(apps)
      .where(and(eq(apps.id, input.appId), eq(apps.status, "published"))).limit(1);
    if (!app) throw new MarketplaceReviewError("NOT_FOUND", "The published app was not found.");
    const [prior] = await tx.select({
      id: reviews.id, status: reviews.status, repostAllowedAt: reviews.repostAllowedAt
    }).from(reviews)
      .where(and(eq(reviews.appId, input.appId), eq(reviews.canonicalUserId, input.canonicalUserId)))
      .orderBy(desc(reviews.createdAt)).limit(1);
    if (prior) {
      if (prior.status === "hidden" || prior.status === "removed") {
        throw new MarketplaceReviewError("INVALID_STATE", "A hidden or removed review cannot be bypassed by submitting another review.");
      }
      if (prior.repostAllowedAt === null) {
        throw new MarketplaceReviewError("CONFLICT", "A review already exists for this user and app.");
      }
      if (prior.repostAllowedAt.getTime() > now.getTime()) {
        throw new MarketplaceReviewError("INVALID_STATE", "A replacement review is available after " + prior.repostAllowedAt.toISOString() + ".");
      }
      const [openAppeal] = await tx.select({ id: reviewAppeals.id }).from(reviewAppeals)
        .where(and(eq(reviewAppeals.reviewId, prior.id), eq(reviewAppeals.status, "open"))).limit(1);
      if (openAppeal) {
        throw new MarketplaceReviewError("INVALID_STATE", "A review with an open appeal cannot be replaced.");
      }
    }
    const reviewId = createUuidV7(now.getTime());
    const revisionId = createUuidV7(now.getTime() + 1);
    const [developerMembership] = await tx.select({ canonicalUserId: developerMemberships.canonicalUserId })
      .from(developerMemberships).where(and(
        eq(developerMemberships.developerId, app.developerId),
        eq(developerMemberships.canonicalUserId, input.canonicalUserId),
        eq(developerMemberships.status, "active")
      )).limit(1);
    const [createdReview] = await tx.insert(reviews).values({
      id: reviewId, appId: input.appId, canonicalUserId: input.canonicalUserId,
      status: "pending", publisherAffiliation: developerMembership ? "employee" : "none", pendingRevisionId: null,
      aggregateVersion: 1, createdAt: now, updatedAt: now
    }).onConflictDoNothing().returning({ id: reviews.id });
    if (!createdReview) throw new MarketplaceReviewError("CONFLICT", "A review already exists for this user and app.");
    await tx.insert(reviewRevisions).values({
      id: revisionId, reviewId, revisionNumber: 1, rating: input.rating,
      title: input.title?.trim() || null, body: input.body.trim(),
      experienceContext: {}, changeReason: null, createdByCanonicalUserId: input.canonicalUserId,
      moderationStatus: "pending", createdAt: now
    });
    await tx.update(reviews).set({ pendingRevisionId: revisionId, updatedAt: now }).where(eq(reviews.id, reviewId));
    await createModerationCase(tx, reviewId, input.canonicalUserId, revisionId, now);
    await tx.insert(marketplaceAnalyticsEvents).values(buildTrustedMarketplaceAnalyticsEvent({
      eventId: createUuidV7(now.getTime() + 3),
      eventName: "review_submitted",
      occurredAt: now,
      canonicalUserId: input.canonicalUserId,
      appId: input.appId
    }));
    return { reviewId, revisionId, status: "pending" as const, moderation: "required" as const };
  });
}

export async function editMarketplaceReview(db: Database, input: {
  reviewId: string; canonicalUserId: string; rating: number; title?: string | null; body: string; changeReason?: string; now?: Date;
}) {
  validateText(input);
  const now = input.now ?? new Date();
  const changeReason = input.changeReason?.trim() ?? "";
  if (changeReason.length > 500 || Number.isNaN(now.getTime())) throw new MarketplaceReviewError("INVALID_INPUT", "The change reason or timestamp is invalid.");
  return db.transaction(async (tx) => {
    const [review] = await tx.select({
      id: reviews.id, appId: reviews.appId, canonicalUserId: reviews.canonicalUserId,
      status: reviews.status, publishedRevisionId: reviews.publishedRevisionId, pendingRevisionId: reviews.pendingRevisionId
    }).from(reviews).where(eq(reviews.id, input.reviewId)).limit(1).for("update");
    if (!review) throw new MarketplaceReviewError("NOT_FOUND", "The review was not found.");
    if (review.canonicalUserId !== input.canonicalUserId) throw new MarketplaceReviewError("NOT_FOUND", "The review was not found.");
    if (!["pending", "published"].includes(review.status)) throw new MarketplaceReviewError("INVALID_STATE", "This review cannot be edited in its current state.");
    if (review.pendingRevisionId) throw new MarketplaceReviewError("INVALID_STATE", "A review revision is already awaiting moderation.");
    const [openAppeal] = await tx.select({ id: reviewAppeals.id }).from(reviewAppeals)
      .where(and(eq(reviewAppeals.reviewId, review.id), eq(reviewAppeals.status, "open"))).limit(1);
    if (openAppeal) throw new MarketplaceReviewError("INVALID_STATE", "A review with an open appeal cannot be edited until the appeal is decided.");
    const [latest] = await tx.select({ revisionNumber: reviewRevisions.revisionNumber }).from(reviewRevisions)
      .where(eq(reviewRevisions.reviewId, review.id)).orderBy(desc(reviewRevisions.revisionNumber)).limit(1);
    const revisionNumber = (latest?.revisionNumber ?? 0) + 1;
    const revisionId = createUuidV7(now.getTime());
    await tx.insert(reviewRevisions).values({
      id: revisionId, reviewId: review.id, revisionNumber, rating: input.rating,
      title: input.title?.trim() || null, body: input.body.trim(),
      experienceContext: {}, changeReason: changeReason || null,
      createdByCanonicalUserId: input.canonicalUserId, moderationStatus: "pending", createdAt: now
    });
    await tx.update(reviews).set({
      status: review.publishedRevisionId ? "published" : "pending",
      pendingRevisionId: revisionId, updatedAt: now
    }).where(eq(reviews.id, review.id));
    await createModerationCase(tx, review.id, input.canonicalUserId, revisionId, now);
    return { reviewId: review.id, revisionId, revisionNumber, status: "pending" as const, moderation: "required" as const };
  });
}


export async function withdrawMarketplaceReview(db: Database, input: {
  reviewId: string; canonicalUserId: string; now?: Date;
}) {
  if (!isUuidV7(input.reviewId) || !isUuidV7(input.canonicalUserId)) {
    throw new MarketplaceReviewError("INVALID_INPUT", "A valid review and canonical user are required.");
  }
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) throw new MarketplaceReviewError("INVALID_INPUT", "A valid timestamp is required.");
  const repostAllowedAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  return db.transaction(async (tx) => {
    const [review] = await tx.select({
      id: reviews.id, appId: reviews.appId, canonicalUserId: reviews.canonicalUserId,
      status: reviews.status, publisherAffiliation: reviews.publisherAffiliation,
      publishedRevisionId: reviews.publishedRevisionId, pendingRevisionId: reviews.pendingRevisionId,
      aggregateVersion: reviews.aggregateVersion, repostAllowedAt: reviews.repostAllowedAt
    }).from(reviews).where(eq(reviews.id, input.reviewId)).limit(1).for("update");
    if (!review || review.canonicalUserId !== input.canonicalUserId) {
      throw new MarketplaceReviewError("NOT_FOUND", "The review was not found.");
    }
    if (review.status === "withdrawn") {
      return {
        reviewId: review.id, status: "withdrawn" as const,
        repostAllowedAt: review.repostAllowedAt, replayed: true
      };
    }
    if (review.status !== "pending" && review.status !== "published") {
      throw new MarketplaceReviewError("INVALID_STATE", "Only a pending or published review can be withdrawn by its author.");
    }
    if (review.status === "pending" && !review.pendingRevisionId) {
      throw new MarketplaceReviewError("INVALID_STATE", "The pending review has no active revision to withdraw.");
    }
    const [openAppeal] = await tx.select({ id: reviewAppeals.id }).from(reviewAppeals)
      .where(and(eq(reviewAppeals.reviewId, review.id), eq(reviewAppeals.status, "open"))).limit(1);
    if (openAppeal) {
      throw new MarketplaceReviewError("INVALID_STATE", "A review with an open appeal cannot be withdrawn until the appeal is decided.");
    }
    let oldRating: number | null = null;
    if (review.status === "published" && review.publisherAffiliation === "none") {
      if (!review.publishedRevisionId) {
        throw new MarketplaceReviewError("INVALID_STATE", "The published review has no approved revision to withdraw.");
      }
      const [publishedRevision] = await tx.select({ rating: reviewRevisions.rating }).from(reviewRevisions)
        .where(and(
          eq(reviewRevisions.id, review.publishedRevisionId),
          eq(reviewRevisions.reviewId, review.id),
          eq(reviewRevisions.moderationStatus, "approved")
        )).limit(1);
      if (!publishedRevision) {
        throw new MarketplaceReviewError("INVALID_STATE", "The published review revision is unavailable.");
      }
      oldRating = publishedRevision.rating;
    }
    if (oldRating !== null) {
      await applyReviewRatingTransition(tx, { appId: review.appId, oldRating, newRating: null, now });
    }
    if (review.pendingRevisionId) {
      await tx.update(reviewModerationAssignments).set({ status: "cancelled", completedAt: now })
        .where(and(
          eq(reviewModerationAssignments.reviewId, review.id),
          eq(reviewModerationAssignments.revisionId, review.pendingRevisionId),
          eq(reviewModerationAssignments.status, "active")
        ));
    }
    await tx.update(reviews).set({
      status: "withdrawn", repostAllowedAt, updatedAt: now
    }).where(eq(reviews.id, review.id));
    await tx.update(moderationCases).set({
      status: "closed", resolutionCode: "author_withdrawn", resolvedAt: now, updatedAt: now
    }).where(and(
      eq(moderationCases.targetType, "review"),
      eq(moderationCases.targetId, review.id),
      eq(moderationCases.reasonCode, "review_submitted"),
      inArray(moderationCases.status, ["open", "investigating"])
    ));
    await tx.insert(auditEvents).values({
      id: createUuidV7(now.getTime() + 1),
      actorCanonicalUserId: input.canonicalUserId,
      actorType: "user",
      action: "marketplace.review.withdrawn",
      targetType: "review",
      targetId: review.id,
      correlationId: createUuidV7(now.getTime() + 2),
      createdAt: now
    });
    if (review.status === "published" && review.publishedRevisionId) {
      await emitReviewProjectionEvent(tx, {
        reviewId: review.id, appId: review.appId, canonicalUserId: review.canonicalUserId,
        publisherAffiliation: review.publisherAffiliation, aggregateVersion: review.aggregateVersion,
        publishedRevisionId: review.publishedRevisionId, operation: "delete", now
      });
    }
    return { reviewId: review.id, status: "withdrawn" as const, repostAllowedAt, replayed: false };
  });
}


export async function listMarketplaceUserReviews(db: Database, input: {
  canonicalUserId: string; limit?: number;
}) {
  if (!isUuidV7(input.canonicalUserId)) {
    throw new MarketplaceReviewError("INVALID_INPUT", "A valid canonical UUIDv7 identity is required.");
  }
  const limit = input.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new MarketplaceReviewError("INVALID_INPUT", "Review history limit must be an integer between 1 and 50.");
  }
  const owned = await db.select({
    id: reviews.id, appId: reviews.appId, status: reviews.status,
    publisherAffiliation: reviews.publisherAffiliation,
    publishedRevisionId: reviews.publishedRevisionId, pendingRevisionId: reviews.pendingRevisionId,
    createdAt: reviews.createdAt, updatedAt: reviews.updatedAt, publishedAt: reviews.publishedAt,
    repostAllowedAt: reviews.repostAllowedAt
  }).from(reviews).where(eq(reviews.canonicalUserId, input.canonicalUserId))
    .orderBy(desc(reviews.updatedAt), desc(reviews.id)).limit(limit);
  const revisionIds = [...new Set(owned.flatMap((review) =>
    [review.publishedRevisionId, review.pendingRevisionId].filter((id): id is string => id !== null)
  ))];
  const revisions = revisionIds.length === 0 ? [] : await db.select({
    id: reviewRevisions.id, reviewId: reviewRevisions.reviewId,
    revisionNumber: reviewRevisions.revisionNumber, rating: reviewRevisions.rating,
    title: reviewRevisions.title, body: reviewRevisions.body,
    moderationStatus: reviewRevisions.moderationStatus, createdAt: reviewRevisions.createdAt
  }).from(reviewRevisions).where(inArray(reviewRevisions.id, revisionIds));
  const byId = new Map(revisions.map((revision) => [revision.id, revision]));
  return owned.map((review) => ({
    ...review,
    publishedRevision: review.publishedRevisionId ? byId.get(review.publishedRevisionId) ?? null : null,
    pendingRevision: review.status === "withdrawn" ? null : (review.pendingRevisionId ? byId.get(review.pendingRevisionId) ?? null : null),
    withdrawnRevision: review.status === "withdrawn" && review.pendingRevisionId
      ? byId.get(review.pendingRevisionId) ?? null
      : null
  }));
}

export async function voteOnMarketplaceReview(db: Database, input: {
  reviewId: string; canonicalUserId: string; vote: "helpful" | "not_helpful"; now?: Date;
}) {
  if (!isUuidV7(input.reviewId) || !isUuidV7(input.canonicalUserId) ||
      !["helpful", "not_helpful"].includes(input.vote)) {
    throw new MarketplaceReviewError("INVALID_INPUT", "A valid review, user and vote are required.");
  }
  const now = input.now ?? new Date();
  if (Number.isNaN(now.getTime())) throw new MarketplaceReviewError("INVALID_INPUT", "A valid timestamp is required.");
  return db.transaction(async (tx) => {
    const [review] = await tx.select({ id: reviews.id, canonicalUserId: reviews.canonicalUserId, status: reviews.status })
      .from(reviews).where(eq(reviews.id, input.reviewId)).limit(1);
    if (!review || review.status !== "published") throw new MarketplaceReviewError("NOT_FOUND", "The published review was not found.");
    if (review.canonicalUserId === input.canonicalUserId) throw new MarketplaceReviewError("INVALID_STATE", "Authors cannot vote on their own reviews.");
    const [saved] = await tx.insert(reviewVotes).values({
      reviewId: review.id, canonicalUserId: input.canonicalUserId, vote: input.vote, createdAt: now, updatedAt: now
    }).onConflictDoUpdate({
      target: [reviewVotes.reviewId, reviewVotes.canonicalUserId],
      set: { vote: input.vote, updatedAt: now }
    }).returning({ vote: reviewVotes.vote });
    return { reviewId: review.id, vote: saved?.vote ?? input.vote };
  });
}

export async function getMarketplaceReviewVoteStatuses(db: Database, input: {
  reviewIds: string[]; canonicalUserId: string;
}) {
  if (!isUuidV7(input.canonicalUserId) || !Array.isArray(input.reviewIds) ||
      input.reviewIds.length < 1 || input.reviewIds.length > 50 ||
      new Set(input.reviewIds).size !== input.reviewIds.length ||
      input.reviewIds.some((id) => !isUuidV7(id))) {
    throw new MarketplaceReviewError("INVALID_INPUT", "Between 1 and 50 unique review UUIDv7 identifiers and a canonical user are required.");
  }
  const rows = await db.select({
    reviewId: reviews.id, authorId: reviews.canonicalUserId, status: reviews.status, vote: reviewVotes.vote
  }).from(reviews).leftJoin(reviewVotes, and(
    eq(reviewVotes.reviewId, reviews.id), eq(reviewVotes.canonicalUserId, input.canonicalUserId)
  )).where(inArray(reviews.id, input.reviewIds));
  const votes = Object.fromEntries(rows.filter((row) => row.status === "published").map((row) => [
    row.reviewId,
    row.authorId === input.canonicalUserId ? { vote: null, canVote: false } : { vote: row.vote ?? null, canVote: true }
  ]));
  return { votes };
}
