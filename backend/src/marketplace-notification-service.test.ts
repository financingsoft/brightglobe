import assert from "node:assert/strict";
import test from "node:test";
import { nextNotificationEmailAt } from "./marketplace-notification-service.js";
import { isPermanentMarketplaceNotificationFailure, marketplaceNotificationRetryAt } from "./marketplace-notification-dispatcher.js";
import { MarketplaceNotificationProviderError } from "./marketplace-notification-email.js";

test("immediate notification email is due now", () => {
  const now = new Date("2026-12-11T15:30:00.000Z");
  assert.equal(nextNotificationEmailAt(now, "immediate"), now);
});

test("daily notification digest is scheduled at the next UTC midnight", () => {
  const now = new Date("2026-12-11T15:30:00.000Z");
  assert.equal(nextNotificationEmailAt(now, "daily").toISOString(), "2026-12-12T00:00:00.000Z");
});

test("weekly notification digest is scheduled for the next Monday UTC", () => {
  const friday = new Date("2026-12-11T15:30:00.000Z");
  const monday = new Date("2026-12-14T08:00:00.000Z");
  assert.equal(nextNotificationEmailAt(friday, "weekly").toISOString(), "2026-12-14T00:00:00.000Z");
  assert.equal(nextNotificationEmailAt(monday, "weekly").toISOString(), "2026-12-21T00:00:00.000Z");
});

test("notification retry backoff is exponential and capped at one hour", () => {
  const now = new Date("2026-12-11T15:30:00.000Z");
  assert.equal(marketplaceNotificationRetryAt(now, 1).getTime() - now.getTime(), 60_000);
  assert.equal(marketplaceNotificationRetryAt(now, 2).getTime() - now.getTime(), 120_000);
  assert.equal(marketplaceNotificationRetryAt(now, 8).getTime() - now.getTime(), 60 * 60_000);
});

test("permanent email provider client errors dead-letter while rate limits and server errors retry", () => {
  assert.equal(isPermanentMarketplaceNotificationFailure(new MarketplaceNotificationProviderError(401)), true);
  assert.equal(isPermanentMarketplaceNotificationFailure(new MarketplaceNotificationProviderError(422)), true);
  assert.equal(isPermanentMarketplaceNotificationFailure(new MarketplaceNotificationProviderError(429)), false);
  assert.equal(isPermanentMarketplaceNotificationFailure(new MarketplaceNotificationProviderError(503)), false);
  assert.equal(isPermanentMarketplaceNotificationFailure(new MarketplaceNotificationProviderError(null)), false);
});
