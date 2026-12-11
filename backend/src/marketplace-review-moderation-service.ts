import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { reviewModerationAssignments, reviewModerationEvents, reviewRevisions, reviews, reviewAppeals, reviewAppealEvents, reviewEnforcementRequests, publisherResponses, publisherResponseRevisions, appRatingAggregates, domainOutbox, apps } from "./db/marketplace-schema.js";
import { staffAuditEvents, canonicalUserProfiles } from "./db/schema.js";
import { appendTamperEvidentStaffAuditEvent, type StaffAuditKeyring } from "./staff-audit-chain.js";
import { createUuidV7, isUuidV7 } from "./identity/ids.js";
import { createMarketplaceNotificationInTransaction } from "./marketplace-notification-service.js";

export class ReviewModerationAssignmentError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "INVALID_STATE" | "ALREADY_ASSIGNED" | "IDEMPOTENCY_CONFLICT", message: string) {
    super(message);
    this.name = "ReviewModerationAssignmentError";
  }
}

export async function claimReviewModeration(db: Database, input: { reviewId: string; staffPrincipalId: string; reason: string; idempotencyKey: string; now?: Date;auditKeyring:StaffAuditKeyring }): Promise<{ assignmentId: string; reviewId: string; revisionId: string; status: "active"; replayed: boolean }> {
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
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.staffPrincipalId, subjectStaffId: null, action: "globe.play.review.claim", reason, metadata: { reviewId: review.id, revisionId: revision.id, assignmentId }, now: now });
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

export async function recordReviewModerationFinding(db: Database, input: { reviewId: string; staffPrincipalId: string; idempotencyKey: string; reasonCode: string; note: string; now?: Date;auditKeyring:StaffAuditKeyring }): Promise<{ eventId: string; replayed: boolean }> {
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
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.staffPrincipalId, subjectStaffId: null, action: "globe.play.review.finding", reason: note.slice(0, 1000), metadata: { reviewId: review.id, revisionId: review.pendingRevisionId, reasonCode }, now: now });
    return { eventId, replayed: false };
  });
}

export async function decideReviewModeration(db: Database, input: { reviewId: string; staffPrincipalId: string; idempotencyKey: string; decision: ReviewModerationDecision; reasonCode: string; note: string; now?: Date;auditKeyring:StaffAuditKeyring }): Promise<{ reviewId: string; revisionId: string; status: "published" | "rejected"; eventId: string; replayed: boolean }> {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reasonCode = typeof input.reasonCode === "string" ? input.reasonCode.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!isUuidV7(input.reviewId) || !isUuidV7(input.staffPrincipalId) || key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key) || (input.decision !== "approved" && input.decision !== "rejected") || !REVIEW_REASON_CODES.has(reasonCode) || note.length < 8 || note.length > 10000 || Number.isNaN(now.getTime())) throw new ReviewModerationDecisionError("INVALID_INPUT", "A valid decision, idempotency key, policy reason and meaningful note are required.");
  return db.transaction(async (tx) => {
    const [review] = await tx.select({ id: reviews.id, appId: reviews.appId, canonicalUserId: reviews.canonicalUserId, publisherAffiliation: reviews.publisherAffiliation, status: reviews.status, publishedRevisionId: reviews.publishedRevisionId, pendingRevisionId: reviews.pendingRevisionId, publishedAt: reviews.publishedAt, aggregateVersion: reviews.aggregateVersion, repostAllowedAt: reviews.repostAllowedAt }).from(reviews).where(eq(reviews.id, input.reviewId)).limit(1).for("update");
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
    const [previousPublishedRevision] = review.publishedRevisionId
      ? await tx.select({ rating: reviewRevisions.rating }).from(reviewRevisions).where(eq(reviewRevisions.id, review.publishedRevisionId)).limit(1)
      : [];
    const [pendingRevision] = await tx.select({ rating: reviewRevisions.rating }).from(reviewRevisions).where(eq(reviewRevisions.id, revisionId)).limit(1);
    if (!pendingRevision) throw new ReviewModerationDecisionError("INVALID_STATE", "The pending revision no longer exists.");
    if (input.decision === "approved" && review.publisherAffiliation === "none") {
      await applyReviewRatingTransition(tx, {
        appId: review.appId,
        oldRating: previousPublishedRevision?.rating ?? null,
        newRating: pendingRevision.rating,
        now
      });
    }
    await tx.update(reviewRevisions).set({ moderationStatus: input.decision, reviewedByStaffPrincipalId: input.staffPrincipalId, decisionCode: reasonCode, reviewedAt: now }).where(and(eq(reviewRevisions.id, revisionId), eq(reviewRevisions.moderationStatus, "pending")));
    const nextStatus = input.decision === "approved" ? "published" : (review.publishedRevisionId ? "published" : "rejected");
    await tx.update(reviews).set({
      status: nextStatus,
      publishedRevisionId: input.decision === "approved" ? revisionId : review.publishedRevisionId,
      pendingRevisionId: null,
      repostAllowedAt: input.decision === "rejected" && !review.publishedRevisionId
        ? new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
        : review.repostAllowedAt,
      publishedAt: input.decision === "approved" ? (review.publishedAt ?? now) : review.publishedAt,
      updatedAt: now
    }).where(eq(reviews.id, review.id));
    if (input.decision === "approved") await emitReviewProjectionEvent(tx, {
      reviewId: review.id, appId: review.appId, canonicalUserId: review.canonicalUserId,
      publisherAffiliation: review.publisherAffiliation, aggregateVersion: review.aggregateVersion,
      publishedRevisionId: revisionId, operation: "upsert", now
    });
    await tx.update(reviewModerationAssignments).set({ status: "completed", completedAt: now }).where(eq(reviewModerationAssignments.id, assignment.id));
    const eventId = createUuidV7(now.getTime());
    await tx.insert(reviewModerationEvents).values({ id: eventId, reviewId: review.id, revisionId, actorStaffPrincipalId: input.staffPrincipalId, eventType: input.decision, reasonCode, note, evidence: {}, idempotencyKey: key, createdAt: now });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.staffPrincipalId, subjectStaffId: null, action: "globe.play.review." + input.decision, reason: note.slice(0, 1000), metadata: { reviewId: review.id, revisionId, reasonCode, status: nextStatus }, now: now });
    return { reviewId: review.id, revisionId, status: nextStatus, eventId, replayed: false };
  });
}


const REVIEW_POLICY_REASONS = new Set(["spam_or_advertising", "off_topic_or_not_firsthand", "abusive_or_hateful", "threat_or_violence", "personal_or_sensitive_data", "impersonation_or_fraud", "illegal_or_dangerous_content", "sexual_or_exploitative_content", "copyright_or_ip", "undisclosed_publisher_affiliation", "coordinated_rating_manipulation", "other_policy_violation"]);

type RatingAggregateTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export async function emitReviewProjectionEvent(tx: RatingAggregateTx, input: {
  reviewId: string;
  appId: string;
  canonicalUserId: string;
  publisherAffiliation: string;
  aggregateVersion: number;
  publishedRevisionId: string | null;
  operation: "upsert" | "delete";
  now: Date;
}) {
  const [app] = await tx.select({ slug: apps.slug }).from(apps).where(eq(apps.id, input.appId)).limit(1);
  if (!app) throw new Error("Review projection cannot be emitted without its app identity.");
  const [profile] = await tx.select({ displayName: canonicalUserProfiles.displayName, locale: canonicalUserProfiles.locale })
    .from(canonicalUserProfiles).where(eq(canonicalUserProfiles.canonicalUserId, input.canonicalUserId)).limit(1);
  const requestedLocale = (profile?.locale ?? "en").replace("_", "-");
  const locale = /^[a-z]{2}(?:-[A-Z]{2})?$/.test(requestedLocale)
    ? requestedLocale
    : (/^[a-z]{2}/.test(requestedLocale) ? requestedLocale.slice(0, 2).toLowerCase() : "en");
  const eventId = createUuidV7(input.now.getTime());
  const nextVersion = input.aggregateVersion + 1;
  const invalidationTags = [
    "app:" + app.slug,
    "app:" + app.slug + ":reviews",
    "app:" + app.slug + ":rating",
    "locale:" + locale
  ];
  let payload: Record<string, unknown>;
  let eventType: "review.projection.upsert.v1" | "review.projection.delete.v1";
  if (input.operation === "upsert") {
    if (!input.publishedRevisionId) throw new Error("A public review projection requires an approved published revision.");
    const [revision] = await tx.select({
      id: reviewRevisions.id, title: reviewRevisions.title, body: reviewRevisions.body,
      rating: reviewRevisions.rating, createdAt: reviewRevisions.createdAt,
      experienceContext: reviewRevisions.experienceContext
    }).from(reviewRevisions).where(and(eq(reviewRevisions.id, input.publishedRevisionId), eq(reviewRevisions.reviewId, input.reviewId), eq(reviewRevisions.moderationStatus, "approved"))).limit(1);
    if (!revision) throw new Error("Only an approved immutable review revision can be projected.");
    const context = revision.experienceContext && typeof revision.experienceContext === "object" ? revision.experienceContext : {};
    const appVersion = typeof context.appVersion === "string" && context.appVersion.length <= 80 ? context.appVersion : null;
    const affiliation = input.publisherAffiliation === "none" ? "none" : input.publisherAffiliation === "employee" ? "employee" : "other";
    payload = {
      id: input.reviewId,
      title: revision.title,
      body: revision.body,
      rating: revision.rating,
      author: { displayName: profile?.displayName?.trim() || "User", publisherAffiliation: affiliation },
      appVersion,
      createdAt: revision.createdAt.toISOString(),
      helpfulCount: null,
      publisherResponse: await (async () => {
        const [response] = await tx.select({
          status: publisherResponses.status,
          publishedRevisionId: publisherResponses.publishedRevisionId
        }).from(publisherResponses).where(eq(publisherResponses.reviewId, input.reviewId)).limit(1);
        if (!response || response.status !== "published" || !response.publishedRevisionId) return null;
        const [responseRevision] = await tx.select({
          body: publisherResponseRevisions.body,
          moderationStatus: publisherResponseRevisions.moderationStatus,
          reviewedAt: publisherResponseRevisions.reviewedAt
        }).from(publisherResponseRevisions).where(eq(publisherResponseRevisions.id, response.publishedRevisionId)).limit(1);
        if (!responseRevision || responseRevision.moderationStatus !== "approved" || !responseRevision.reviewedAt) {
          throw new Error("A public publisher response must point to an approved, reviewed immutable revision.");
        }
        return { body: responseRevision.body, publishedAt: responseRevision.reviewedAt.toISOString() };
      })()
    };
    eventType = "review.projection.upsert.v1";
  } else {
    payload = {};
    eventType = "review.projection.delete.v1";
  }
  await tx.update(reviews).set({ aggregateVersion: nextVersion, updatedAt: input.now }).where(eq(reviews.id, input.reviewId));
  await tx.insert(domainOutbox).values({
    eventId, eventType, schemaVersion: 1, aggregateType: "review", aggregateId: input.reviewId,
    aggregateVersion: nextVersion,
    payload: input.operation === "upsert"
      ? { eventId, schemaVersion: 1, eventType, aggregate: { type: "review", id: input.reviewId, appSlug: app.slug }, aggregateVersion: nextVersion, occurredAt: input.now.toISOString(), locale, invalidationTags, projection: payload }
      : { eventId, schemaVersion: 1, eventType, aggregate: { type: "review", id: input.reviewId, appSlug: app.slug }, aggregateVersion: nextVersion, occurredAt: input.now.toISOString(), locale, invalidationTags },
    invalidationTags, occurredAt: input.now, availableAt: input.now, createdAt: input.now
  });
}

export async function applyReviewRatingTransition(tx: RatingAggregateTx, input: {
  appId: string;
  oldRating: number | null;
  newRating: number | null;
  now: Date;
}) {
  if (input.oldRating === input.newRating) return;
  if ((input.oldRating !== null && (!Number.isInteger(input.oldRating) || input.oldRating < 1 || input.oldRating > 5)) ||
      (input.newRating !== null && (!Number.isInteger(input.newRating) || input.newRating < 1 || input.newRating > 5))) {
    throw new Error("Review rating aggregate transition received an invalid rating.");
  }
  await tx.insert(appRatingAggregates).values({
    appId: input.appId, ratingCount: 0, ratingSum: 0,
    rating1Count: 0, rating2Count: 0, rating3Count: 0, rating4Count: 0, rating5Count: 0,
    updatedAt: input.now
  }).onConflictDoNothing();
  const [aggregate] = await tx.select().from(appRatingAggregates).where(eq(appRatingAggregates.appId, input.appId)).limit(1).for("update");
  if (!aggregate) throw new Error("Review rating aggregate could not be locked.");
  const counts = [aggregate.rating1Count, aggregate.rating2Count, aggregate.rating3Count, aggregate.rating4Count, aggregate.rating5Count];
  let ratingCount = aggregate.ratingCount;
  let ratingSum = aggregate.ratingSum;
  if (input.oldRating !== null) {
    ratingCount -= 1;
    ratingSum -= input.oldRating;
    counts[input.oldRating - 1] = (counts[input.oldRating - 1] ?? 0) - 1;
  }
  if (input.newRating !== null) {
    ratingCount += 1;
    ratingSum += input.newRating;
    counts[input.newRating - 1] = (counts[input.newRating - 1] ?? 0) + 1;
  }
  if (ratingCount < 0 || ratingSum < ratingCount || ratingSum > ratingCount * 5 || counts.some((count) => count < 0) ||
      counts.reduce((sum, count) => sum + count, 0) !== ratingCount) {
    throw new Error("Review rating aggregate invariant would be violated; reconcile the aggregate before continuing.");
  }
  await tx.update(appRatingAggregates).set({
    ratingCount, ratingSum,
    rating1Count: counts[0], rating2Count: counts[1], rating3Count: counts[2],
    rating4Count: counts[3], rating5Count: counts[4], updatedAt: input.now
  }).where(eq(appRatingAggregates.appId, input.appId));
}

function validModerationInput(id: string, staffId: string, key: string, reasonCode: string, note: string, now: Date) {
  return isUuidV7(id) && isUuidV7(staffId) && key.length >= 16 && key.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(key) && /^[a-z][a-z0-9_.-]{1,47}$/.test(reasonCode) && note.length >= 8 && note.length <= 10000 && !Number.isNaN(now.getTime());
}
export class ReviewAppealError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "INVALID_STATE" | "FORBIDDEN" | "FOUR_EYES_REQUIRED" | "IDEMPOTENCY_CONFLICT", message: string) { super(message); this.name = "ReviewAppealError"; }
}
export async function claimReviewAppeal(db: Database, input: { appealId: string; staffPrincipalId: string; idempotencyKey: string; reason: string; now?: Date;auditKeyring:StaffAuditKeyring }) {
  const now=input.now??new Date(), key=input.idempotencyKey.trim(), reason=input.reason.trim();
  if(!isUuidV7(input.appealId)||!isUuidV7(input.staffPrincipalId)||key.length<16||key.length>128||!/^[A-Za-z0-9._:-]+$/.test(key)||reason.length<8||reason.length>1000||Number.isNaN(now.getTime())) throw new ReviewAppealError("INVALID_INPUT","A valid appeal, claim reason and idempotency key are required.");
  return db.transaction(async tx=>{
    const [appeal]=await tx.select().from(reviewAppeals).where(eq(reviewAppeals.id,input.appealId)).limit(1).for("update");
    if(!appeal) throw new ReviewAppealError("NOT_FOUND","The appeal was not found.");
    const [conflict]=await tx.select({id:reviewModerationEvents.id}).from(reviewModerationEvents).where(and(eq(reviewModerationEvents.reviewId,appeal.reviewId),eq(reviewModerationEvents.actorStaffPrincipalId,input.staffPrincipalId),inArray(reviewModerationEvents.eventType,["finding","approved","rejected"]))).limit(1);
    if(conflict) throw new ReviewAppealError("FOUR_EYES_REQUIRED","The original review moderator and decision-maker cannot review this appeal.");
    const [prior]=await tx.select({id:reviewAppealEvents.id,eventType:reviewAppealEvents.eventType,note:reviewAppealEvents.note}).from(reviewAppealEvents).where(and(eq(reviewAppealEvents.appealId,appeal.id),eq(reviewAppealEvents.actorType,"staff"),eq(reviewAppealEvents.actorStaffPrincipalId,input.staffPrincipalId),eq(reviewAppealEvents.idempotencyKey,key))).limit(1);
    if(prior){if(prior.eventType!=="assigned"||prior.note!==reason)throw new ReviewAppealError("IDEMPOTENCY_CONFLICT","The idempotency key was used for another appeal action.");return {appealId:appeal.id,assignedToStaffPrincipalId:input.staffPrincipalId,replayed:true};}
    if(appeal.status!=="open")throw new ReviewAppealError("INVALID_STATE","Only open appeals can be claimed.");
    if(appeal.assignedToStaffPrincipalId){if(appeal.assignedToStaffPrincipalId===input.staffPrincipalId)return {appealId:appeal.id,assignedToStaffPrincipalId:input.staffPrincipalId,replayed:true};throw new ReviewAppealError("INVALID_STATE","The appeal is already assigned.");}
    await tx.update(reviewAppeals).set({assignedToStaffPrincipalId:input.staffPrincipalId,assignedAt:now,updatedAt:now}).where(eq(reviewAppeals.id,appeal.id));
    await tx.insert(reviewAppealEvents).values({id:createUuidV7(now.getTime()),appealId:appeal.id,actorType:"staff",actorCanonicalUserId:null,actorStaffPrincipalId:input.staffPrincipalId,eventType:"assigned",reasonCode:null,note:reason,evidence:{},idempotencyKey:key,createdAt:now});
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId:input.staffPrincipalId,subjectStaffId:null,action:"globe.play.review.appeal.claim",reason,metadata:{appealId:appeal.id},now: now});
    return {appealId:appeal.id,assignedToStaffPrincipalId:input.staffPrincipalId,replayed:false};
  });
}
export async function recordReviewAppealFinding(db: Database,input:{appealId:string;staffPrincipalId:string;idempotencyKey:string;reasonCode:string;note:string;now?:Date;auditKeyring:StaffAuditKeyring}){
  const now=input.now??new Date(),key=input.idempotencyKey.trim(),reasonCode=input.reasonCode.trim(),note=input.note.trim();
  if(!validModerationInput(input.appealId,input.staffPrincipalId,key,reasonCode,note,now))throw new ReviewAppealError("INVALID_INPUT","A valid finding, reason and idempotency key are required.");
  return db.transaction(async tx=>{
    const [appeal]=await tx.select().from(reviewAppeals).where(eq(reviewAppeals.id,input.appealId)).limit(1).for("update");
    if(!appeal)throw new ReviewAppealError("NOT_FOUND","The appeal was not found.");
    const [conflict]=await tx.select({id:reviewModerationEvents.id}).from(reviewModerationEvents).where(and(eq(reviewModerationEvents.reviewId,appeal.reviewId),eq(reviewModerationEvents.actorStaffPrincipalId,input.staffPrincipalId),inArray(reviewModerationEvents.eventType,["finding","approved","rejected"]))).limit(1);
    if(conflict)throw new ReviewAppealError("FOUR_EYES_REQUIRED","The original review moderator cannot participate in the appeal.");
    const [prior]=await tx.select({id:reviewAppealEvents.id,eventType:reviewAppealEvents.eventType,reasonCode:reviewAppealEvents.reasonCode,note:reviewAppealEvents.note}).from(reviewAppealEvents).where(and(eq(reviewAppealEvents.appealId,appeal.id),eq(reviewAppealEvents.actorType,"staff"),eq(reviewAppealEvents.actorStaffPrincipalId,input.staffPrincipalId),eq(reviewAppealEvents.idempotencyKey,key))).limit(1);
    if(prior){if(prior.eventType!=="finding"||prior.reasonCode!==reasonCode||prior.note!==note)throw new ReviewAppealError("IDEMPOTENCY_CONFLICT","The idempotency key was used for another finding.");return {appealId:appeal.id,eventId:prior.id,replayed:true};}
    if(appeal.status!=="open"||appeal.assignedToStaffPrincipalId!==input.staffPrincipalId)throw new ReviewAppealError("FORBIDDEN","Only the assigned reviewer of an open appeal can record findings.");
    const eventId=createUuidV7(now.getTime());
    await tx.insert(reviewAppealEvents).values({id:eventId,appealId:appeal.id,actorType:"staff",actorCanonicalUserId:null,actorStaffPrincipalId:input.staffPrincipalId,eventType:"finding",reasonCode,note,evidence:{},idempotencyKey:key,createdAt:now});
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId:input.staffPrincipalId,subjectStaffId:null,action:"globe.play.review.appeal.finding",reason:note.slice(0,1000),metadata:{appealId:appeal.id,reasonCode},now: now});
    return {appealId:appeal.id,eventId,replayed:false};
  });
}
export async function decideReviewAppeal(db:Database,input:{appealId:string;staffPrincipalId:string;idempotencyKey:string;outcome:"upheld"|"overturned";reasonCode:string;note:string;now?:Date;auditKeyring:StaffAuditKeyring}){
  const now=input.now??new Date(),key=input.idempotencyKey.trim(),reasonCode=input.reasonCode.trim(),note=input.note.trim();
  if(!validModerationInput(input.appealId,input.staffPrincipalId,key,reasonCode,note,now)||(input.outcome!=="upheld"&&input.outcome!=="overturned"))throw new ReviewAppealError("INVALID_INPUT","A valid appeal outcome, reason and decision note are required.");
  return db.transaction(async tx=>{
    const [appeal]=await tx.select().from(reviewAppeals).where(eq(reviewAppeals.id,input.appealId)).limit(1).for("update");
    if(!appeal)throw new ReviewAppealError("NOT_FOUND","The appeal was not found.");
    const [prior]=await tx.select({id:reviewAppealEvents.id,eventType:reviewAppealEvents.eventType,reasonCode:reviewAppealEvents.reasonCode,note:reviewAppealEvents.note,evidence:reviewAppealEvents.evidence}).from(reviewAppealEvents).where(and(eq(reviewAppealEvents.appealId,appeal.id),eq(reviewAppealEvents.actorType,"staff"),eq(reviewAppealEvents.actorStaffPrincipalId,input.staffPrincipalId),eq(reviewAppealEvents.idempotencyKey,key))).limit(1);
    if(prior){if(prior.eventType!=="decided"||prior.reasonCode!==reasonCode||prior.note!==note||prior.evidence?.outcome!==input.outcome)throw new ReviewAppealError("IDEMPOTENCY_CONFLICT","The idempotency key was used for another appeal decision.");return {appealId:appeal.id,status:input.outcome,replayed:true};}
    if(appeal.status!=="open"||!appeal.assignedToStaffPrincipalId)throw new ReviewAppealError("INVALID_STATE","The appeal must be open and assigned before decision.");
    if(appeal.assignedToStaffPrincipalId===input.staffPrincipalId)throw new ReviewAppealError("FOUR_EYES_REQUIRED","The appeal decision-maker must differ from the assigned appeal reviewer.");
    const [originalConflict]=await tx.select({id:reviewModerationEvents.id}).from(reviewModerationEvents).where(and(eq(reviewModerationEvents.reviewId,appeal.reviewId),eq(reviewModerationEvents.actorStaffPrincipalId,input.staffPrincipalId),inArray(reviewModerationEvents.eventType,["finding","approved","rejected"]))).limit(1);
    if(originalConflict)throw new ReviewAppealError("FOUR_EYES_REQUIRED","The original moderator or decision-maker cannot decide the appeal.");
    const [finding]=await tx.select({id:reviewAppealEvents.id}).from(reviewAppealEvents).where(and(eq(reviewAppealEvents.appealId,appeal.id),eq(reviewAppealEvents.actorType,"staff"),eq(reviewAppealEvents.actorStaffPrincipalId,appeal.assignedToStaffPrincipalId),eq(reviewAppealEvents.eventType,"finding"))).limit(1);
    if(!finding)throw new ReviewAppealError("INVALID_STATE","An appeal finding is required before the independent decision.");
    const [review]=await tx.select().from(reviews).where(eq(reviews.id,appeal.reviewId)).limit(1).for("update");
    if(!review||review.status==="hidden"||review.status==="removed"||review.status==="withdrawn")throw new ReviewAppealError("INVALID_STATE","The review is no longer eligible for an appeal decision.");
    if(input.outcome==="overturned"){
      const [previousPublishedRevision] = review.publishedRevisionId
        ? await tx.select({ rating: reviewRevisions.rating }).from(reviewRevisions).where(eq(reviewRevisions.id, review.publishedRevisionId)).limit(1)
        : [];
      const [appealedRevision] = await tx.select({ rating: reviewRevisions.rating }).from(reviewRevisions).where(eq(reviewRevisions.id, appeal.revisionId)).limit(1);
      if (!appealedRevision) throw new ReviewAppealError("INVALID_STATE", "The appealed review revision no longer exists.");
      if (review.publisherAffiliation === "none") {
        await applyReviewRatingTransition(tx, {
          appId: review.appId,
          oldRating: previousPublishedRevision?.rating ?? null,
          newRating: appealedRevision.rating,
          now
        });
      }
      await tx.update(reviewRevisions).set({moderationStatus:"approved",reviewedByStaffPrincipalId:input.staffPrincipalId,decisionCode:reasonCode,reviewedAt:now}).where(eq(reviewRevisions.id,appeal.revisionId));
      await tx.update(reviews).set({
        status:"published", publishedRevisionId:appeal.revisionId, pendingRevisionId:null,
        repostAllowedAt:null, publishedAt:review.publishedAt??now, updatedAt:now
      }).where(eq(reviews.id,review.id));
      await emitReviewProjectionEvent(tx, {
        reviewId: review.id, appId: review.appId, canonicalUserId: review.canonicalUserId,
        publisherAffiliation: review.publisherAffiliation, aggregateVersion: review.aggregateVersion,
        publishedRevisionId: appeal.revisionId, operation: "upsert", now
      });
    } else if (input.outcome === "upheld" && !review.publishedRevisionId) {
      await tx.update(reviews).set({
        repostAllowedAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
        updatedAt: now
      }).where(eq(reviews.id, review.id));
    }
    await tx.update(reviewAppeals).set({status:input.outcome,decisionCode:reasonCode,decisionNote:note,decidedByStaffPrincipalId:input.staffPrincipalId,decidedAt:now,updatedAt:now}).where(eq(reviewAppeals.id,appeal.id));
    const eventId=createUuidV7(now.getTime());
    await tx.insert(reviewAppealEvents).values({id:eventId,appealId:appeal.id,actorType:"staff",actorCanonicalUserId:null,actorStaffPrincipalId:input.staffPrincipalId,eventType:"decided",reasonCode,note,evidence:{outcome:input.outcome},idempotencyKey:key,createdAt:now});
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId:input.staffPrincipalId,subjectStaffId:null,action:"globe.play.review.appeal."+input.outcome,reason:note.slice(0,1000),metadata:{appealId:appeal.id,reviewId:review.id,revisionId:appeal.revisionId},now: now});
    return {appealId:appeal.id,status:input.outcome,replayed:false};
  });
}
export class ReviewEnforcementError extends Error {
  constructor(readonly code:"INVALID_INPUT"|"NOT_FOUND"|"INVALID_STATE"|"FOUR_EYES_REQUIRED"|"IDEMPOTENCY_CONFLICT",message:string){super(message);this.name="ReviewEnforcementError";}
}
export async function requestReviewEnforcement(db:Database,input:{reviewId:string;staffPrincipalId:string;idempotencyKey:string;action:"hide"|"remove"|"restore";reasonCode:string;note:string;now?:Date;auditKeyring:StaffAuditKeyring}){
  const now=input.now??new Date(),key=input.idempotencyKey.trim(),reasonCode=input.reasonCode.trim(),note=input.note.trim();
  if(!validModerationInput(input.reviewId,input.staffPrincipalId,key,reasonCode,note,now)||!REVIEW_POLICY_REASONS.has(reasonCode)||!["hide","remove","restore"].includes(input.action))throw new ReviewEnforcementError("INVALID_INPUT","A valid enforcement action, policy reason and note are required.");
  return db.transaction(async tx=>{
    const [review]=await tx.select().from(reviews).where(eq(reviews.id,input.reviewId)).limit(1).for("update");
    if(!review)throw new ReviewEnforcementError("NOT_FOUND","The review was not found.");
    const [prior]=await tx.select().from(reviewEnforcementRequests).where(and(eq(reviewEnforcementRequests.reviewId,review.id),eq(reviewEnforcementRequests.requestedByStaffPrincipalId,input.staffPrincipalId),eq(reviewEnforcementRequests.idempotencyKey,key))).limit(1);
    if(prior){if(prior.actionType!==input.action||prior.reasonCode!==reasonCode||prior.note!==note)throw new ReviewEnforcementError("IDEMPOTENCY_CONFLICT","The idempotency key was used for another enforcement request.");return {requestId:prior.id,status:prior.status,replayed:true};}
    if(review.status==="removed"||review.status==="withdrawn"||review.status==="pending"||review.status==="rejected"||(review.status==="hidden"&&input.action!=="remove"&&input.action!=="restore"))throw new ReviewEnforcementError("INVALID_STATE","This review state cannot receive the requested public enforcement action.");
    if(input.action==="restore"&&review.status!=="hidden")throw new ReviewEnforcementError("INVALID_STATE","Only a hidden review can be restored.");
    if(input.action==="hide"&&review.status!=="published")throw new ReviewEnforcementError("INVALID_STATE","Only a published review can be hidden.");
    if(input.action==="remove"&&review.status!=="published"&&review.status!=="hidden")throw new ReviewEnforcementError("INVALID_STATE","Only a published or hidden review can be removed.");
    const requestId=createUuidV7(now.getTime());
    await tx.insert(reviewEnforcementRequests).values({id:requestId,reviewId:review.id,actionType:input.action,requestedByStaffPrincipalId:input.staffPrincipalId,approvedByStaffPrincipalId:null,status:"pending",reasonCode,note,idempotencyKey:key,createdAt:now,decidedAt:null});
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId:input.staffPrincipalId,subjectStaffId:null,action:"globe.play.review.enforcement.requested",reason:note.slice(0,1000),metadata:{requestId,reviewId:review.id,action:input.action},now: now});
    return {requestId,status:"pending",replayed:false};
  });
}
export async function decideReviewEnforcement(db:Database,input:{requestId:string;staffPrincipalId:string;idempotencyKey:string;decision:"approved"|"rejected";note:string;now?:Date;auditKeyring:StaffAuditKeyring}){
  const now=input.now??new Date(),key=input.idempotencyKey.trim(),note=input.note.trim();
  if(!isUuidV7(input.requestId)||!isUuidV7(input.staffPrincipalId)||key.length<16||key.length>128||!/^[A-Za-z0-9._:-]+$/.test(key)||!["approved","rejected"].includes(input.decision)||note.length<8||note.length>10000||Number.isNaN(now.getTime()))throw new ReviewEnforcementError("INVALID_INPUT","A valid enforcement decision and note are required.");
  return db.transaction(async tx=>{
    const decisionAction = "globe.play.review.enforcement." + input.decision;
    const decisionMetadata = { requestId: input.requestId, idempotencyKey: key, decision: input.decision, note };
    const [priorDecision] = await tx.select({ id: staffAuditEvents.id }).from(staffAuditEvents).where(and(
      eq(staffAuditEvents.actorStaffId, input.staffPrincipalId),
      eq(staffAuditEvents.action, decisionAction),
      eq(staffAuditEvents.metadata, decisionMetadata)
    )).limit(1);
    if (priorDecision) return { requestId: input.requestId, status: input.decision, replayed: true };
    const [request]=await tx.select().from(reviewEnforcementRequests).where(eq(reviewEnforcementRequests.id,input.requestId)).limit(1).for("update");
    if(!request)throw new ReviewEnforcementError("NOT_FOUND","The enforcement request was not found.");
    const [review]=await tx.select().from(reviews).where(eq(reviews.id,request.reviewId)).limit(1).for("update");
    if(!review)throw new ReviewEnforcementError("NOT_FOUND","The review was not found.");
    if(request.status!=="pending")throw new ReviewEnforcementError("INVALID_STATE","Only pending enforcement requests can be decided.");
    if(request.requestedByStaffPrincipalId===input.staffPrincipalId)throw new ReviewEnforcementError("FOUR_EYES_REQUIRED","The enforcement approver must differ from the requester.");
    await tx.update(reviewEnforcementRequests).set({status:input.decision,approvedByStaffPrincipalId:input.staffPrincipalId,decidedAt:now}).where(eq(reviewEnforcementRequests.id,request.id));
    if(input.decision==="approved"){
      const nextStatus=request.actionType==="hide"?"hidden":request.actionType==="remove"?"removed":"published";
      if (review.publisherAffiliation === "none" && review.publishedRevisionId) {
        const [publishedRevision] = await tx.select({ rating: reviewRevisions.rating }).from(reviewRevisions).where(eq(reviewRevisions.id, review.publishedRevisionId)).limit(1);
        if (!publishedRevision) throw new ReviewEnforcementError("INVALID_STATE", "The published review revision no longer exists.");
        await applyReviewRatingTransition(tx, {
          appId: review.appId,
          oldRating: review.status === "published" ? publishedRevision.rating : null,
          newRating: nextStatus === "published" ? publishedRevision.rating : null,
          now
        });
      }
      await tx.update(reviews).set({status:nextStatus,updatedAt:now}).where(eq(reviews.id,review.id));
      if (review.publishedRevisionId) await emitReviewProjectionEvent(tx, {
        reviewId: review.id, appId: review.appId, canonicalUserId: review.canonicalUserId,
        publisherAffiliation: review.publisherAffiliation, aggregateVersion: review.aggregateVersion,
        publishedRevisionId: review.publishedRevisionId,
        operation: nextStatus === "published" ? "upsert" : "delete", now
      });
      const revisionId=review.publishedRevisionId;
      if(revisionId)await tx.insert(reviewModerationEvents).values({id:createUuidV7(now.getTime()),reviewId:review.id,revisionId,actorStaffPrincipalId:input.staffPrincipalId,eventType:request.actionType==="hide"?"hidden":request.actionType==="remove"?"removed":"restored",reasonCode:request.reasonCode,note:request.note,evidence:{requestId:request.id,requestedByStaffPrincipalId:request.requestedByStaffPrincipalId},idempotencyKey:key,createdAt:now});
    }
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId:input.staffPrincipalId,subjectStaffId:request.requestedByStaffPrincipalId,action:decisionAction,reason:note.slice(0,1000),metadata:decisionMetadata,now: now});
    return {requestId:request.id,status:input.decision,replayed:false};
  });
}
export async function decidePublisherResponse(db:Database,input:{responseId:string;staffPrincipalId:string;idempotencyKey:string;decision:"approved"|"rejected";reasonCode:string;note:string;now?:Date;auditKeyring:StaffAuditKeyring}){
  const now=input.now??new Date(),key=input.idempotencyKey.trim(),reasonCode=input.reasonCode.trim(),note=input.note.trim();
  if(!validModerationInput(input.responseId,input.staffPrincipalId,key,reasonCode,note,now)||!REVIEW_POLICY_REASONS.has(reasonCode)||!["approved","rejected"].includes(input.decision))throw new ReviewEnforcementError("INVALID_INPUT","A valid publisher response decision, policy reason and note are required.");
  return db.transaction(async tx=>{
    const responseAction = "globe.play.review.publisher_response." + input.decision;
    const responseMetadata = { responseId: input.responseId, idempotencyKey: key, decision: input.decision, reasonCode, note };
    const [priorDecision] = await tx.select({ id: staffAuditEvents.id }).from(staffAuditEvents).where(and(
      eq(staffAuditEvents.actorStaffId, input.staffPrincipalId),
      eq(staffAuditEvents.action, responseAction),
      eq(staffAuditEvents.metadata, responseMetadata)
    )).limit(1);
    if (priorDecision) return { responseId: input.responseId, status: input.decision, replayed: true };
    const [response]=await tx.select().from(publisherResponses).where(eq(publisherResponses.id,input.responseId)).limit(1).for("update");
    if (!response) throw new ReviewEnforcementError("NOT_FOUND", "A publisher response was not found.");
    if (!response.pendingRevisionId) {
      // A concurrent retry may have checked the audit table before the first
      // transaction committed, then waited on this response row lock.
      const [completedDecision] = await tx.select({ id: staffAuditEvents.id }).from(staffAuditEvents).where(and(
        eq(staffAuditEvents.actorStaffId, input.staffPrincipalId),
        eq(staffAuditEvents.action, responseAction),
        eq(staffAuditEvents.metadata, responseMetadata)
      )).limit(1);
      if (completedDecision) return { responseId: input.responseId, status: input.decision, replayed: true };
      throw new ReviewEnforcementError("NOT_FOUND", "A pending publisher response was not found.");
    }
    const [review] = await tx.select({
      id: reviews.id, appId: reviews.appId, status: reviews.status,
      canonicalUserId: reviews.canonicalUserId, publisherAffiliation: reviews.publisherAffiliation,
      aggregateVersion: reviews.aggregateVersion, publishedRevisionId: reviews.publishedRevisionId
    }).from(reviews).where(eq(reviews.id, response.reviewId)).for("update").limit(1);
    if (!review || review.status !== "published") {
      throw new ReviewEnforcementError("INVALID_STATE", "A publisher response can be approved only while its review remains published.");
    }
    const [app] = await tx.select({ developerId: apps.developerId, status: apps.status }).from(apps).where(eq(apps.id, review.appId)).limit(1);
    if (!app || app.developerId !== response.developerId || app.status !== "published") {
      throw new ReviewEnforcementError("INVALID_STATE", "A publisher response can be approved only while its app remains published.");
    }
    const [revision]=await tx.select().from(publisherResponseRevisions).where(eq(publisherResponseRevisions.id,response.pendingRevisionId)).limit(1).for("update");
    if(!revision||revision.moderationStatus!=="pending")throw new ReviewEnforcementError("INVALID_STATE","The response revision is no longer pending.");
    await tx.update(publisherResponseRevisions).set({moderationStatus:input.decision,reviewedByStaffPrincipalId:input.staffPrincipalId,decisionCode:reasonCode,reviewedAt:now}).where(eq(publisherResponseRevisions.id,revision.id));
    await tx.update(publisherResponses).set({status:input.decision==="approved"?"published":(response.publishedRevisionId?"published":"rejected"),publishedRevisionId:input.decision==="approved"?revision.id:response.publishedRevisionId,pendingRevisionId:null,updatedAt:now}).where(eq(publisherResponses.id,response.id));
    if (input.decision === "approved") {
      await emitReviewProjectionEvent(tx, {
        reviewId: review.id, appId: review.appId, canonicalUserId: review.canonicalUserId,
        publisherAffiliation: review.publisherAffiliation, aggregateVersion: review.aggregateVersion,
        publishedRevisionId: review.publishedRevisionId, operation: "upsert", now
      });
      await createMarketplaceNotificationInTransaction(tx, {
        recipientCanonicalUserId: review.canonicalUserId,
        eventType: "review.publisher_response.published",
        category: "review",
        classification: "optional",
        title: "A publisher responded to your review",
        body: "A publisher response to your review is now available.",
        idempotencyKey: "publisher-response-published:" + response.id + ":" + revision.id,
        now
      });
    }
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId:input.staffPrincipalId,subjectStaffId:null,action:responseAction,reason:note.slice(0,1000),metadata:responseMetadata,now: now});
    return {responseId:response.id,revisionId:revision.id,status:input.decision,replayed:false};
  });
}