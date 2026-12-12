import assert from "node:assert/strict";
import test from "node:test";
import {
  serializeStaffMarketplaceAnalyticsCsv,
  STAFF_MARKETPLACE_ANALYTICS_AVAILABLE_METRICS,
  STAFF_MARKETPLACE_ANALYTICS_UNAVAILABLE_METRICS,
  type StaffMarketplaceAnalyticsResult
} from "./marketplace-staff-analytics.js";

test("staff platform analytics exposes only aggregate metric keys and marks unavailable sources", () => {
  const totals = Object.fromEntries([
    ...STAFF_MARKETPLACE_ANALYTICS_AVAILABLE_METRICS.map((key) => [key, key === "impression" ? null : 0]),
    ...STAFF_MARKETPLACE_ANALYTICS_UNAVAILABLE_METRICS.map((key) => [key, null])
  ]) as StaffMarketplaceAnalyticsResult["totals"];
  const data: StaffMarketplaceAnalyticsResult = {
    from: "2026-12-12",
    to: "2026-12-12",
    toExclusive: "2026-12-13T00:00:00.000Z",
    minimumCohortSize: 5,
    unavailableMetrics: STAFF_MARKETPLACE_ANALYTICS_UNAVAILABLE_METRICS,
    totals,
    daily: []
  };
  const csv = serializeStaffMarketplaceAnalyticsCsv(data);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(csv, /SUPPRESSED/);
  assert.match(csv, /NOT_INSTRUMENTED/);
  assert.match(csv, /All tenants and apps; aggregate only/);
  assert.doesNotMatch(csv, /canonicalUserId|sessionId|raw event/i);
});
