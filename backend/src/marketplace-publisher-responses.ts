import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "./db/client.js";
import {
  apps, auditEvents, developerMemberships, developers, publisherResponses,
  publisherResponseRevisions, reviews
} from "./db/marketplace-schema.js";
import { createUuidV7, isUuidV7 } from "./identity/ids.js";

export class MarketplacePublisherResponseError extends Error {
  constructor(
    readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT" | "INVALID_STATE",
    message: string
  ) {
    super(message);
    this.name = "MarketplacePublisherResponseError";
  }
}

const RESPONSE_ROLES = ["owner", "admin", "release_manager"] as const;

function validateInput(input: {
  developerId: string; appId: string; reviewId: string; canonicalUserId: string;
  body?: string; now?: Date;
}) {
  if (![input.developerId, input.appId, input.reviewId, input.canonicalUserId].every(isUuidV7) ||
      (input.body !== undefined && (typeof input.body !== "string" || input.body.trim().length < 1 || input.body.trim().length > 5000)) ||
      (input.now !== undefined && Number.isNaN(input.now.getTime()))) {
    throw new MarketplacePublisherResponseError("INVALID_INPUT", "A valid organization, app, review, author and response body are required.");
  }
}

async function requireResponseRole(tx: Parameters<Parameters<Database["transaction"]>[0]>[0], developerId: string, canonicalUserId: string) {
  const [organization] = await tx.select({ id: developers.id, status: developers.status })
    .from(developers).where(eq(developers.id, developerId)).for("update").limit(1);
  if (!organization || organization.status !== "active") {
    throw new MarketplacePublisherResponseError("NOT_FOUND", "The developer organization was not found.");
  }
  const [membership] = await tx.select({ role: developerMemberships.role })
    .from(developerMemberships).where(and(
      eq(developerMemberships.developerId, developerId),
      eq(developerMemberships.canonicalUserId, canonicalUserId),
      eq(developerMemberships.status, "active"),
      inArray(developerMemberships.role, [...RESPONSE_ROLES])
    )).for("update").limit(1);
  if (!membership) {
    const [activeMembership] = await tx.select({ role: developerMemberships.role })
      .from(developerMemberships).where(and(
        eq(developerMemberships.developerId, developerId),
        eq(developerMemberships.canonicalUserId, canonicalUserId),
        eq(developerMemberships.status, "active")
      )).limit(1);
    if (!activeMembership) throw new MarketplacePublisherResponseError("NOT_FOUND", "The developer organization was not found.");
    throw new MarketplacePublisherResponseError("FORBIDDEN", "Only active owners, admins and release managers may manage publisher responses.");
  }
}

async function lockPublishedReview(tx: Parameters<Parameters<Database["transaction"]>[0]>[0], input: {
  developerId: string; appId: string; reviewId: string;
}) {
  const [app] = await tx.select({ id: apps.id, developerId: apps.developerId, status: apps.status })
    .from(apps).where(and(eq(apps.id, input.appId), eq(apps.developerId, input.developerId)))
    .for("update").limit(1);
  if (!app) throw new MarketplacePublisherResponseError("NOT_FOUND", "The app was not found.");
  if (app.status !== "published") throw new MarketplacePublisherResponseError("INVALID_STATE", "Publisher responses require a published app.");
  const [review] = await tx.select({
    id: reviews.id, status: reviews.status, publishedRevisionId: reviews.publishedRevisionId
  }).from(reviews).where(and(eq(reviews.id, input.reviewId), eq(reviews.appId, input.appId)))
    .limit(1);
  if (!review) throw new MarketplacePublisherResponseError("NOT_FOUND", "The review was not found.");
  if (review.status !== "published" || !review.publishedRevisionId) {
    throw new MarketplacePublisherResponseError("INVALID_STATE", "Publisher responses are available only for published reviews.");
  }
  return review;
}

async function auditResponse(tx: Parameters<Parameters<Database["transaction"]>[0]>[0], input: {
  responseId: string; canonicalUserId: string; action: "created" | "edited"; now: Date; revisionId: string;
}) {
  await tx.insert(auditEvents).values({
    id: createUuidV7(input.now.getTime() + 2),
    actorCanonicalUserId: input.canonicalUserId,
    actorType: "user",
    action: "marketplace.publisher_response." + input.action,
    targetType: "publisher_response",
    targetId: input.responseId,
    correlationId: input.responseId,
    metadata: { revisionId: input.revisionId },
    createdAt: input.now
  });
}

export async function createMarketplacePublisherResponse(db: Database, input: {
  developerId: string; appId: string; reviewId: string; canonicalUserId: string; body: string; now?: Date;
}) {
  validateInput(input);
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    await requireResponseRole(tx, input.developerId, input.canonicalUserId);
    await lockPublishedReview(tx, input);
    const [existing] = await tx.select({ id: publisherResponses.id }).from(publisherResponses)
      .where(eq(publisherResponses.reviewId, input.reviewId)).limit(1);
    if (existing) throw new MarketplacePublisherResponseError("CONFLICT", "A publisher response already exists for this review.");
    const responseId = createUuidV7(now.getTime());
    const revisionId = createUuidV7(now.getTime() + 1);
    await tx.insert(publisherResponses).values({
      id: responseId, reviewId: input.reviewId, developerId: input.developerId,
      authorCanonicalUserId: input.canonicalUserId, status: "pending",
      publishedRevisionId: null, pendingRevisionId: null, createdAt: now, updatedAt: now
    });
    await tx.insert(publisherResponseRevisions).values({
      id: revisionId, responseId, revisionNumber: 1, body: input.body.trim(),
      moderationStatus: "pending", createdAt: now
    });
    await tx.update(publisherResponses).set({ pendingRevisionId: revisionId, updatedAt: now })
      .where(eq(publisherResponses.id, responseId));
    await auditResponse(tx, { responseId, canonicalUserId: input.canonicalUserId, action: "created", now, revisionId });
    return { responseId, reviewId: input.reviewId, revisionId, revisionNumber: 1, status: "pending" as const, moderation: "required" as const };
  });
}

export async function editMarketplacePublisherResponse(db: Database, input: {
  developerId: string; appId: string; reviewId: string; canonicalUserId: string; body: string; now?: Date;
}) {
  validateInput(input);
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    await requireResponseRole(tx, input.developerId, input.canonicalUserId);
    await lockPublishedReview(tx, input);
    const [response] = await tx.select().from(publisherResponses)
      .where(and(eq(publisherResponses.reviewId, input.reviewId), eq(publisherResponses.developerId, input.developerId)))
      .for("update").limit(1);
    if (!response) throw new MarketplacePublisherResponseError("NOT_FOUND", "The publisher response was not found.");
    if (response.status === "hidden" || response.status === "removed") {
      throw new MarketplacePublisherResponseError("INVALID_STATE", "A hidden or removed publisher response cannot be edited.");
    }
    if (response.pendingRevisionId) {
      throw new MarketplacePublisherResponseError("INVALID_STATE", "A publisher response revision is already awaiting moderation.");
    }
    const [latest] = await tx.select({ revisionNumber: publisherResponseRevisions.revisionNumber })
      .from(publisherResponseRevisions).where(eq(publisherResponseRevisions.responseId, response.id))
      .orderBy(desc(publisherResponseRevisions.revisionNumber)).limit(1);
    const revisionNumber = (latest?.revisionNumber ?? 0) + 1;
    const revisionId = createUuidV7(now.getTime());
    await tx.insert(publisherResponseRevisions).values({
      id: revisionId, responseId: response.id, revisionNumber, body: input.body.trim(),
      moderationStatus: "pending", createdAt: now
    });
    await tx.update(publisherResponses).set({
      status: response.publishedRevisionId ? "published" : "pending",
      pendingRevisionId: revisionId, updatedAt: now
    }).where(eq(publisherResponses.id, response.id));
    await auditResponse(tx, { responseId: response.id, canonicalUserId: input.canonicalUserId, action: "edited", now, revisionId });
    return { responseId: response.id, reviewId: input.reviewId, revisionId, revisionNumber, status: "pending" as const, moderation: "required" as const };
  });
}

export async function getMarketplacePublisherResponse(db: Database, input: {
  developerId: string; appId: string; reviewId: string; canonicalUserId: string;
}) {
  validateInput(input);
  return db.transaction(async (tx) => {
    await requireResponseRole(tx, input.developerId, input.canonicalUserId);
    const [app] = await tx.select({ id: apps.id }).from(apps)
      .where(and(eq(apps.id, input.appId), eq(apps.developerId, input.developerId))).limit(1);
    if (!app) throw new MarketplacePublisherResponseError("NOT_FOUND", "The app was not found.");
    const [review] = await tx.select({ id: reviews.id }).from(reviews)
      .where(and(eq(reviews.id, input.reviewId), eq(reviews.appId, input.appId))).limit(1);
    if (!review) throw new MarketplacePublisherResponseError("NOT_FOUND", "The review was not found.");
    const [response] = await tx.select().from(publisherResponses)
      .where(and(eq(publisherResponses.reviewId, input.reviewId), eq(publisherResponses.developerId, input.developerId)))
      .limit(1);
    if (!response) return null;
    const revisions = await tx.select().from(publisherResponseRevisions)
      .where(eq(publisherResponseRevisions.responseId, response.id))
      .orderBy(desc(publisherResponseRevisions.revisionNumber));
    const safeRevision = (revision: typeof revisions[number] | undefined) => revision ? ({
      id: revision.id, revisionNumber: revision.revisionNumber, body: revision.body,
      moderationStatus: revision.moderationStatus, createdAt: revision.createdAt
    }) : null;
    return {
      responseId: response.id, reviewId: response.reviewId, status: response.status,
      publishedRevision: safeRevision(revisions.find((revision) => revision.id === response.publishedRevisionId)),
      pendingRevision: safeRevision(revisions.find((revision) => revision.id === response.pendingRevisionId)),
      revisions: revisions.map((revision) => safeRevision(revision))
    };
  });
}
