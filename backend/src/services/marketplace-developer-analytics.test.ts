import assert from "node:assert/strict";
import test from "node:test";
import { applyAnalyticsCohortThreshold, MINIMUM_ANALYTICS_COHORT_SIZE } from "./marketplace-developer-analytics.js";

test("developer analytics suppresses buckets below five distinct signed-in users", () => {
  assert.equal(MINIMUM_ANALYTICS_COHORT_SIZE, 5);
  assert.equal(applyAnalyticsCohortThreshold(1, 1), null);
  assert.equal(applyAnalyticsCohortThreshold(24, 4), null);
});

test("developer analytics discloses counts at the minimum distinct-user cohort", () => {
  assert.equal(applyAnalyticsCohortThreshold(5, 5), 5);
  assert.equal(applyAnalyticsCohortThreshold(24, 8), 24);
});
