import { and, desc, eq } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { appBookmarks, apps, developerFollows, developers, marketplaceAnalyticsEvents } from "./db/marketplace-schema.js";
import { createUuidV7 } from "./identity/ids.js";
import { buildTrustedMarketplaceAnalyticsEvent } from "./marketplace/round-10-analytics-event.js";

export class MarketplaceInteractionError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND", message: string) {
    super(message);
    this.name = "MarketplaceInteractionError";
  }
}

function requireUuid(value: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new MarketplaceInteractionError("INVALID_INPUT", "A valid canonical UUIDv7 identifier is required.");
  }
}

function requireDate(value: Date) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new MarketplaceInteractionError("INVALID_INPUT", "A valid timestamp is required.");
  }
}

export async function bookmarkMarketplaceApp(db: Database, input: { appId: string; canonicalUserId: string; now?: Date }) {
  requireUuid(input.appId);
  requireUuid(input.canonicalUserId);
  const now = input.now ?? new Date();
  requireDate(now);
  return db.transaction(async (tx) => {
    const [app] = await tx.select({ id: apps.id }).from(apps)
      .where(and(eq(apps.id, input.appId), eq(apps.status, "published"))).limit(1);
    if (!app) throw new MarketplaceInteractionError("NOT_FOUND", "The published app was not found.");
    const [created] = await tx.insert(appBookmarks).values({
      appId: input.appId, canonicalUserId: input.canonicalUserId, createdAt: now
    }).onConflictDoNothing().returning({ appId: appBookmarks.appId });
    if (created) {
      await tx.insert(marketplaceAnalyticsEvents).values(buildTrustedMarketplaceAnalyticsEvent({
        eventId: createUuidV7(now.getTime() + 1),
        eventName: "bookmark",
        occurredAt: now,
        canonicalUserId: input.canonicalUserId,
        appId: input.appId
      }));
    }
    return { appId: input.appId, bookmarked: true, changed: Boolean(created) };
  });
}

export async function getMarketplaceAppBookmarkStatus(db: Database, input: { appId: string; canonicalUserId: string }) {
  requireUuid(input.appId);
  requireUuid(input.canonicalUserId);
  const [row] = await db.select({
    appId: apps.id,
    bookmarkedAppId: appBookmarks.appId
  }).from(apps).leftJoin(appBookmarks, and(
    eq(appBookmarks.appId, apps.id),
    eq(appBookmarks.canonicalUserId, input.canonicalUserId)
  )).where(and(eq(apps.id, input.appId), eq(apps.status, "published"))).limit(1);
  if (!row) throw new MarketplaceInteractionError("NOT_FOUND", "The published app was not found.");
  return { bookmarked: row.bookmarkedAppId !== null };
}

export async function removeMarketplaceAppBookmark(db: Database, input: { appId: string; canonicalUserId: string }) {
  requireUuid(input.appId);
  requireUuid(input.canonicalUserId);
  const [removed] = await db.delete(appBookmarks).where(and(
    eq(appBookmarks.appId, input.appId), eq(appBookmarks.canonicalUserId, input.canonicalUserId)
  )).returning({ appId: appBookmarks.appId });
  return { appId: input.appId, bookmarked: false, changed: Boolean(removed) };
}

export async function followMarketplaceDeveloper(db: Database, input: { developerId: string; canonicalUserId: string; now?: Date }) {
  requireUuid(input.developerId);
  requireUuid(input.canonicalUserId);
  const now = input.now ?? new Date();
  requireDate(now);
  return db.transaction(async (tx) => {
    const [developer] = await tx.select({ id: developers.id }).from(developers)
      .where(and(eq(developers.id, input.developerId), eq(developers.status, "active"))).limit(1);
    if (!developer) throw new MarketplaceInteractionError("NOT_FOUND", "The developer was not found.");
    const [created] = await tx.insert(developerFollows).values({
      developerId: input.developerId, canonicalUserId: input.canonicalUserId, createdAt: now
    }).onConflictDoNothing().returning({ developerId: developerFollows.developerId });
    if (created) {
      await tx.insert(marketplaceAnalyticsEvents).values(buildTrustedMarketplaceAnalyticsEvent({
        eventId: createUuidV7(now.getTime() + 1),
        eventName: "follow_developer",
        occurredAt: now,
        canonicalUserId: input.canonicalUserId,
        appId: null
      }));
    }
    return { developerId: input.developerId, following: true, changed: Boolean(created) };
  });
}

export async function followMarketplaceDeveloperBySlug(db: Database, input: { developerSlug: string; canonicalUserId: string; now?: Date }) {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])?$/.test(input.developerSlug)) {
    throw new MarketplaceInteractionError("INVALID_INPUT", "A valid developer slug is required.");
  }
  requireUuid(input.canonicalUserId);
  const [developer] = await db.select({ id: developers.id }).from(developers)
    .where(and(eq(developers.slug, input.developerSlug), eq(developers.status, "active"))).limit(1);
  if (!developer) throw new MarketplaceInteractionError("NOT_FOUND", "The developer was not found.");
  return followMarketplaceDeveloper(db, { developerId: developer.id, canonicalUserId: input.canonicalUserId, now: input.now });
}

export async function getMarketplaceDeveloperFollowStatusBySlug(db: Database, input: { developerSlug: string; canonicalUserId: string }) {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])?$/.test(input.developerSlug)) {
    throw new MarketplaceInteractionError("INVALID_INPUT", "A valid developer slug is required.");
  }
  requireUuid(input.canonicalUserId);
  const [row] = await db.select({
    developerId: developers.id,
    followedDeveloperId: developerFollows.developerId
  }).from(developers).leftJoin(developerFollows, and(
    eq(developerFollows.developerId, developers.id),
    eq(developerFollows.canonicalUserId, input.canonicalUserId)
  )).where(and(eq(developers.slug, input.developerSlug), eq(developers.status, "active"))).limit(1);
  if (!row) throw new MarketplaceInteractionError("NOT_FOUND", "The developer was not found.");
  return { following: row.followedDeveloperId !== null };
}

export async function unfollowMarketplaceDeveloperBySlug(db: Database, input: { developerSlug: string; canonicalUserId: string }) {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,78}[a-z0-9])?$/.test(input.developerSlug)) {
    throw new MarketplaceInteractionError("INVALID_INPUT", "A valid developer slug is required.");
  }
  requireUuid(input.canonicalUserId);
  const [developer] = await db.select({ id: developers.id }).from(developers)
    .where(and(eq(developers.slug, input.developerSlug), eq(developers.status, "active"))).limit(1);
  if (!developer) return { following: false, changed: false };
  return unfollowMarketplaceDeveloper(db, { developerId: developer.id, canonicalUserId: input.canonicalUserId });
}

export async function unfollowMarketplaceDeveloper(db: Database, input: { developerId: string; canonicalUserId: string }) {
  requireUuid(input.developerId);
  requireUuid(input.canonicalUserId);
  const [removed] = await db.delete(developerFollows).where(and(
    eq(developerFollows.developerId, input.developerId), eq(developerFollows.canonicalUserId, input.canonicalUserId)
  )).returning({ developerId: developerFollows.developerId });
  return { developerId: input.developerId, following: false, changed: Boolean(removed) };
}

export async function listMarketplaceUserLibrary(db: Database, input: { canonicalUserId: string; limit?: number }) {
  requireUuid(input.canonicalUserId);
  const limit = input.limit ?? 20;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new MarketplaceInteractionError("INVALID_INPUT", "Library limit must be an integer between 1 and 50.");
  }
  const [bookmarks, follows] = await Promise.all([
    db.select({ appId: appBookmarks.appId, slug: apps.slug, createdAt: appBookmarks.createdAt })
      .from(appBookmarks).innerJoin(apps, eq(apps.id, appBookmarks.appId))
      .where(and(eq(appBookmarks.canonicalUserId, input.canonicalUserId), eq(apps.status, "published")))
      .orderBy(desc(appBookmarks.createdAt), desc(appBookmarks.appId)).limit(limit),
    db.select({ developerId: developerFollows.developerId, slug: developers.slug, displayName: developers.displayName, createdAt: developerFollows.createdAt })
      .from(developerFollows).innerJoin(developers, eq(developers.id, developerFollows.developerId))
      .where(and(eq(developerFollows.canonicalUserId, input.canonicalUserId), eq(developers.status, "active")))
      .orderBy(desc(developerFollows.createdAt), desc(developerFollows.developerId)).limit(limit)
  ]);
  return { bookmarks, follows };
}
