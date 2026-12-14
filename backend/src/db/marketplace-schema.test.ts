import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { getTableConfig } from "drizzle-orm/pg-core";
import { marketplaceSchema } from "./marketplace-schema.js";

const expectedTables = [
  "googlePlayOAuthAttempts",
  "googlePlayCredentials",
  "googlePlaySyncJobs",
  "googlePlaySyncArtifacts",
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
  "projectionAggregateWatermarks",
  "marketplaceAnalyticsEvents",
  "marketplaceNotificationPreferences",
  "marketplaceNotifications",
  "marketplaceNotificationDeliveries",
  "marketplaceIncidents",
  "marketplaceIncidentEvents",
  "supportCases",
  "supportCaseMessages",
  "supportCaseEvents"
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


test("APK scan provider registry seeds supported adapters with kill switches disabled", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0048_marketplace_apk_scan_provider_health_seed.sql", import.meta.url), "utf8");
  for (const provider of ["opswat-metadefender", "virustotal-private", "ostorlab-mobile"]) {
    assert.match(migration, new RegExp("'" + provider + "',\\s*false"));
  }
  assert.match(migration, /ON CONFLICT \(provider_id\) DO NOTHING/i);
  assert.doesNotMatch(migration, /VALUES[\s\S]*\('(?:opswat-metadefender|virustotal-private|ostorlab-mobile)',\s*true/i);
});


test("Globe-hosted artifact publication requires approval, clean scan and verified signer", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0049_marketplace_artifact_security_release_gate.sql", import.meta.url), "utf8");
  assert.match(migration, /distribution_sources_artifact_security_gate/i);
  assert.match(migration, /approval_status <> 'approved'/i);
  assert.match(migration, /scan_status <> 'clean'/i);
  assert.match(migration, /signer_fingerprint IS NULL/i);
  assert.match(migration, /signerVerification,verified/i);
  assert.match(migration, /is_artifact_signer_continuous/i);
  assert.match(migration, /proofOfRotationVerified/i);
  assert.match(migration, /signerLineage/i);
  assert.match(migration, /previous_artifact\.signer_fingerprint IS NOT NULL/i);
  assert.match(migration, /previous_artifact\.approval_status = 'approved'/i);
  assert.match(migration, /previous_artifact\.scan_status = 'clean'/i);
  assert.match(migration, /signerVerification,artifactSha256/i);
  assert.match(migration, /signerVerification,quarantineStorageObjectVersionId/i);
  assert.match(migration, /signerVerification,signerFingerprint/i);
  assert.match(migration, /signerVerification,verifiedAt/i);
  assert.doesNotMatch(migration, /'v1','v2','v3','v3\.1','v4'/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION marketplace\.is_artifact_signer_continuous[^;]+FROM PUBLIC/i);
  assert.match(migration, /signerVerification,verifierVersion/i);
  assert.match(migration, /signerVerification,evidenceSha256/i);
  assert.match(migration, /signatureScheme/i);
  assert.match(migration, /scan\.verdict = 'clean'/i);
  assert.match(migration, /scan\.signer_fingerprint = artifact_record\.signer_fingerprint/i);
  assert.match(migration, /verification_status = 'revoked'/i);
  assert.match(migration, /status = 'withdrawn'/i);
  assert.match(migration, /app_artifact_scan_provider_jobs_manual_review_idx/i);
  const assertions = readFileSync(new URL("../../drizzle-drafts/0049_marketplace_artifact_security_release_gate.assertions.sql", import.meta.url), "utf8");
  assert.match(assertions, /is_artifact_signer_continuous/i);
  assert.match(assertions, /distribution_sources_artifact_security_gate/i);
  assert.match(assertions, /app_artifact_scan_runs_security_reconciliation/i);
});


test("APK scanner artifact grants are limited to intake and scan-status updates", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0050_marketplace_apk_scanner_artifact_grants.sql", import.meta.url), "utf8");
  assert.match(migration, /GRANT SELECT \(id, package_identifier\)\s+ON marketplace\.app_versions TO brightglobe_play_scanner/i);
  assert.match(migration, /GRANT INSERT ON marketplace\.app_artifacts TO brightglobe_play_scanner/i);
  assert.match(migration, /GRANT SELECT \(storage_object_version_id, sha256\),\s+UPDATE \(scan_status\)\s+ON marketplace\.app_artifacts TO brightglobe_play_scanner/i);
  assert.doesNotMatch(migration, /GRANT[^;]+\bDELETE\b/i);
  assert.doesNotMatch(migration, /GRANT UPDATE[^;]+\bapproval_status\b/i);
});

test("Round 10 analytics schema has stable deduplication and privacy constraints", () => {
  const table = getTableConfig(marketplaceSchema.marketplaceAnalyticsEvents);
  assert.equal(table.name, "marketplace_analytics_events");
  assert.ok(table.columns.some((column) => column.name === "event_id"));
  for (const name of [
    "marketplace_analytics_event_name_check",
    "marketplace_analytics_schema_version_check",
    "marketplace_analytics_install_evidence_check"
  ]) {
    assert.ok(table.checks.some((entry) => entry.name === name), `missing analytics constraint: ${name}`);
  }
  assert.ok(table.indexes.some((entry) => entry.config.name === "marketplace_analytics_received_idx"), "retention received_at index must exist");
  const migration = readFileSync(new URL("../../drizzle-drafts/0043_marketplace_analytics_events.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE marketplace\.marketplace_analytics_events/i);
  assert.match(migration, /CREATE INDEX marketplace_analytics_received_idx[\s\S]*?\(received_at\)/i);
  assert.match(migration, /event_id uuid PRIMARY KEY/i);
  assert.match(migration, /ON DELETE SET NULL/i);
  assert.doesNotMatch(migration, /raw_ip|precise_latitude|device_fingerprint/i);
});

test("Round 10 notification tables enforce preferences, safe content and delivery leases", () => {
  const preferences = getTableConfig(marketplaceSchema.marketplaceNotificationPreferences);
  const notifications = getTableConfig(marketplaceSchema.marketplaceNotifications);
  const deliveries = getTableConfig(marketplaceSchema.marketplaceNotificationDeliveries);
  assert.equal(preferences.name, "notification_preferences");
  assert.equal(notifications.name, "notifications");
  assert.equal(deliveries.name, "notification_deliveries");
  assert.ok(preferences.checks.some((entry) => entry.name === "notification_preferences_frequency_check"));
  assert.ok(notifications.checks.some((entry) => entry.name === "marketplace_notifications_target_path_check"));
  assert.ok(deliveries.checks.some((entry) => entry.name === "notification_deliveries_lease_check"));
  assert.ok(deliveries.checks.some((entry) => entry.name === "notification_deliveries_frequency_check"));
  const migration = readFileSync(new URL("../../drizzle-drafts/0054_marketplace_notifications.sql", import.meta.url), "utf8");
  const assertions = readFileSync(new URL("../../drizzle-drafts/0054_marketplace_notifications.assertions.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE marketplace\.notifications/i);
  assert.match(migration, /CREATE TABLE marketplace\.notification_deliveries/i);
  assert.match(migration, /email_optional_enabled boolean NOT NULL DEFAULT false/i);
  assert.match(assertions, /notification_deliveries_lease_check/i);
});

test("Round 10 incident command schema enforces lifecycle and append-only event constraints", () => {
  const incidents = getTableConfig(marketplaceSchema.marketplaceIncidents);
  const events = getTableConfig(marketplaceSchema.marketplaceIncidentEvents);
  assert.equal(incidents.name, "incidents");
  assert.equal(events.name, "incident_events");
  assert.ok(incidents.checks.some((entry) => entry.name === "marketplace_incidents_resolved_check"));
  assert.ok(incidents.checks.some((entry) => entry.name === "marketplace_incidents_closed_check"));
  assert.ok(events.checks.some((entry) => entry.name === "marketplace_incident_events_type_check"));
  const migration = readFileSync(new URL("../../drizzle-drafts/0055_marketplace_incident_command.sql", import.meta.url), "utf8");
  const assertions = readFileSync(new URL("../../drizzle-drafts/0055_marketplace_incident_command.assertions.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE marketplace\.incidents/i);
  assert.match(migration, /CREATE TABLE marketplace\.incident_events/i);
  assert.match(migration, /globe\.play\.incident\.manage/i);
  assert.match(assertions, /marketplace_incidents_resolved_check/i);
  assert.match(migration, /marketplace_incident_events_append_only/i);
  assert.match(assertions, /marketplace_incident_events_append_only/i);
});

test("Google Play OAuth state is hashed, single-use, expiring and its verifier is encrypted", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0056_google_play_oauth_credential_persistence.sql", import.meta.url), "utf8");
  assert.ok(migration.includes("CREATE TABLE IF NOT EXISTS marketplace.google_play_oauth_attempts"));
  assert.ok(migration.includes("state_hash varchar(64) NOT NULL UNIQUE"));
  assert.ok(migration.includes("encrypted_pkce_verifier jsonb NOT NULL"));
  assert.ok(migration.includes("expires_at timestamptz NOT NULL"));
  assert.ok(migration.includes("consumed_at timestamptz"));
  assert.ok(migration.includes("expires_at > created_at"));
  assert.ok(migration.includes("encrypted_pkce_verifier ?& ARRAY['version','keyId','iv','ciphertext']"));
  assert.ok(migration.includes("Draft-only"));
});

test("Google Play credentials persist only encrypted refresh-token envelopes and remain tenant/app scoped", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0056_google_play_oauth_credential_persistence.sql", import.meta.url), "utf8");
  assert.ok(migration.includes("CREATE TABLE IF NOT EXISTS marketplace.google_play_credentials"));
  assert.ok(migration.includes("UNIQUE (developer_id, app_id)"));
  assert.ok(migration.includes("encrypted_refresh_token jsonb NOT NULL"));
  assert.ok(migration.includes("connected_by_canonical_user_id uuid NOT NULL"));
  assert.ok(migration.includes("status IN ('active','revoked','reauthorization_required')"));
  assert.ok(migration.includes("revoked_at IS NOT NULL"));
  assert.ok(migration.includes("androidpublisher"));
  assert.doesNotMatch(migration, /refresh_token\s+text/i);
});


test("Google Play sync job and APK metadata schema have matching draft SQL", () => {
  const migration = readFileSync(new URL("../../drizzle-drafts/0057_google_play_sync_jobs.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS marketplace\.google_play_sync_jobs/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS marketplace\.google_play_sync_artifacts/i);
  assert.match(migration, /UNIQUE \(developer_id, app_id, idempotency_key\)/i);
  assert.match(migration, /google_play\.sync\.requested\.v1/);
  assert.match(migration, /lease_expires_at/);
  assert.match(migration, /targeting_info jsonb/i);
  assert.match(migration, /object_key LIKE 'quarantine\/google-play\/%'/i);
});

test("Google Play sync event is allowed by both Drizzle and draft outbox migration", () => {
  const schema = readFileSync(new URL("./marketplace-schema.ts", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../../drizzle-drafts/0057_google_play_sync_jobs.sql", import.meta.url), "utf8");
  assert.match(schema, /google_play\\.sync\\.requested\\.v1/);
  assert.match(migration, /google_play\\.sync\\.requested\\.v1/);
  const outbox = getTableConfig(marketplaceSchema.domainOutbox);
  assert.ok(outbox.checks.some((entry) => entry.name === "domain_outbox_event_type_check"));
});
