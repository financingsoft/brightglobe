import assert from "node:assert/strict";
import test from "node:test";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { inArray } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { schema } from "../db/schema.js";
import { marketplaceAnalyticsEvents, marketplaceSchema } from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { pruneMarketplaceAnalyticsEvents } from "./marketplace-analytics-retention.js";

const connectionString = process.env.LOCAL_DATABASE_URL;

test("analytics retention deletes only received events older than 90 days in bounded batches", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema: { ...schema, ...marketplaceSchema } }) as unknown as Database;
  const now = new Date("2026-12-12T12:00:00.000Z");
  const expiredIds = [
    createUuidV7(now.getTime() - 92 * 24 * 60 * 60 * 1_000),
    createUuidV7(now.getTime() - 91 * 24 * 60 * 60 * 1_000)
  ];
  const recentId = createUuidV7(now.getTime() - 89 * 24 * 60 * 60 * 1_000);
  const fixtureIds = [...expiredIds, recentId];

  try {
    await db.insert(marketplaceAnalyticsEvents).values([
      ...expiredIds.map((eventId, index) => ({
        eventId,
        eventName: "impression",
        schemaVersion: 1,
        occurredAt: new Date(now.getTime() - (92 - index) * 24 * 60 * 60 * 1_000),
        receivedAt: new Date(now.getTime() - (92 - index) * 24 * 60 * 60 * 1_000),
        sessionId: null,
        canonicalUserId: null,
        appId: null,
        appVersionId: null,
        platform: "unknown",
        locale: "und",
        coarseRegion: null,
        sourceSurface: "unknown",
        campaign: null,
        requestId: null,
        botClassification: "unknown",
        verificationEvidenceId: null
      })),
      {
        eventId: recentId,
        eventName: "impression",
        schemaVersion: 1,
        occurredAt: new Date(now.getTime() - 89 * 24 * 60 * 60 * 1_000),
        receivedAt: new Date(now.getTime() - 89 * 24 * 60 * 60 * 1_000),
        sessionId: null,
        canonicalUserId: null,
        appId: null,
        appVersionId: null,
        platform: "unknown",
        locale: "und",
        coarseRegion: null,
        sourceSurface: "unknown",
        campaign: null,
        requestId: null,
        botClassification: "unknown",
        verificationEvidenceId: null
      }
    ]);

    const first = await pruneMarketplaceAnalyticsEvents(db, { now, batchSize: 1, maxBatches: 1 });
    assert.equal(first.deleted, 1);
    assert.equal(first.hasMore, true);

    const second = await pruneMarketplaceAnalyticsEvents(db, { now, batchSize: 1, maxBatches: 1 });
    assert.equal(second.deleted, 1);
    assert.equal(second.hasMore, false);

    const remaining = await db.select({ eventId: marketplaceAnalyticsEvents.eventId })
      .from(marketplaceAnalyticsEvents).where(inArray(marketplaceAnalyticsEvents.eventId, fixtureIds));
    assert.deepEqual(remaining.map((row) => row.eventId), [recentId]);
  } finally {
    await db.delete(marketplaceAnalyticsEvents).where(inArray(marketplaceAnalyticsEvents.eventId, fixtureIds));
    await pool.end();
  }
});
