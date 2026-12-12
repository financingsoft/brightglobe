import assert from "node:assert/strict";
import test from "node:test";
import { shouldRunMarketplaceAnalyticsRetention } from "./analytics-retention-schedule.js";

test("analytics retention is disabled unless the explicit feature flag is enabled", () => {
  assert.equal(shouldRunMarketplaceAnalyticsRetention({
    enabled: false,
    scheduledTime: Date.parse("2026-12-12T03:00:00.000Z")
  }), false);
});

test("analytics retention runs only at the daily 03:00 UTC schedule", () => {
  assert.equal(shouldRunMarketplaceAnalyticsRetention({
    enabled: true,
    scheduledTime: Date.parse("2026-12-12T03:00:00.000Z")
  }), true);
  assert.equal(shouldRunMarketplaceAnalyticsRetention({
    enabled: true,
    scheduledTime: Date.parse("2026-12-12T03:05:00.000Z")
  }), false);
  assert.equal(shouldRunMarketplaceAnalyticsRetention({
    enabled: true,
    scheduledTime: Date.parse("2026-12-12T02:55:00.000Z")
  }), false);
});

test("analytics retention rejects invalid scheduled timestamps", () => {
  assert.equal(shouldRunMarketplaceAnalyticsRetention({ enabled: true, scheduledTime: Number.NaN }), false);
  assert.equal(shouldRunMarketplaceAnalyticsRetention({ enabled: true, scheduledTime: 0 }), false);
});
