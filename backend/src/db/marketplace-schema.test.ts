import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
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
  "appArtifactScanProviderJobs",
  "appArtifactScanProviderEvidence",
  "appArtifactScanProviderHealth",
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

test("APK scan run Drizzle declaration has a matching draft SQL table", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0041_marketplace_artifact_scan_runs.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE marketplace\.app_artifact_scan_runs/i);
  for (const column of [
    "upload_session_id", "app_version_id", "quarantine_storage_object_version_id",
    "object_etag", "scanner_engine", "scanner_version", "signature_database_version",
    "sha256", "verdict", "findings", "scan_duration_ms", "started_at", "completed_at"
  ]) {
    assert.match(migration, new RegExp("\\b" + column + "\\b", "i"), `missing SQL column: ${column}`);
  }
  assert.match(migration, /GRANT SELECT, INSERT ON marketplace\.app_artifact_scan_runs TO brightglobe_play_scanner/i);
});

test("APK provider job schema has a matching durable draft migration", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0042_marketplace_artifact_scan_provider_jobs.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE marketplace\.app_artifact_scan_provider_jobs/i);
  for (const column of [
    "scan_run_id", "provider_id", "provider_job_id", "idempotency_key", "status",
    "verdict", "attempt_count", "next_poll_at", "evidence"
  ]) {
    assert.match(migration, new RegExp("\\b" + column + "\\b", "i"), `missing SQL column: ${column}`);
  }
  assert.match(migration, /UNIQUE \(idempotency_key\)/i);
  assert.match(migration, /GRANT SELECT, INSERT, UPDATE ON marketplace\.app_artifact_scan_provider_jobs\s+TO brightglobe_play_scanner/i);
});

test("APK provider evidence is append-only and has a matching draft migration", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0043_marketplace_artifact_scan_provider_evidence.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE marketplace\.app_artifact_scan_provider_evidence/i);
  assert.match(migration, /GRANT SELECT, INSERT ON marketplace\.app_artifact_scan_provider_evidence\s+TO brightglobe_play_scanner/i);
  assert.doesNotMatch(migration, /GRANT[^;]+\\bUPDATE\\b[^;]+app_artifact_scan_provider_evidence/i);
  assert.doesNotMatch(migration, /GRANT[^;]+\\bDELETE\\b[^;]+app_artifact_scan_provider_evidence/i);
});

test("APK scan provider cost accounting uses integer micro-units", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0044_marketplace_artifact_scan_cost_accounting.sql", import.meta.url), "utf8");
  assert.match(migration, /estimated_cost_microunits bigint/i);
  assert.match(migration, /actual_cost_microunits bigint/i);
  assert.match(migration, /cost_currency varchar\(3\)/i);
  assert.match(migration, /estimated_cost_microunits >= 0/i);
  assert.match(migration, /actual_cost_microunits >= 0/i);
});

test("APK scanner worker grants are scoped to quarantine dispatch tables", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0045_marketplace_apk_scanner_worker_grants.sql", import.meta.url), "utf8");
  assert.match(migration, /GRANT SELECT ON marketplace\.domain_outbox TO brightglobe_play_scanner/i);
  assert.match(migration, /GRANT UPDATE \(lease_owner, lease_expires_at, attempt_count, available_at, last_error_code, dispatched_at\)\s+ON marketplace\.domain_outbox TO brightglobe_play_scanner/i);
  assert.match(migration, /GRANT SELECT ON marketplace\.app_artifact_upload_sessions,\s+marketplace\.storage_object_versions TO brightglobe_play_scanner/i);
  assert.doesNotMatch(migration, /GRANT[^;]+\\bDELETE\\b/i);
});

test("APK provider health has a durable disabled-by-default kill switch", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0046_marketplace_apk_scan_provider_health.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE marketplace\.app_artifact_scan_provider_health/i);
  assert.match(migration, /enabled boolean NOT NULL DEFAULT false/i);
  assert.match(migration, /GRANT SELECT ON marketplace\.app_artifact_scan_provider_health TO brightglobe_play_scanner/i);
  assert.doesNotMatch(migration, /GRANT[^;]+\bUPDATE\b/i);
});

test("APK scanner can update circuit state but not provider enablement", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0047_marketplace_apk_scan_provider_health_worker_grants.sql", import.meta.url), "utf8");
  assert.match(migration, /GRANT UPDATE \(\s*circuit_state, consecutive_failures, opened_at, open_until,/i);
  assert.doesNotMatch(migration, /GRANT UPDATE[^;]*\benabled\b/i);
});

test("APK security review and release lifecycle schema has a matching least-privilege draft migration", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0048_marketplace_artifact_security_and_releases.sql", import.meta.url), "utf8");
  for (const table of [
    "app_artifact_security_reviews",
    "app_artifact_security_review_events",
    "app_release_tracks",
    "app_releases",
    "app_release_events"
  ]) {
    assert.match(migration, new RegExp("CREATE TABLE marketplace\\\\." + table, "i"), `missing draft table: ${table}`);
  }
  assert.match(migration, /GRANT SELECT, INSERT ON TABLE marketplace\\.app_artifact_security_review_events TO brightglobe_play_staff_review_app/i);
  assert.match(migration, /GRANT SELECT, INSERT ON TABLE marketplace\\.app_release_events TO brightglobe_play_staff_review_app/i);
  assert.match(migration, /GRANT SELECT ON TABLE[\\s\\S]*marketplace\\.app_releases[\\s\\S]*TO brightglobe_play_public_reader/i);
  assert.doesNotMatch(migration, /GRANT[^;]+\\bUPDATE\\b[^;]+app_artifact_security_review_events/i);
  assert.doesNotMatch(migration, /GRANT[^;]+\\bDELETE\\b[^;]+app_release_events/i);
});
