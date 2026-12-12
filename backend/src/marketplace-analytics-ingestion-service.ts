import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { appVersions, apps, marketplaceAnalyticsEvents } from "./db/marketplace-schema.js";
import {
  classifyMarketplaceAnalyticsUserAgent,
  marketplaceAnalyticsEventSchema,
  type MarketplaceAnalyticsEvent,
  type MarketplaceBotClassification
} from "./marketplace/round-10-analytics-event.js";

export class MarketplaceAnalyticsIngestionError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND", message: string) {
    super(message);
    this.name = "MarketplaceAnalyticsIngestionError";
  }
}

export type MarketplaceAnalyticsClientEvent = Omit<
  MarketplaceAnalyticsEvent,
  "receivedAt" | "canonicalUserId" | "verificationEvidenceId" | "botClassification"
>;

const MAX_BATCH_SIZE = 50;
const CLIENT_INGESTIBLE_EVENT_NAMES = new Set(["impression", "detail_view", "search", "search_result_click", "outbound_store_click"]);

export function prepareMarketplaceAnalyticsEvent(
  input: unknown,
  actorCanonicalUserId: string,
  receivedAt = new Date(),
  botClassification: MarketplaceBotClassification = "unknown"
): MarketplaceAnalyticsEvent {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new MarketplaceAnalyticsIngestionError("INVALID_INPUT", "An analytics event object is required.");
  }
  const candidate = input as Record<string, unknown>;
  if (typeof candidate.eventName !== "string" || !CLIENT_INGESTIBLE_EVENT_NAMES.has(candidate.eventName)) {
    throw new MarketplaceAnalyticsIngestionError("FORBIDDEN", "This event type must be emitted by a trusted server-side domain workflow.");
  }
  const parsed = marketplaceAnalyticsEventSchema.safeParse({
    ...candidate,
    receivedAt: receivedAt.toISOString(),
    canonicalUserId: actorCanonicalUserId,
    verificationEvidenceId: null,
    botClassification
  });
  if (!parsed.success) {
    throw new MarketplaceAnalyticsIngestionError("INVALID_INPUT", "The analytics event does not match the supported schema.");
  }
  return parsed.data;
}

/**
 * Store a bounded batch. The event UUID is the idempotency key; conflicts are
 * ignored so client retries cannot inflate counts. App/version ownership is
 * checked against the same marketplace database before insertion.
 */
export async function ingestMarketplaceAnalyticsEvents(
  db: Database,
  input: {
    actorCanonicalUserId: string;
    events: unknown[];
    receivedAt?: Date;
    userAgent?: string | null;
  }
): Promise<{ accepted: number; duplicates: number }> {
  if (!Array.isArray(input.events) || input.events.length < 1 || input.events.length > MAX_BATCH_SIZE) {
    throw new MarketplaceAnalyticsIngestionError("INVALID_INPUT", "Analytics batches must contain between 1 and 50 events.");
  }
  const receivedAt = input.receivedAt ?? new Date();
  const botClassification = classifyMarketplaceAnalyticsUserAgent(input.userAgent);
  const events = input.events.map((event) =>
    prepareMarketplaceAnalyticsEvent(event, input.actorCanonicalUserId, receivedAt, botClassification)
  );

  const appIds = [...new Set(events.flatMap((event) => event.appId ? [event.appId] : []))];
  if (appIds.length) {
    const knownApps = await db.select({ id: apps.id }).from(apps).where(inArray(apps.id, appIds));
    const knownAppIds = new Set(knownApps.map((app) => app.id));
    if (appIds.some((id) => !knownAppIds.has(id))) {
      throw new MarketplaceAnalyticsIngestionError("NOT_FOUND", "An analytics event references an unknown app.");
    }
  }

  const versionPairs = events.flatMap((event) => {
    if (!event.appVersionId) return [];
    if (!event.appId) {
      throw new MarketplaceAnalyticsIngestionError("INVALID_INPUT", "An app version requires its parent app reference.");
    }
    return [{ appVersionId: event.appVersionId, appId: event.appId }];
  });
  if (versionPairs.length) {
    const versionIds = [...new Set(versionPairs.map((pair) => pair.appVersionId))];
    const versions = await db.select({ id: appVersions.id, appId: appVersions.appId })
      .from(appVersions).where(inArray(appVersions.id, versionIds));
    const appIdByVersion = new Map(versions.map((version) => [version.id, version.appId]));
    if (versionPairs.some((pair) => appIdByVersion.get(pair.appVersionId) !== pair.appId)) {
      throw new MarketplaceAnalyticsIngestionError("NOT_FOUND", "An analytics event references an app version outside its app.");
    }
  }

  const inserted = await db.insert(marketplaceAnalyticsEvents).values(events.map((event) => ({
    eventId: event.eventId,
    eventName: event.eventName,
    schemaVersion: event.schemaVersion,
    occurredAt: new Date(event.occurredAt),
    receivedAt,
    sessionId: event.sessionId,
    canonicalUserId: event.canonicalUserId,
    appId: event.appId,
    appVersionId: event.appVersionId,
    platform: event.platform,
    locale: event.locale,
    coarseRegion: event.coarseRegion,
    sourceSurface: event.sourceSurface,
    campaign: event.campaign,
    requestId: event.requestId,
    botClassification: event.botClassification,
    verificationEvidenceId: event.verificationEvidenceId
  }))).onConflictDoNothing({ target: marketplaceAnalyticsEvents.eventId }).returning({
    eventId: marketplaceAnalyticsEvents.eventId
  });

  return { accepted: inserted.length, duplicates: events.length - inserted.length };
}
