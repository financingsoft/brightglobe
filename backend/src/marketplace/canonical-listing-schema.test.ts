import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalLocalizedListingSchema,
  privacyDisclosureSchema,
  platformCompatibilitySchema
} from "./canonical-listing-schema.js";

const privacy = {
  schemaVersion: 1,
  dataCollected: [{ category: "account", purposes: ["app_functionality"], linkedToUser: true, sharedWithThirdParties: false, retentionDays: 365, optional: false }],
  dataNotCollectedDeclaration: false,
  securityPractices: { encryptedInTransit: true, deletionRequestAvailable: true }
};

test("privacy declaration accepts explicit typed collection details", () => {
  assert.equal(privacyDisclosureSchema.safeParse(privacy).success, true);
});

test("privacy declaration rejects contradictory no-data declaration", () => {
  assert.equal(privacyDisclosureSchema.safeParse({ ...privacy, dataNotCollectedDeclaration: true }).success, false);
});

test("privacy declaration rejects unknown fields", () => {
  assert.equal(privacyDisclosureSchema.safeParse({ ...privacy, unexpected: true }).success, false);
});

test("platform compatibility rejects invalid region codes and unknown fields", () => {
  const input = { platform: "android", architecture: "arm64", minimumOsVersion: "10", deviceFamilies: ["phone"], availabilityStatus: "available", regionAllowlist: ["USA"], extra: 1 };
  assert.equal(platformCompatibilitySchema.safeParse(input).success, false);
});

test("localized listing requires rights, rating and typed privacy declarations", () => {
  const input = { locale: "en-US", name: "Demo", description: "Demo description", contentRating: "teen", privacyDisclosure: privacy, rightsConfirmed: true };
  assert.equal(canonicalLocalizedListingSchema.safeParse(input).success, true);
  assert.equal(canonicalLocalizedListingSchema.safeParse({ ...input, rightsConfirmed: undefined }).success, false);
});
