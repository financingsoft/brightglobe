import assert from "node:assert/strict";
import test from "node:test";
import { evaluateListingReadiness } from "./listing-readiness.js";

const listing = {
  locale: "en-US", name: "Example", description: "Example app", contentRating: "teen",
  privacyDisclosure: { schemaVersion: 1, dataCollected: [{ category: "account", purposes: ["app_functionality"], linkedToUser: true, sharedWithThirdParties: false, retentionDays: 30, optional: false }], dataNotCollectedDeclaration: false, securityPractices: { encryptedInTransit: true, deletionRequestAvailable: true } },
  rightsConfirmed: true
};
const platform = { platform: "android", architecture: "arm64", minimumOsVersion: "10", maximumOsVersion: null, deviceFamilies: ["phone"], availabilityStatus: "available", regionAllowlist: [] };

test("readiness is clear when all required trusted evidence and fields are present", () => {
  assert.deepEqual(evaluateListingReadiness({ listing, platformTargets: [platform], requiredMediaSlots: ["icon"], satisfiedMediaSlots: ["icon"], rightsEvidencePresent: true, cleanScanEvidenceForAllRequiredMedia: true }), []);
});

test("readiness blocks missing rights and media scan/slot evidence", () => {
  const issues = evaluateListingReadiness({ listing, platformTargets: [platform], requiredMediaSlots: ["icon", "screenshots"], satisfiedMediaSlots: ["icon"], rightsEvidencePresent: false, cleanScanEvidenceForAllRequiredMedia: false });
  assert.ok(issues.some((x) => x.code === "RIGHTS_EVIDENCE_MISSING"));
  assert.ok(issues.some((x) => x.code === "REQUIRED_MEDIA_SLOT_MISSING" && x.path === "media.screenshots"));
  assert.ok(issues.some((x) => x.code === "MEDIA_SCAN_EVIDENCE_MISSING"));
});

test("readiness blocks invalid compatibility ranges", () => {
  const issues = evaluateListingReadiness({ listing, platformTargets: [{ ...platform, minimumOsVersion: "14", maximumOsVersion: "12" }], requiredMediaSlots: [], satisfiedMediaSlots: [], rightsEvidencePresent: true, cleanScanEvidenceForAllRequiredMedia: true });
  assert.ok(issues.some((x) => x.code === "INVALID_OS_RANGE"));
});

test("readiness reports strict schema errors", () => {
  const issues = evaluateListingReadiness({ listing: { ...listing, undeclared: true }, platformTargets: [platform], requiredMediaSlots: [], satisfiedMediaSlots: [], rightsEvidencePresent: true, cleanScanEvidenceForAllRequiredMedia: true });
  assert.ok(issues.some((x) => x.code === "LISTING_FIELD_INVALID"));
});

test("readiness blocks unaffirmed rights confirmation", () => {
  const issues = evaluateListingReadiness({ listing: { ...listing, rightsConfirmed: false }, platformTargets: [platform], requiredMediaSlots: [], satisfiedMediaSlots: [], rightsEvidencePresent: true, cleanScanEvidenceForAllRequiredMedia: true });
  assert.ok(issues.some((x) => x.code === "RIGHTS_CONFIRMATION_REQUIRED"));
});
