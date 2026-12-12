import { asc, count, inArray, lt } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { marketplaceAnalyticsEvents } from "../db/marketplace-schema.js";

export const MARKETPLACE_ANALYTICS_RAW_RETENTION_DAYS = 90;
export const MARKETPLACE_ANALYTICS_RETENTION_BATCH_SIZE = 1_000;
export const MARKETPLACE_ANALYTICS_RETENTION_MAX_BATCHES_PER_RUN = 10;
const DAY_MS = 24 * 60 * 60 * 1_000;

export function getMarketplaceAnalyticsRetentionCutoff(now: Date) {
  if (!Number.isFinite(now.getTime())) throw new RangeError("A valid retention reference time is required.");
  return new Date(now.getTime() - MARKETPLACE_ANALYTICS_RAW_RETENTION_DAYS * DAY_MS);
}

export async function pruneMarketplaceAnalyticsEvents(
  db: Database,
  input: { now?: Date; batchSize?: number; maxBatches?: number } = {}
) {
  const now = input.now ?? new Date();
  const cutoff = getMarketplaceAnalyticsRetentionCutoff(now);
  const batchSize = input.batchSize ?? MARKETPLACE_ANALYTICS_RETENTION_BATCH_SIZE;
  const maxBatches = input.maxBatches ?? MARKETPLACE_ANALYTICS_RETENTION_MAX_BATCHES_PER_RUN;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > MARKETPLACE_ANALYTICS_RETENTION_BATCH_SIZE) {
    throw new RangeError("Analytics retention batch size is outside the approved bound.");
  }
  if (!Number.isSafeInteger(maxBatches) || maxBatches < 1 || maxBatches > MARKETPLACE_ANALYTICS_RETENTION_MAX_BATCHES_PER_RUN) {
    throw new RangeError("Analytics retention batch count is outside the approved bound.");
  }

  let deleted = 0;
  let batches = 0;
  for (; batches < maxBatches; batches += 1) {
    const expiredEventIds = db.select({ eventId: marketplaceAnalyticsEvents.eventId })
      .from(marketplaceAnalyticsEvents)
      .where(lt(marketplaceAnalyticsEvents.receivedAt, cutoff))
      .orderBy(asc(marketplaceAnalyticsEvents.receivedAt), asc(marketplaceAnalyticsEvents.eventId))
      .limit(batchSize);
    const removed = await db.delete(marketplaceAnalyticsEvents)
      .where(inArray(marketplaceAnalyticsEvents.eventId, expiredEventIds))
      .returning({ eventId: marketplaceAnalyticsEvents.eventId });
    deleted += removed.length;
    if (removed.length < batchSize) {
      batches += 1;
      break;
    }
  }

  const [remaining] = await db.select({ value: count() })
    .from(marketplaceAnalyticsEvents)
    .where(lt(marketplaceAnalyticsEvents.receivedAt, cutoff));
  return {
    cutoff: cutoff.toISOString(),
    retentionDays: MARKETPLACE_ANALYTICS_RAW_RETENTION_DAYS,
    deleted,
    batches,
    hasMore: Number(remaining?.value ?? 0) > 0
  };
}
