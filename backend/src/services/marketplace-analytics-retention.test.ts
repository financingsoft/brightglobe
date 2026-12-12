import assert from "node:assert/strict";
import test from "node:test";
import type { Database } from "../db/client.js";
import {
  getMarketplaceAnalyticsRetentionCutoff,
  MARKETPLACE_ANALYTICS_RAW_RETENTION_DAYS,
  MARKETPLACE_ANALYTICS_RETENTION_BATCH_SIZE,
  MARKETPLACE_ANALYTICS_RETENTION_MAX_BATCHES_PER_RUN,
  pruneMarketplaceAnalyticsEvents
} from "./marketplace-analytics-retention.js";

test("raw analytics retention is fixed at 90 days from receipt", () => {
  const now = new Date("2026-12-12T12:00:00.000Z");
  assert.equal(MARKETPLACE_ANALYTICS_RAW_RETENTION_DAYS, 90);
  assert.equal(
    getMarketplaceAnalyticsRetentionCutoff(now).toISOString(),
    "2026-09-13T12:00:00.000Z"
  );
});

test("analytics retention has a bounded daily delete budget", () => {
  assert.equal(MARKETPLACE_ANALYTICS_RETENTION_BATCH_SIZE, 1_000);
  assert.equal(MARKETPLACE_ANALYTICS_RETENTION_MAX_BATCHES_PER_RUN, 10);
});

test("analytics retention rejects invalid time and unbounded batch overrides before database access", async () => {
  assert.throws(() => getMarketplaceAnalyticsRetentionCutoff(new Date(Number.NaN)), RangeError);
  const db = {} as Database;
  await assert.rejects(
    () => pruneMarketplaceAnalyticsEvents(db, { now: new Date("2026-12-12T12:00:00.000Z"), batchSize: 1_001 }),
    RangeError
  );
  await assert.rejects(
    () => pruneMarketplaceAnalyticsEvents(db, { now: new Date("2026-12-12T12:00:00.000Z"), maxBatches: 11 }),
    RangeError
  );
});
