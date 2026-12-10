import assert from "node:assert/strict";
import test from "node:test";
import { getTableConfig } from "drizzle-orm/pg-core";
import { marketplaceSchema } from "./marketplace-schema.js";

const expectedTables = [
  "developers",
  "developerMemberships",
  "developerInvitations",
  "categories",
  "categoryLocalizations",
  "apps",
  "appListingRevisions",
  "appListingSubmissions",
  "appListingReviewAssignments",
  "appListingReviewEvents",
  "appListingAppeals",
  "appListingAppealEvents",
  "appListingReports",
  "appListingReportEvents",
  "appListingSubmissionRevisions",
  "appListingRevisionCategories",
  "appListingRevisionMedia",
  "listingMediaObjectVersions",
  "listingMediaUploadSessions",
  "listingMediaUploadParts",
  "listingMediaScanEvidence",
  "appListingPlatformTargets",
  "appVersions",
  "storageObjectVersions",
  "appArtifactUploadSessions",
  "appArtifactUploadParts",
  "appArtifactScanRuns",
  "appArtifacts",
  "distributionSources",
  "reviews",
  "reviewRevisions",
  "reviewModerationAssignments",
  "reviewModerationEvents",
  "reviewAppeals",
  "reviewAppealEvents",
  "reviewEnforcementRequests",
  "publisherResponses",
  "publisherResponseRevisions",
  "reviewVotes",
  "appBookmarks",
  "developerFollows",
  "appRatingAggregates",
  "moderationCases",
  "auditEvents",
  "domainOutbox",
  "projectionEventReceipts",
  "projectionAggregateWatermarks"
];

test("marketplace Drizzle schema exports the complete V1 source table set", () => {
  assert.deepEqual(Object.keys(marketplaceSchema).sort(), [...expectedTables].sort());
  for (const [name, table] of Object.entries(marketplaceSchema)) {
    assert.ok(table && typeof table === "object", `missing Drizzle table: ${name}`);
  }
});

test("review revision ratings are required and constrained to the 1-5 range", () => {
  const rating = getTableConfig(marketplaceSchema.reviewRevisions).columns.find((column) => column.name === "rating");
  assert.ok(rating, "review revision rating column must exist");
  assert.equal(rating.notNull, true);
  const ratingCheck = getTableConfig(marketplaceSchema.reviewRevisions).checks
    .find((entry) => entry.name === "review_revisions_rating_check");
  assert.ok(ratingCheck, "review revision rating range constraint must exist");
});
