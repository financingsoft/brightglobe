import { canonicalLocalizedListingSchema, platformCompatibilitySchema } from "./canonical-listing-schema.js";
import { validatePlatformCompatibility } from "./platform-compatibility-validation.js";

export type ReadinessBlocker = { code: string; path: string; message: string };

export type ListingReadinessInput = {
  listing: unknown;
  platformTargets: unknown[];
  requiredMediaSlots: string[];
  satisfiedMediaSlots: string[];
  rightsEvidencePresent: boolean;
  cleanScanEvidenceForAllRequiredMedia: boolean;
};

/**
 * Deterministic readiness evaluation. This is a pure helper; caller must obtain
 * evidence and media slot state from trusted server/database records, never client input.
 */
export function evaluateListingReadiness(input: ListingReadinessInput): ReadinessBlocker[] {
  const blockers: ReadinessBlocker[] = [];
  const parsedListing = canonicalLocalizedListingSchema.safeParse(input.listing);
  if (!parsedListing.success) {
    for (const issue of parsedListing.error.issues) {
      blockers.push({
        code: "LISTING_FIELD_INVALID",
        path: issue.path.join("."),
        message: issue.message
      });
    }
  }
  if (!input.rightsEvidencePresent) {
    blockers.push({ code: "RIGHTS_EVIDENCE_MISSING", path: "rightsEvidence", message: "A durable rights attestation is required." });
  }
  if (!input.platformTargets.length) {
    blockers.push({ code: "PLATFORM_TARGET_REQUIRED", path: "platformTargets", message: "At least one platform target is required." });
  }
  input.platformTargets.forEach((target, index) => {
    const parsed = platformCompatibilitySchema.safeParse(target);
    if (!parsed.success) {
      parsed.error.issues.forEach((issue) => blockers.push({
        code: "PLATFORM_TARGET_INVALID",
        path: `platformTargets[${index}].${issue.path.join(".")}`,
        message: issue.message
      }));
    } else {
      validatePlatformCompatibility(parsed.data).forEach((issue) => blockers.push({
        code: issue.code,
        path: `platformTargets[${index}].${issue.path}`,
        message: issue.message
      }));
    }
  });
  const missingSlots = input.requiredMediaSlots.filter((slot) => !input.satisfiedMediaSlots.includes(slot));
  missingSlots.forEach((slot) => blockers.push({
    code: "REQUIRED_MEDIA_SLOT_MISSING",
    path: `media.${slot}`,
    message: "Required media slot is not satisfied."
  }));
  if (input.requiredMediaSlots.length && !input.cleanScanEvidenceForAllRequiredMedia) {
    blockers.push({ code: "MEDIA_SCAN_EVIDENCE_MISSING", path: "media.scanEvidence", message: "Clean scan evidence for all required media is required." });
  }
  return blockers;
}
