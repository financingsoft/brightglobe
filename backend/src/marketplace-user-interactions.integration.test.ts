import assert from "node:assert/strict";
import test from "node:test";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { asc, eq } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { schema } from "./db/schema.js";
import {
  appBookmarks, appListingRevisions, apps, appRatingAggregates, auditEvents, domainOutbox, developerFollows, developerMemberships, developers, marketplaceNotifications, marketplaceSchema, moderationCases, publisherResponses,
  reviewModerationAssignments, reviewRevisions, reviewVotes, reviews, marketplaceAnalyticsEvents
} from "./db/marketplace-schema.js";
import { createUuidV7 } from "./identity/ids.js";
import { createDeveloperOrganization } from "./services/marketplace-developers.js";
import { createMarketplaceApp } from "./services/marketplace-apps.js";
import {
  editMarketplaceReview, getMarketplaceReviewVoteStatuses, listMarketplaceUserReviews, MarketplaceReviewError, submitMarketplaceReview, voteOnMarketplaceReview, withdrawMarketplaceReview
} from "./marketplace-reviews.js";
import {
  claimReviewModeration as claimReviewModerationRaw,
  ReviewModerationAssignmentError,
  decideReviewModeration as decideReviewModerationRaw,
  recordReviewModerationFinding as recordReviewModerationFindingRaw,
  requestReviewEnforcement as requestReviewEnforcementRaw,
  decideReviewEnforcement as decideReviewEnforcementRaw,
  decidePublisherResponse as decidePublisherResponseRaw
} from "./marketplace-review-moderation-service.js";
import { parseStaffAuditKeyring } from "./staff-audit-chain.js";
import { createMarketplacePublisherResponse, editMarketplacePublisherResponse, getMarketplacePublisherResponse, MarketplacePublisherResponseError } from "./marketplace-publisher-responses.js";
import {
  bookmarkMarketplaceApp, followMarketplaceDeveloper, followMarketplaceDeveloperBySlug, getMarketplaceAppBookmarkStatus, getMarketplaceDeveloperFollowStatusBySlug, listMarketplaceUserLibrary,
  removeMarketplaceAppBookmark, unfollowMarketplaceDeveloper, unfollowMarketplaceDeveloperBySlug
} from "./marketplace-user-interactions.js";

const testAuditKeyring = parseStaffAuditKeyring(
  JSON.stringify({ "integration-test": btoa("01234567890123456789012345678901") }),
  "integration-test"
)!;

const claimReviewModeration = (db: Database, input: Omit<Parameters<typeof claimReviewModerationRaw>[1], "auditKeyring">) =>
  claimReviewModerationRaw(db, { ...input, auditKeyring: testAuditKeyring });
const recordReviewModerationFinding = (db: Database, input: Omit<Parameters<typeof recordReviewModerationFindingRaw>[1], "auditKeyring">) =>
  recordReviewModerationFindingRaw(db, { ...input, auditKeyring: testAuditKeyring });
const decideReviewModeration = (db: Database, input: Omit<Parameters<typeof decideReviewModerationRaw>[1], "auditKeyring">) =>
  decideReviewModerationRaw(db, { ...input, auditKeyring: testAuditKeyring });
const requestReviewEnforcement = (db: Database, input: Omit<Parameters<typeof requestReviewEnforcementRaw>[1], "auditKeyring">) =>
  requestReviewEnforcementRaw(db, { ...input, auditKeyring: testAuditKeyring });
const decideReviewEnforcement = (db: Database, input: Omit<Parameters<typeof decideReviewEnforcementRaw>[1], "auditKeyring">) =>
  decideReviewEnforcementRaw(db, { ...input, auditKeyring: testAuditKeyring });
const decidePublisherResponse = (db: Database, input: Omit<Parameters<typeof decidePublisherResponseRaw>[1], "auditKeyring">) =>
  decidePublisherResponseRaw(db, { ...input, auditKeyring: testAuditKeyring });

const connectionString = process.env.LOCAL_DATABASE_URL;

test("Round 8 review and user-library writes preserve ownership, idempotency and revision boundaries", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema: { ...schema, ...marketplaceSchema } }) as unknown as Database;
  const now = new Date();
  const ownerId = createUuidV7(now.getTime());
  const voterId = createUuidV7(now.getTime());
  const racingUserId = createUuidV7(now.getTime());
  const moderationAuthorId = createUuidV7(now.getTime());
  const claimRaceAuthorId = createUuidV7(now.getTime());
  const withdrawAuthorId = createUuidV7(now.getTime());
  const rejectedAuthorId = createUuidV7(now.getTime());
  const releaseManagerId = createUuidV7(now.getTime());
  const adminId = createUuidV7(now.getTime());
  const analystId = createUuidV7(now.getTime());
  const supportReadonlyId = createUuidV7(now.getTime());

  try {
    await pool.query("SELECT 1 FROM marketplace.review_votes LIMIT 0");
    await pool.query("SELECT 1 FROM marketplace.app_bookmarks LIMIT 0");
    await pool.query("INSERT INTO public.canonical_users(id) VALUES ($1), ($2), ($3), ($4), ($5), ($6), ($7), ($8), ($9), ($10), ($11)", [ownerId, voterId, racingUserId, moderationAuthorId, claimRaceAuthorId, withdrawAuthorId, rejectedAuthorId, releaseManagerId, adminId, analystId, supportReadonlyId]);

    const organization = await createDeveloperOrganization(db, {
      actorCanonicalUserId: ownerId,
      slug: "round8-interactions-" + ownerId.slice(-8),
      displayName: "Round 8 Interaction Publisher"
    });
    await db.update(developers).set({ status: "active", verificationStatus: "verified" })
      .where(eq(developers.id, organization.id));

    const app = await createMarketplaceApp(db, {
      developerId: organization.id,
      actorCanonicalUserId: ownerId,
      slug: "round8-interactions-app-" + ownerId.slice(-8),
      appType: "app",
      platforms: ["android"],
      localizations: [{
        locale: "en",
        name: "Round 8 Interaction App",
        description: "PostgreSQL integration fixture for review and user-library invariants."
      }],
      now
    });
    const [listingRevision] = await db.select({ id: appListingRevisions.id }).from(appListingRevisions)
      .where(eq(appListingRevisions.appId, app.id)).limit(1);
    assert.ok(listingRevision, "app creation must produce a listing revision");
    const reviewerId = createUuidV7(now.getTime());
    const authUserId = "round8-reviewer-" + reviewerId;
    await pool.query(
      'INSERT INTO public."user" (id, name, email, email_verified, two_factor_enabled) VALUES ($1, $2, $3, true, true)',
      [authUserId, "Round 8 Test Reviewer", authUserId + "@example.invalid"]
    );
    await pool.query(
      "INSERT INTO public.staff_principals (id, auth_user_id, status, display_label) VALUES ($1, $2, 'active', 'Round 8 Test Reviewer')",
      [reviewerId, authUserId]
    );
    const approverId = createUuidV7(now.getTime());
    const approverAuthUserId = "round8-approver-" + approverId;
    await pool.query(
      'INSERT INTO public."user" (id, name, email, email_verified, two_factor_enabled) VALUES ($1, $2, $3, true, true)',
      [approverAuthUserId, "Round 8 Test Approver", approverAuthUserId + "@example.invalid"]
    );
    await pool.query(
      "INSERT INTO public.staff_principals (id, auth_user_id, status, display_label) VALUES ($1, $2, 'active', 'Round 8 Test Approver')",
      [approverId, approverAuthUserId]
    );
    const competingReviewerId = createUuidV7(now.getTime());
    const competingReviewerAuthUserId = "round8-competing-reviewer-" + competingReviewerId;
    await pool.query(
      'INSERT INTO public."user" (id, name, email, email_verified, two_factor_enabled) VALUES ($1, $2, $3, true, true)',
      [competingReviewerAuthUserId, "Round 8 Competing Reviewer", competingReviewerAuthUserId + "@example.invalid"]
    );
    await pool.query(
      "INSERT INTO public.staff_principals (id, auth_user_id, status, display_label) VALUES ($1, $2, 'active', 'Round 8 Competing Reviewer')",
      [competingReviewerId, competingReviewerAuthUserId]
    );
    const categoryId = createUuidV7(now.getTime());
    await pool.query(
      "INSERT INTO marketplace.categories (id, slug, status) VALUES ($1, $2, 'active')",
      [categoryId, "round8-interactions-" + ownerId.slice(-8)]
    );
    await pool.query(
      "INSERT INTO marketplace.app_listing_revision_categories (revision_id, category_id) VALUES ($1, $2)",
      [listingRevision.id, categoryId]
    );
    await pool.query(
      "INSERT INTO marketplace.app_listing_platform_targets (id, revision_id, platform) VALUES ($1, $2, 'android') ON CONFLICT DO NOTHING",
      [createUuidV7(now.getTime()), listingRevision.id]
    );
    await pool.query(
      "UPDATE marketplace.app_listing_revisions SET status = 'submitted' WHERE id = $1",
      [listingRevision.id]
    );
    await pool.query(
      "UPDATE marketplace.app_listing_revisions SET status = 'approved', reviewed_by_staff_principal_id = $2, reviewed_by_canonical_user_id = NULL, reviewed_at = $3 WHERE id = $1",
      [listingRevision.id, reviewerId, now]
    );
    await pool.query(
      "UPDATE marketplace.app_listing_revisions SET status = 'published', published_at = $2 WHERE id = $1",
      [listingRevision.id, now]
    );
    await pool.query(
      "UPDATE marketplace.apps SET status = 'published', slug_locked_at = $2, published_at = $2 WHERE id = $1",
      [app.id, now]
    );

    const submitted = await submitMarketplaceReview(db, {
      appId: app.id, canonicalUserId: ownerId, rating: 5, title: "Useful", body: "A first-hand experience report.", now
    });
    assert.equal(submitted.status, "pending");
    const reviewAnalytics = await db.select().from(marketplaceAnalyticsEvents).where(eq(marketplaceAnalyticsEvents.canonicalUserId, ownerId));
    assert.equal(reviewAnalytics.filter((event) => event.eventName === "review_submitted" && event.appId === app.id).length, 1);
    const [createdReview] = await db.select().from(reviews).where(eq(reviews.id, submitted.reviewId)).limit(1);
    assert.equal(createdReview?.publisherAffiliation, "employee");
    assert.equal(createdReview?.pendingRevisionId, submitted.revisionId);

    await assert.rejects(
      () => submitMarketplaceReview(db, {
        appId: app.id, canonicalUserId: ownerId, rating: 4, body: "Duplicate review.", now
      }),
      (error: unknown) => error instanceof MarketplaceReviewError && error.code === "CONFLICT"
    );
    const reviewAnalyticsAfterDuplicate = await db.select().from(marketplaceAnalyticsEvents)
      .where(eq(marketplaceAnalyticsEvents.canonicalUserId, ownerId));
    assert.equal(reviewAnalyticsAfterDuplicate.filter((event) => event.eventName === "review_submitted" && event.appId === app.id).length, 1);

    await db.update(reviewRevisions).set({
      moderationStatus: "approved",
      reviewedByStaffPrincipalId: reviewerId,
      reviewedByCanonicalUserId: null,
      decisionCode: "approved",
      reviewedAt: now
    }).where(eq(reviewRevisions.id, submitted.revisionId));
    await db.update(reviews).set({
      status: "published", publishedRevisionId: submitted.revisionId, pendingRevisionId: null, publishedAt: now
    }).where(eq(reviews.id, submitted.reviewId));

    const edited = await editMarketplaceReview(db, {
      reviewId: submitted.reviewId, canonicalUserId: ownerId, rating: 4,
      title: "Updated", body: "An updated first-hand experience report.", now: new Date(now.getTime() + 1000)
    });
    assert.equal(edited.status, "pending");
    await assert.rejects(
      () => editMarketplaceReview(db, {
        reviewId: submitted.reviewId, canonicalUserId: ownerId, rating: 2,
        title: "Overlapping edit", body: "This second edit must not replace the pending revision.",
        now: new Date(now.getTime() + 1500)
      }),
      (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_STATE"
    );
    const [afterEdit] = await db.select().from(reviews).where(eq(reviews.id, submitted.reviewId)).limit(1);
    assert.equal(afterEdit?.status, "published");
    assert.equal(afterEdit?.publishedRevisionId, submitted.revisionId);
    assert.equal(afterEdit?.pendingRevisionId, edited.revisionId);
    const revisions = await db.select().from(reviewRevisions).where(eq(reviewRevisions.reviewId, submitted.reviewId));
    assert.deepEqual(revisions.map((revision) => revision.revisionNumber).sort(), [1, 2]);
    const claimRaceReview = await submitMarketplaceReview(db, {
      appId: app.id, canonicalUserId: claimRaceAuthorId, rating: 5,
      title: "Claim race review", body: "A first-hand review used to verify concurrent staff claims.", now
    });
    const competingClaims = [
      { staffPrincipalId: reviewerId, idempotencyKey: "round8-review-race-claim-a-0001" },
      { staffPrincipalId: competingReviewerId, idempotencyKey: "round8-review-race-claim-b-0001" }
    ];
    const claimRaceResults = await Promise.allSettled(competingClaims.map((attempt) => claimReviewModeration(db, {
      reviewId: claimRaceReview.reviewId,
      staffPrincipalId: attempt.staffPrincipalId,
      idempotencyKey: attempt.idempotencyKey,
      reason: "Competing reviewers are attempting to claim the same pending revision.",
      now
    })));
    assert.equal(claimRaceResults.filter((result) => result.status === "fulfilled").length, 1);
    const winningIndex = claimRaceResults.findIndex((result) => result.status === "fulfilled");
    const winningAttempt = competingClaims[winningIndex];
    const winningResult = claimRaceResults[winningIndex];
    const losingResult = claimRaceResults[1 - winningIndex];
    if (!winningAttempt || !winningResult || winningResult.status !== "fulfilled") {
      throw new Error("Exactly one concurrent review claim must succeed.");
    }
    if (!losingResult || losingResult.status !== "rejected") {
      throw new Error("The competing review claim must be rejected.");
    }
    if (!(losingResult.reason instanceof ReviewModerationAssignmentError)) {
      throw new Error("The losing claim must return a review assignment error.");
    }
    assert.equal(losingResult.reason.code, "ALREADY_ASSIGNED");
    const persistedClaims = await pool.query(
      "SELECT reviewer_staff_principal_id FROM marketplace.review_moderation_assignments WHERE review_id = $1 AND revision_id = $2 AND status = 'active'",
      [claimRaceReview.reviewId, claimRaceReview.revisionId]
    );
    assert.equal(persistedClaims.rowCount, 1);
    assert.equal(persistedClaims.rows[0]?.reviewer_staff_principal_id, winningAttempt.staffPrincipalId);
    const claimReplay = await claimReviewModeration(db, {
      reviewId: claimRaceReview.reviewId,
      staffPrincipalId: winningAttempt.staffPrincipalId,
      idempotencyKey: winningAttempt.idempotencyKey,
      reason: "Competing reviewers are attempting to claim the same pending revision.",
      now
    });
    assert.equal(claimReplay.replayed, true);
    assert.equal(claimReplay.assignmentId, winningResult.value.assignmentId);

    const pendingWithdrawal = await withdrawMarketplaceReview(db, {
      reviewId: claimRaceReview.reviewId, canonicalUserId: claimRaceAuthorId,
      now: new Date(now.getTime() + 2500)
    });
    assert.equal(pendingWithdrawal.status, "withdrawn");
    assert.equal(pendingWithdrawal.replayed, false);
    assert.equal(pendingWithdrawal.repostAllowedAt?.getTime(), now.getTime() + 2500 + 30 * 24 * 60 * 60 * 1000);
    const pendingWithdrawalReplay = await withdrawMarketplaceReview(db, {
      reviewId: claimRaceReview.reviewId, canonicalUserId: claimRaceAuthorId,
      now: new Date(now.getTime() + 2600)
    });
    assert.equal(pendingWithdrawalReplay.replayed, true);
    const [withdrawnPendingReview] = await db.select().from(reviews).where(eq(reviews.id, claimRaceReview.reviewId)).limit(1);
    assert.equal(withdrawnPendingReview?.status, "withdrawn");
    assert.equal(withdrawnPendingReview?.pendingRevisionId, claimRaceReview.revisionId);
    const withdrawnHistory = await listMarketplaceUserReviews(db, { canonicalUserId: claimRaceAuthorId, limit: 10 });
    assert.equal(withdrawnHistory.length, 1);
    assert.equal(withdrawnHistory[0]?.pendingRevision, null);
    assert.equal(withdrawnHistory[0]?.withdrawnRevision?.id, claimRaceReview.revisionId);
    const [cancelledClaim] = await db.select().from(reviewModerationAssignments)
      .where(eq(reviewModerationAssignments.reviewId, claimRaceReview.reviewId)).limit(1);
    assert.equal(cancelledClaim?.status, "cancelled");
    assert.ok(cancelledClaim?.completedAt);
    const [closedModerationCase] = await db.select().from(moderationCases)
      .where(eq(moderationCases.targetId, claimRaceReview.reviewId)).limit(1);
    assert.equal(closedModerationCase?.status, "closed");
    assert.equal(closedModerationCase?.resolutionCode, "author_withdrawn");
    assert.ok(closedModerationCase?.resolvedAt);
    const withdrawalAudit = await db.select().from(auditEvents)
      .where(eq(auditEvents.targetId, claimRaceReview.reviewId));
    assert.equal(withdrawalAudit.length, 1);
    assert.equal(withdrawalAudit[0]?.actorCanonicalUserId, claimRaceAuthorId);
    assert.equal(withdrawalAudit[0]?.action, "marketplace.review.withdrawn");
    assert.equal(withdrawalAudit[0]?.reasonCode, null);
    assert.equal((await db.select().from(domainOutbox).where(eq(domainOutbox.aggregateId, claimRaceReview.reviewId))).length, 0);

    const moderationReview = await submitMarketplaceReview(db, {
      appId: app.id, canonicalUserId: moderationAuthorId, rating: 4,
      title: "Independent review", body: "A first-hand review from a non-publisher account.", now
    });
    assert.equal(moderationReview.status, "pending");
    await db.insert(appRatingAggregates).values({
      appId: app.id, ratingCount: 0, ratingSum: 0,
      rating1Count: 0, rating2Count: 0, rating3Count: 0, rating4Count: 0, rating5Count: 0,
      updatedAt: now
    });
    const claim = await claimReviewModeration(db, {
      reviewId: moderationReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-review-claim-000001",
      reason: "Reviewing the first-hand review revision.", now
    });
    assert.equal(claim.revisionId, moderationReview.revisionId);
    const finding = await recordReviewModerationFinding(db, {
      reviewId: moderationReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-review-finding-0001",
      reasonCode: "off_topic_or_not_firsthand",
      note: "The submitted content was checked against the first-hand review policy.", now
    });
    assert.equal(finding.replayed, false);
    const decision = await decideReviewModeration(db, {
      reviewId: moderationReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-review-decision-0001",
      decision: "approved", reasonCode: "other_policy_violation",
      note: "The review is eligible for publication after moderation.", now
    });
    assert.equal(decision.status, "published");
    assert.equal(decision.revisionId, moderationReview.revisionId);
    const [ratingAggregate] = await db.select().from(appRatingAggregates).where(eq(appRatingAggregates.appId, app.id));
    assert.equal(ratingAggregate?.ratingCount, 1);
    assert.equal(ratingAggregate?.ratingSum, 4);
    assert.equal(ratingAggregate?.rating4Count, 1);
    assert.equal(ratingAggregate?.rating5Count, 0);
    const projectionEvents = await db.select().from(domainOutbox).where(eq(domainOutbox.aggregateId, moderationReview.reviewId)).orderBy(asc(domainOutbox.aggregateVersion));
    assert.equal(projectionEvents.length, 1);
    assert.equal(projectionEvents[0]?.eventType, "review.projection.upsert.v1");
    assert.equal(projectionEvents[0]?.aggregateVersion, 2);
    const publicPayload = projectionEvents[0]?.payload.projection as Record<string, unknown>;
    assert.equal(publicPayload.helpfulCount, null);
    assert.equal("canonicalUserId" in publicPayload, false);
    assert.deepEqual(projectionEvents[0]?.invalidationTags, [
      "app:" + app.slug, "app:" + app.slug + ":reviews",
      "app:" + app.slug + ":rating", "locale:en"
    ]);
    const revisedModerationReview = await editMarketplaceReview(db, {
      reviewId: moderationReview.reviewId, canonicalUserId: moderationAuthorId,
      rating: 3, title: "Revised independent review",
      body: "A revised first-hand review with updated experience details.",
      now: new Date(now.getTime() + 3000)
    });
    assert.equal(revisedModerationReview.status, "pending");
    await claimReviewModeration(db, {
      reviewId: moderationReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-review-claim-000002",
      reason: "Reviewing the updated rating and review text.", now: new Date(now.getTime() + 3000)
    });
    await recordReviewModerationFinding(db, {
      reviewId: moderationReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-review-finding-0002",
      reasonCode: "off_topic_or_not_firsthand",
      note: "The edited revision was checked against the first-hand review policy.", now: new Date(now.getTime() + 3000)
    });
    await decideReviewModeration(db, {
      reviewId: moderationReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-review-decision-0002",
      decision: "approved", reasonCode: "other_policy_violation",
      note: "The revised review is eligible for publication after moderation.", now: new Date(now.getTime() + 3000)
    });
    const [afterRevisionAggregate] = await db.select().from(appRatingAggregates).where(eq(appRatingAggregates.appId, app.id));
    assert.equal(afterRevisionAggregate?.ratingCount, 1);
    assert.equal(afterRevisionAggregate?.ratingSum, 3);
    assert.equal(afterRevisionAggregate?.rating3Count, 1);
    assert.equal(afterRevisionAggregate?.rating4Count, 0);
    const afterRevisionEvents = await db.select().from(domainOutbox).where(eq(domainOutbox.aggregateId, moderationReview.reviewId));
    assert.equal(afterRevisionEvents.length, 2);
    assert.equal(afterRevisionEvents[1]?.aggregateVersion, 3);
    assert.equal((afterRevisionEvents[1]?.payload as { projection?: { publisherResponse?: unknown } }).projection?.publisherResponse, null);

    await db.insert(developerMemberships).values([
      { developerId: organization.id, canonicalUserId: releaseManagerId, role: "release_manager", status: "active", createdByCanonicalUserId: ownerId, createdAt: now, updatedAt: now },
      { developerId: organization.id, canonicalUserId: adminId, role: "admin", status: "active", createdByCanonicalUserId: ownerId, createdAt: now, updatedAt: now },
      { developerId: organization.id, canonicalUserId: analystId, role: "analyst", status: "active", createdByCanonicalUserId: ownerId, createdAt: now, updatedAt: now },
      { developerId: organization.id, canonicalUserId: supportReadonlyId, role: "support_readonly", status: "active", createdByCanonicalUserId: ownerId, createdAt: now, updatedAt: now }
    ]);
    const concurrentResponseCreates = await Promise.allSettled([
      createMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
        canonicalUserId: releaseManagerId, body: "Thank you for sharing this first-hand experience. We are reviewing your feedback.",
        now: new Date(now.getTime() + 5000)
      }),
      createMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
        canonicalUserId: releaseManagerId, body: "Thank you for sharing this first-hand experience. We are reviewing your feedback.",
        now: new Date(now.getTime() + 5000)
      })
    ]);
    const createWinner = concurrentResponseCreates.find((attempt) => attempt.status === "fulfilled");
    const createLoser = concurrentResponseCreates.find((attempt) => attempt.status === "rejected");
    if (!createWinner || createWinner.status !== "fulfilled" || !createLoser || createLoser.status !== "rejected") {
      throw new Error("Concurrent publisher response creation must have exactly one winner.");
    }
    assert.ok(createLoser.reason instanceof MarketplacePublisherResponseError);
    assert.equal(createLoser.reason.code, "CONFLICT");
    const publisherResponse = createWinner.value;
    assert.equal(publisherResponse.status, "pending");
    assert.equal(publisherResponse.revisionNumber, 1);
    await assert.rejects(
      () => createMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
        canonicalUserId: ownerId, body: "A duplicate publisher response.", now: new Date(now.getTime() + 5050)
      }),
      (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "CONFLICT"
    );
    const concurrentPublisherResponseApprovals = await Promise.all([
      decidePublisherResponse(db, {
        responseId: publisherResponse.responseId, staffPrincipalId: reviewerId,
        idempotencyKey: "round8-publisher-response-approve-0001",
        decision: "approved", reasonCode: "other_policy_violation",
        note: "The publisher response is policy compliant and may be published.", now: new Date(now.getTime() + 5100)
      }),
      decidePublisherResponse(db, {
        responseId: publisherResponse.responseId, staffPrincipalId: reviewerId,
        idempotencyKey: "round8-publisher-response-approve-0001",
        decision: "approved", reasonCode: "other_policy_violation",
        note: "The publisher response is policy compliant and may be published.", now: new Date(now.getTime() + 5100)
      })
    ]);
    assert.equal(concurrentPublisherResponseApprovals.filter((result) => result.replayed).length, 1);
    assert.equal(concurrentPublisherResponseApprovals.filter((result) => !result.replayed).length, 1);
    const [approvedPublisherResponse] = await db.select().from(publisherResponses)
      .where(eq(publisherResponses.id, publisherResponse.responseId)).limit(1);
    const originalResponseRevisionId = approvedPublisherResponse?.publishedRevisionId;
    assert.ok(originalResponseRevisionId);
    const firstPublisherResponseNotifications = await db.select().from(marketplaceNotifications)
      .where(eq(marketplaceNotifications.recipientCanonicalUserId, moderationAuthorId));
    assert.equal(firstPublisherResponseNotifications.length, 1);
    assert.equal(firstPublisherResponseNotifications[0]?.eventType, "review.publisher_response.published");
    assert.equal(firstPublisherResponseNotifications[0]?.category, "review");
    assert.equal(firstPublisherResponseNotifications[0]?.classification, "optional");
    assert.equal(firstPublisherResponseNotifications[0]?.title, "A publisher responded to your review");
    assert.equal(firstPublisherResponseNotifications[0]?.body, "A publisher response to your review is now available.");
    assert.equal(firstPublisherResponseNotifications[0]?.idempotencyKey,
      "publisher-response-published:" + publisherResponse.responseId + ":" + originalResponseRevisionId);
    const firstPublisherProjectionEvents = await db.select().from(domainOutbox)
      .where(eq(domainOutbox.aggregateId, moderationReview.reviewId)).orderBy(asc(domainOutbox.aggregateVersion));
    assert.equal(firstPublisherProjectionEvents.length, 3);
    assert.equal(firstPublisherProjectionEvents[2]?.eventType, "review.projection.upsert.v1");
    const firstPublicPublisherResponse = (firstPublisherProjectionEvents[2]?.payload as {
      projection?: { publisherResponse?: { body?: string; publishedAt?: string } | null }
    }).projection?.publisherResponse;
    assert.equal(firstPublicPublisherResponse?.body, "Thank you for sharing this first-hand experience. We are reviewing your feedback.");
    assert.equal(firstPublicPublisherResponse?.publishedAt, new Date(now.getTime() + 5100).toISOString());
    assert.equal("staffPrincipalId" in (firstPublicPublisherResponse ?? {}), false);
    const concurrentResponseEdits = await Promise.allSettled([
      editMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
        canonicalUserId: adminId, body: "We have updated our response with additional context.",
        now: new Date(now.getTime() + 5200)
      }),
      editMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
        canonicalUserId: adminId, body: "We have updated our response with additional context.",
        now: new Date(now.getTime() + 5200)
      })
    ]);
    const editWinner = concurrentResponseEdits.find((attempt) => attempt.status === "fulfilled");
    const editLoser = concurrentResponseEdits.find((attempt) => attempt.status === "rejected");
    if (!editWinner || editWinner.status !== "fulfilled" || !editLoser || editLoser.status !== "rejected") {
      throw new Error("Concurrent publisher response edits must have exactly one winner.");
    }
    assert.ok(editLoser.reason instanceof MarketplacePublisherResponseError);
    assert.equal(editLoser.reason.code, "INVALID_STATE");
    const editedPublisherResponse = editWinner.value;
    assert.equal(editedPublisherResponse.revisionNumber, 2);
    await assert.rejects(
      () => editMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
        canonicalUserId: ownerId, body: "Overlapping publisher response edit.",
        now: new Date(now.getTime() + 5250)
      }),
      (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "INVALID_STATE"
    );
    await assert.rejects(
      () => editMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
        canonicalUserId: analystId, body: "Analysts cannot author publisher responses.",
        now: new Date(now.getTime() + 5260)
      }),
      (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "FORBIDDEN"
    );
    await assert.rejects(
      () => editMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
        canonicalUserId: supportReadonlyId, body: "Read-only support cannot author publisher responses.",
        now: new Date(now.getTime() + 5270)
      }),
      (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "FORBIDDEN"
    );
    await decidePublisherResponse(db, {
      responseId: publisherResponse.responseId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-publisher-response-reject-edit-0001",
      decision: "rejected", reasonCode: "other_policy_violation",
      note: "The edited publisher response requires further policy changes.", now: new Date(now.getTime() + 5300)
    });
    const [afterRejectedResponseEdit] = await db.select().from(publisherResponses)
      .where(eq(publisherResponses.id, publisherResponse.responseId)).limit(1);
    assert.equal(afterRejectedResponseEdit?.status, "published");
    assert.equal(afterRejectedResponseEdit?.publishedRevisionId, originalResponseRevisionId);
    assert.equal(afterRejectedResponseEdit?.pendingRevisionId, null);
    const notificationsAfterRejectedEdit = await db.select().from(marketplaceNotifications)
      .where(eq(marketplaceNotifications.recipientCanonicalUserId, moderationAuthorId));
    assert.equal(notificationsAfterRejectedEdit.length, 1, "a rejected publisher-response edit must not notify the review author");
    const afterRejectedProjectionEvents = await db.select().from(domainOutbox)
      .where(eq(domainOutbox.aggregateId, moderationReview.reviewId)).orderBy(asc(domainOutbox.aggregateVersion));
    assert.equal(afterRejectedProjectionEvents.length, 3);
    const privatePublisherResponse = await getMarketplacePublisherResponse(db, {
      developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
      canonicalUserId: ownerId
    });
    assert.equal((privatePublisherResponse as { publishedRevision?: { id?: string } }).publishedRevision?.id, originalResponseRevisionId);
    assert.equal("reviewedByStaffPrincipalId" in ((privatePublisherResponse as { revisions: Array<Record<string, unknown>> }).revisions[0] ?? {}), false);
    await assert.rejects(
      () => getMarketplacePublisherResponse(db, {
        developerId: createUuidV7(now.getTime() + 6000), appId: app.id,
        reviewId: moderationReview.reviewId, canonicalUserId: releaseManagerId
      }),
      (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "NOT_FOUND"
    );
    await assert.rejects(
      () => getMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: createUuidV7(now.getTime() + 6001),
        reviewId: moderationReview.reviewId, canonicalUserId: releaseManagerId
      }),
      (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "NOT_FOUND"
    );
    const ownerEditedPublisherResponse = await editMarketplacePublisherResponse(db, {
      developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
      canonicalUserId: ownerId, body: "The publisher has supplied a final, owner-reviewed response.",
      now: new Date(now.getTime() + 5400)
    });
    assert.equal(ownerEditedPublisherResponse.revisionNumber, 3);
    await decidePublisherResponse(db, {
      responseId: publisherResponse.responseId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-publisher-response-approve-edit-0001",
      decision: "approved", reasonCode: "other_policy_violation",
      note: "The owner-edited publisher response is policy compliant.", now: new Date(now.getTime() + 5500)
    });
    const finalPrivatePublisherResponse = await getMarketplacePublisherResponse(db, {
      developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
      canonicalUserId: ownerId
    });
    assert.equal((finalPrivatePublisherResponse as { publishedRevision?: { id?: string } }).publishedRevision?.id, ownerEditedPublisherResponse.revisionId);
    const finalPublisherProjectionEvents = await db.select().from(domainOutbox)
      .where(eq(domainOutbox.aggregateId, moderationReview.reviewId)).orderBy(asc(domainOutbox.aggregateVersion));
    assert.equal(finalPublisherProjectionEvents.length, 4);
    const finalPublicPublisherResponse = (finalPublisherProjectionEvents[3]?.payload as {
      projection?: { publisherResponse?: { body?: string; publishedAt?: string } | null }
    }).projection?.publisherResponse;
    assert.equal(finalPublicPublisherResponse?.body, "The publisher has supplied a final, owner-reviewed response.");
    assert.equal(finalPublicPublisherResponse?.publishedAt, new Date(now.getTime() + 5500).toISOString());
    const finalPublisherResponseNotifications = await db.select().from(marketplaceNotifications)
      .where(eq(marketplaceNotifications.recipientCanonicalUserId, moderationAuthorId));
    assert.equal(finalPublisherResponseNotifications.length, 2, "each newly published response revision should notify exactly once");
    assert.equal(new Set(finalPublisherResponseNotifications.map((item) => item.idempotencyKey)).size, 2);
    assert.ok(finalPublisherResponseNotifications.some((item) =>
      item.idempotencyKey === "publisher-response-published:" + publisherResponse.responseId + ":" + ownerEditedPublisherResponse.revisionId
    ));
    assert.ok(finalPublisherResponseNotifications.every((item) =>
      !item.body.includes("The publisher has supplied a final") && !item.body.includes("Thank you for sharing")
    ));
    const publisherResponseAudit = await db.select().from(auditEvents)
      .where(eq(auditEvents.targetId, publisherResponse.responseId)).orderBy(asc(auditEvents.createdAt));
    assert.equal(publisherResponseAudit.length, 3);
    assert.deepEqual(publisherResponseAudit.map((event) => event.action), [
      "marketplace.publisher_response.created",
      "marketplace.publisher_response.edited",
      "marketplace.publisher_response.edited"
    ]);
    assert.deepEqual(publisherResponseAudit.map((event) => event.actorCanonicalUserId), [
      releaseManagerId, adminId, ownerId
    ]);

    const enforcement = await requestReviewEnforcement(db, {
      reviewId: moderationReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-review-hide-request-0001",
      action: "hide", reasonCode: "spam_or_advertising",
      note: "Requesting a second-person review of the published content.", now: new Date(now.getTime() + 4000)
    });
    await assert.rejects(
      () => decideReviewEnforcement(db, {
        requestId: enforcement.requestId, staffPrincipalId: reviewerId,
        idempotencyKey: "round8-review-hide-decision-0001",
        decision: "approved", note: "The requester cannot approve their own enforcement request.", now: new Date(now.getTime() + 4000)
      })
    );
    const enforced = await decideReviewEnforcement(db, {
      requestId: enforcement.requestId, staffPrincipalId: approverId,
      idempotencyKey: "round8-review-hide-decision-0002",
      decision: "approved", note: "The independent approver confirms the policy violation.", now: new Date(now.getTime() + 4000)
    });
    assert.equal(enforced.status, "approved");
    const [hiddenRatingAggregate] = await db.select().from(appRatingAggregates).where(eq(appRatingAggregates.appId, app.id));
    assert.equal(hiddenRatingAggregate?.ratingCount, 0);
    assert.equal(hiddenRatingAggregate?.ratingSum, 0);
    await assert.rejects(
      () => createMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: moderationReview.reviewId,
        canonicalUserId: ownerId, body: "A response cannot be created for a hidden review.",
        now: new Date(now.getTime() + 5600)
      }),
      (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "INVALID_STATE"
    );
    await assert.rejects(
      () => submitMarketplaceReview(db, {
        appId: app.id, canonicalUserId: moderationAuthorId, rating: 5,
        body: "A hidden review cannot be bypassed with a replacement.", now: new Date(now.getTime() + 4500)
      }),
      (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_STATE"
    );
    await assert.rejects(
      () => withdrawMarketplaceReview(db, {
        reviewId: moderationReview.reviewId, canonicalUserId: moderationAuthorId,
        now: new Date(now.getTime() + 4500)
      }),
      (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_STATE"
    );
    const finalProjectionEvents = await db.select().from(domainOutbox).where(eq(domainOutbox.aggregateId, moderationReview.reviewId));
    assert.equal(finalProjectionEvents.length, 5);
    assert.equal(finalProjectionEvents[4]?.eventType, "review.projection.delete.v1");
    assert.equal(finalProjectionEvents[4]?.aggregateVersion, 6);

    const withdrawReview = await submitMarketplaceReview(db, {
      appId: app.id, canonicalUserId: withdrawAuthorId, rating: 5,
      title: "Author withdrawal", body: "A published review that its author may later withdraw.", now
    });
    await db.update(reviewRevisions).set({
      moderationStatus: "approved", reviewedByStaffPrincipalId: reviewerId,
      reviewedByCanonicalUserId: null, decisionCode: "approved", reviewedAt: now
    }).where(eq(reviewRevisions.id, withdrawReview.revisionId));
    await db.update(reviews).set({
      status: "published", publishedRevisionId: withdrawReview.revisionId,
      pendingRevisionId: null, publishedAt: now
    }).where(eq(reviews.id, withdrawReview.reviewId));
    await db.update(appRatingAggregates).set({
      ratingCount: 1, ratingSum: 5,
      rating1Count: 0, rating2Count: 0, rating3Count: 0, rating4Count: 0, rating5Count: 1,
      updatedAt: now
    }).where(eq(appRatingAggregates.appId, app.id));
    await assert.rejects(
      () => withdrawMarketplaceReview(db, {
        reviewId: withdrawReview.reviewId, canonicalUserId: voterId, now: new Date(now.getTime() + 5000)
      }),
      (error: unknown) => error instanceof MarketplaceReviewError && error.code === "NOT_FOUND"
    );
    const concurrentWithdrawals = await Promise.all([
      withdrawMarketplaceReview(db, {
        reviewId: withdrawReview.reviewId, canonicalUserId: withdrawAuthorId, now: new Date(now.getTime() + 5000)
      }),
      withdrawMarketplaceReview(db, {
        reviewId: withdrawReview.reviewId, canonicalUserId: withdrawAuthorId, now: new Date(now.getTime() + 5000)
      })
    ]);
    assert.equal(concurrentWithdrawals.filter((result) => !result.replayed).length, 1);
    assert.equal(concurrentWithdrawals.filter((result) => result.replayed).length, 1);
    const [withdrawnAggregate] = await db.select().from(appRatingAggregates).where(eq(appRatingAggregates.appId, app.id));
    assert.equal(withdrawnAggregate?.ratingCount, 0);
    assert.equal(withdrawnAggregate?.ratingSum, 0);
    assert.equal(withdrawnAggregate?.rating5Count, 0);
    const [withdrawnPublishedReview] = await db.select().from(reviews).where(eq(reviews.id, withdrawReview.reviewId)).limit(1);
    assert.equal(withdrawnPublishedReview?.status, "withdrawn");
    assert.equal(withdrawnPublishedReview?.pendingRevisionId, null);
    assert.equal(withdrawnPublishedReview?.publishedRevisionId, withdrawReview.revisionId);
    assert.equal(withdrawnPublishedReview?.repostAllowedAt?.getTime(), now.getTime() + 5000 + 30 * 24 * 60 * 60 * 1000);
    const withdrawalEvents = await db.select().from(domainOutbox)
      .where(eq(domainOutbox.aggregateId, withdrawReview.reviewId)).orderBy(asc(domainOutbox.aggregateVersion));
    assert.equal(withdrawalEvents.length, 1);
    assert.equal(withdrawalEvents[0]?.eventType, "review.projection.delete.v1");
    assert.equal(withdrawalEvents[0]?.aggregateVersion, 2);
    assert.equal("projection" in (withdrawalEvents[0]?.payload ?? {}), false);
    const withdrawalReplay = await withdrawMarketplaceReview(db, {
      reviewId: withdrawReview.reviewId, canonicalUserId: withdrawAuthorId, now: new Date(now.getTime() + 6000)
    });
    assert.equal(withdrawalReplay.replayed, true);
    assert.equal((await db.select().from(domainOutbox).where(eq(domainOutbox.aggregateId, withdrawReview.reviewId))).length, 1);
    const withdrawCooldownEnd = new Date(now.getTime() + 5000 + 30 * 24 * 60 * 60 * 1000);
    await assert.rejects(
      () => submitMarketplaceReview(db, {
        appId: app.id, canonicalUserId: withdrawAuthorId, rating: 4, body: "Too early to repost.",
        now: new Date(withdrawCooldownEnd.getTime() - 1)
      }),
      (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_STATE"
    );
    const replacementAfterWithdrawal = await submitMarketplaceReview(db, {
      appId: app.id, canonicalUserId: withdrawAuthorId, rating: 4,
      body: "Replacement review after the full withdrawal cooldown.", now: withdrawCooldownEnd
    });
    assert.equal(replacementAfterWithdrawal.status, "pending");
    const withdrawalHistoryRows = await db.select().from(reviews)
      .where(eq(reviews.canonicalUserId, withdrawAuthorId));
    assert.equal(withdrawalHistoryRows.length, 2);
    assert.equal(withdrawalHistoryRows.filter((row) => row.repostAllowedAt === null).length, 1);

    const rejectedReview = await submitMarketplaceReview(db, {
      appId: app.id, canonicalUserId: rejectedAuthorId, rating: 2,
      body: "A first submission that will be rejected by moderation.", now
    });
    await assert.rejects(
      () => createMarketplacePublisherResponse(db, {
        developerId: organization.id, appId: app.id, reviewId: rejectedReview.reviewId,
        canonicalUserId: ownerId, body: "A publisher cannot respond to a pending review.", now
      }),
      (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "INVALID_STATE"
    );
    await claimReviewModeration(db, {
      reviewId: rejectedReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-repost-reject-claim-0001",
      reason: "Reviewing a first submission for repost cooldown acceptance.", now
    });
    await recordReviewModerationFinding(db, {
      reviewId: rejectedReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-repost-reject-finding-01",
      reasonCode: "off_topic_or_not_firsthand",
      note: "The submission does not describe a first-hand app experience.", now
    });
    await decideReviewModeration(db, {
      reviewId: rejectedReview.reviewId, staffPrincipalId: reviewerId,
      idempotencyKey: "round8-repost-reject-decision-01",
      decision: "rejected", reasonCode: "off_topic_or_not_firsthand",
      note: "The first submission is rejected under the first-hand experience policy.", now
    });
    const rejectionCooldownEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const [rejectedReviewRow] = await db.select().from(reviews)
      .where(eq(reviews.id, rejectedReview.reviewId)).limit(1);
    assert.equal(rejectedReviewRow?.status, "rejected");
    assert.equal(rejectedReviewRow?.repostAllowedAt?.getTime(), rejectionCooldownEnd.getTime());
    await assert.rejects(
      () => submitMarketplaceReview(db, {
        appId: app.id, canonicalUserId: rejectedAuthorId, rating: 3,
        body: "A premature replacement after rejection.", now: new Date(rejectionCooldownEnd.getTime() - 1)
      }),
      (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_STATE"
    );
    const replacementAfterRejection = await submitMarketplaceReview(db, {
      appId: app.id, canonicalUserId: rejectedAuthorId, rating: 3,
      body: "A replacement after the rejected-first-submission cooldown.", now: rejectionCooldownEnd
    });
    assert.equal(replacementAfterRejection.status, "pending");
    const rejectionHistoryRows = await db.select().from(reviews)
      .where(eq(reviews.canonicalUserId, rejectedAuthorId));
    assert.equal(rejectionHistoryRows.length, 2);
    assert.equal(rejectionHistoryRows.filter((row) => row.repostAllowedAt === null).length, 1);


    await assert.rejects(
      () => editMarketplaceReview(db, {
        reviewId: submitted.reviewId, canonicalUserId: voterId, rating: 3, body: "Not the owner.", now
      }),
      (error: unknown) => error instanceof MarketplaceReviewError && error.code === "NOT_FOUND"
    );

    await assert.rejects(
      () => voteOnMarketplaceReview(db, {
        reviewId: submitted.reviewId, canonicalUserId: ownerId, vote: "helpful", now
      }),
      (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_STATE"
    );
    assert.deepEqual(await getMarketplaceReviewVoteStatuses(db, {
      reviewIds: [submitted.reviewId], canonicalUserId: voterId
    }), { votes: { [submitted.reviewId]: { vote: null, canVote: true } } });
    assert.deepEqual(await getMarketplaceReviewVoteStatuses(db, {
      reviewIds: [submitted.reviewId], canonicalUserId: ownerId
    }), { votes: { [submitted.reviewId]: { vote: null, canVote: false } } });
    await voteOnMarketplaceReview(db, {
      reviewId: submitted.reviewId, canonicalUserId: voterId, vote: "helpful", now
    });
    await voteOnMarketplaceReview(db, {
      reviewId: submitted.reviewId, canonicalUserId: voterId, vote: "not_helpful", now: new Date(now.getTime() + 2000)
    });
    const voterRows = await db.select().from(reviewVotes).where(eq(reviewVotes.reviewId, submitted.reviewId));
    assert.equal(voterRows.length, 1);
    assert.equal(voterRows[0]?.vote, "not_helpful");
    assert.deepEqual(await getMarketplaceReviewVoteStatuses(db, {
      reviewIds: [submitted.reviewId], canonicalUserId: voterId
    }), { votes: { [submitted.reviewId]: { vote: "not_helpful", canVote: true } } });

    const race = await Promise.allSettled([
      submitMarketplaceReview(db, { appId: app.id, canonicalUserId: racingUserId, rating: 5, body: "Concurrent A.", now }),
      submitMarketplaceReview(db, { appId: app.id, canonicalUserId: racingUserId, rating: 4, body: "Concurrent B.", now })
    ]);
    assert.equal(race.filter((result) => result.status === "fulfilled").length, 1);
    const rejected = race.find((result): result is PromiseRejectedResult => result.status === "rejected");
    assert.ok(rejected?.reason instanceof MarketplaceReviewError);
    assert.equal(rejected.reason.code, "CONFLICT");

    const bookmarkOne = await bookmarkMarketplaceApp(db, { appId: app.id, canonicalUserId: ownerId, now });
    const bookmarkReplay = await bookmarkMarketplaceApp(db, { appId: app.id, canonicalUserId: ownerId, now });
    assert.equal(bookmarkOne.changed, true);
    assert.equal(bookmarkReplay.changed, false);
    assert.deepEqual(await getMarketplaceAppBookmarkStatus(db, { appId: app.id, canonicalUserId: ownerId }), { bookmarked: true });
    const followOne = await followMarketplaceDeveloperBySlug(db, { developerSlug: "round8-interactions-" + ownerId.slice(-8), canonicalUserId: ownerId, now });
    const followReplay = await followMarketplaceDeveloperBySlug(db, { developerSlug: "round8-interactions-" + ownerId.slice(-8), canonicalUserId: ownerId, now });
    assert.equal(followOne.changed, true);
    assert.equal(followReplay.changed, false);
    assert.deepEqual(await getMarketplaceDeveloperFollowStatusBySlug(db, {
      developerSlug: "round8-interactions-" + ownerId.slice(-8), canonicalUserId: ownerId
    }), { following: true });

    const ownerReviews = await listMarketplaceUserReviews(db, { canonicalUserId: ownerId, limit: 10 });
    assert.equal(ownerReviews.length, 1);
    assert.equal(ownerReviews[0]?.id, submitted.reviewId);
    assert.equal(ownerReviews[0]?.publishedRevision?.id, submitted.revisionId);
    assert.equal(ownerReviews[0]?.pendingRevision?.id, edited.revisionId);
    const otherReviews = await listMarketplaceUserReviews(db, { canonicalUserId: voterId, limit: 10 });
    assert.deepEqual(otherReviews, []);

    const ownerLibrary = await listMarketplaceUserLibrary(db, { canonicalUserId: ownerId, limit: 10 });
    assert.equal(ownerLibrary.bookmarks.length, 1);
    assert.equal(ownerLibrary.bookmarks[0]?.appId, app.id);
    assert.equal(ownerLibrary.follows.length, 1);
    assert.equal(ownerLibrary.follows[0]?.developerId, organization.id);
    const otherLibrary = await listMarketplaceUserLibrary(db, { canonicalUserId: voterId, limit: 10 });
    assert.deepEqual(otherLibrary, { bookmarks: [], follows: [] });

    // Replaying concurrent bookmark/follow writes must still create one row per user/target.
    const concurrentBookmarks = await Promise.all([
      bookmarkMarketplaceApp(db, { appId: app.id, canonicalUserId: voterId, now }),
      bookmarkMarketplaceApp(db, { appId: app.id, canonicalUserId: voterId, now }),
      bookmarkMarketplaceApp(db, { appId: app.id, canonicalUserId: voterId, now })
    ]);
    assert.equal(concurrentBookmarks.filter((result) => result.changed).length, 1);
    assert.equal(concurrentBookmarks.every((result) => result.bookmarked), true);
    const bookmarkAnalytics = await db.select().from(marketplaceAnalyticsEvents).where(eq(marketplaceAnalyticsEvents.canonicalUserId, voterId));
    assert.equal(bookmarkAnalytics.filter((event) => event.eventName === "bookmark" && event.appId === app.id).length, 1);

    const concurrentFollows = await Promise.all([
      followMarketplaceDeveloper(db, { developerId: organization.id, canonicalUserId: voterId, now }),
      followMarketplaceDeveloper(db, { developerId: organization.id, canonicalUserId: voterId, now }),
      followMarketplaceDeveloper(db, { developerId: organization.id, canonicalUserId: voterId, now })
    ]);
    assert.equal(concurrentFollows.filter((result) => result.changed).length, 1);
    assert.equal(concurrentFollows.every((result) => result.following), true);
    const followAnalytics = await db.select().from(marketplaceAnalyticsEvents).where(eq(marketplaceAnalyticsEvents.canonicalUserId, voterId));
    assert.equal(followAnalytics.filter((event) => event.eventName === "follow_developer" && event.appId === null).length, 1);

    // A second account cannot remove the owner's saved state.
    const crossAccountUnbookmark = await removeMarketplaceAppBookmark(db, { appId: app.id, canonicalUserId: voterId });
    assert.equal(crossAccountUnbookmark.changed, true);
    assert.deepEqual(await getMarketplaceAppBookmarkStatus(db, { appId: app.id, canonicalUserId: ownerId }), { bookmarked: true });
    const crossAccountUnfollow = await unfollowMarketplaceDeveloper(db, { developerId: organization.id, canonicalUserId: voterId });
    assert.equal(crossAccountUnfollow.changed, true);
    assert.deepEqual(await getMarketplaceDeveloperFollowStatusBySlug(db, {
      developerSlug: "round8-interactions-" + ownerId.slice(-8), canonicalUserId: ownerId
    }), { following: true });

    const unbookmarked = await removeMarketplaceAppBookmark(db, { appId: app.id, canonicalUserId: ownerId });
    const unbookmarkedReplay = await removeMarketplaceAppBookmark(db, { appId: app.id, canonicalUserId: ownerId });
    assert.equal(unbookmarked.changed, true);
    assert.equal(unbookmarkedReplay.changed, false);
    assert.deepEqual(await getMarketplaceAppBookmarkStatus(db, { appId: app.id, canonicalUserId: ownerId }), { bookmarked: false });
    const unfollowed = await unfollowMarketplaceDeveloperBySlug(db, { developerSlug: "round8-interactions-" + ownerId.slice(-8), canonicalUserId: ownerId });
    const unfollowedReplay = await unfollowMarketplaceDeveloperBySlug(db, { developerSlug: "round8-interactions-" + ownerId.slice(-8), canonicalUserId: ownerId });
    assert.equal(unfollowed.changed, true);
    assert.equal(unfollowedReplay.changed, false);
    assert.deepEqual(await getMarketplaceDeveloperFollowStatusBySlug(db, {
      developerSlug: "round8-interactions-" + ownerId.slice(-8), canonicalUserId: ownerId
    }), { following: false });

    const [bookmarkCount] = await db.select({ appId: appBookmarks.appId }).from(appBookmarks)
      .where(eq(appBookmarks.appId, app.id)).limit(1);
    const [followCount] = await db.select({ developerId: developerFollows.developerId }).from(developerFollows)
      .where(eq(developerFollows.developerId, organization.id)).limit(1);
    assert.equal(bookmarkCount, undefined);
    assert.equal(followCount, undefined);
  } finally {
    await pool.end();
  }
});