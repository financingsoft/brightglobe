import assert from "node:assert/strict";
import test from "node:test";
import { canTransitionMarketplaceIncident } from "./marketplace-incident-service.js";

test("incident lifecycle only moves forward through investigation, identification, monitoring, resolution and closure", () => {
  assert.equal(canTransitionMarketplaceIncident("investigating", "identified"), true);
  assert.equal(canTransitionMarketplaceIncident("investigating", "monitoring"), false);
  assert.equal(canTransitionMarketplaceIncident("identified", "monitoring"), true);
  assert.equal(canTransitionMarketplaceIncident("monitoring", "resolved"), true);
  assert.equal(canTransitionMarketplaceIncident("resolved", "closed"), true);
  assert.equal(canTransitionMarketplaceIncident("closed", "closed"), true);
});

test("incident lifecycle rejects backward transitions and skipped resolution states", () => {
  assert.equal(canTransitionMarketplaceIncident("identified", "investigating"), false);
  assert.equal(canTransitionMarketplaceIncident("monitoring", "identified"), false);
  assert.equal(canTransitionMarketplaceIncident("resolved", "monitoring"), false);
  assert.equal(canTransitionMarketplaceIncident("investigating", "closed"), false);
  assert.equal(canTransitionMarketplaceIncident("closed", "investigating"), false);
});
