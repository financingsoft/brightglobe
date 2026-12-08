import { z } from "zod";

export const canonicalListingLocaleSchema = z.string().trim().min(2).max(35)
  .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/, "locale must be a valid BCP-47-like tag");

export const listingContentRatingSchema = z.enum([
  "everyone", "everyone_10_plus", "teen", "mature_17_plus", "adults_only_18_plus", "unrated"
]);

export const privacyDataCategorySchema = z.enum([
  "account", "contact", "location", "financial", "health", "messages",
  "photos_video", "audio", "files_documents", "calendar", "contacts",
  "activity", "device_identifiers", "diagnostics", "other"
]);

export const privacyDisclosureSchema = z.object({
  schemaVersion: z.literal(1),
  dataCollected: z.array(z.object({
    category: privacyDataCategorySchema,
    purposes: z.array(z.enum([
      "app_functionality", "analytics", "developer_communications", "advertising",
      "security_fraud", "personalization", "legal_compliance", "other"
    ])).min(1),
    linkedToUser: z.boolean(),
    sharedWithThirdParties: z.boolean(),
    retentionDays: z.number().int().min(0).max(36500).nullable(),
    optional: z.boolean()
  }).strict()).max(32),
  dataNotCollectedDeclaration: z.boolean(),
  securityPractices: z.object({
    encryptedInTransit: z.boolean(),
    deletionRequestAvailable: z.boolean()
  }).strict(),
  notes: z.string().trim().max(2000).optional()
}).strict().superRefine((value, context) => {
  if (value.dataNotCollectedDeclaration && value.dataCollected.length > 0) {
    context.addIssue({ code: "custom", path: ["dataNotCollectedDeclaration"], message: "A not-collected declaration cannot include collected data categories." });
  }
  if (!value.dataNotCollectedDeclaration && value.dataCollected.length === 0) {
    context.addIssue({ code: "custom", path: ["dataCollected"], message: "Declare collected categories or explicitly declare no data collected." });
  }
});

export const platformCompatibilitySchema = z.object({
  platform: z.enum(["android", "ios", "web", "windows", "macos", "linux"]),
  architecture: z.enum(["universal", "arm64", "x64", "arm32"]),
  minimumOsVersion: z.string().trim().max(40).nullable(),
  maximumOsVersion: z.string().trim().max(40).nullable().optional(),
  deviceFamilies: z.array(z.enum(["phone", "tablet", "desktop", "tv", "wearable", "automotive"])).max(6),
  availabilityStatus: z.enum(["available", "unavailable", "planned"]),
  regionAllowlist: z.array(z.string().trim().regex(/^[A-Z]{2}$/)).max(250)
}).strict().superRefine((value, context) => {
  if (value.minimumOsVersion && value.maximumOsVersion && value.minimumOsVersion === value.maximumOsVersion) return;
  // OS version ordering is platform-specific and must be checked by a platform adapter.
});

export const canonicalLocalizedListingSchema = z.object({
  locale: canonicalListingLocaleSchema,
  name: z.string().trim().min(1).max(160),
  tagline: z.string().trim().max(240).nullable().optional(),
  description: z.string().trim().min(1).max(20000),
  websiteUrl: z.string().url().max(2048).nullable().optional(),
  privacyPolicyUrl: z.string().url().max(2048).nullable().optional(),
  supportUrl: z.string().url().max(2048).nullable().optional(),
  contentRating: listingContentRatingSchema,
  privacyDisclosure: privacyDisclosureSchema,
  rightsConfirmed: z.boolean()
}).strict();

export type CanonicalLocalizedListing = z.infer<typeof canonicalLocalizedListingSchema>;
export type CanonicalPrivacyDisclosure = z.infer<typeof privacyDisclosureSchema>;
export type CanonicalPlatformCompatibility = z.infer<typeof platformCompatibilitySchema>;
