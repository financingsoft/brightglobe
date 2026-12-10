-- DRAFT ONLY. Least-privilege grants required by the existing private Worker
-- scheduled dispatcher. Do not apply to shared Neon without separate approval.

GRANT SELECT ON marketplace.app_artifact_upload_sessions,
  marketplace.storage_object_versions TO brightglobe_play_scanner;
GRANT SELECT, UPDATE (lease_owner, lease_expires_at, attempt_count, available_at, last_error_code, dispatched_at)
  ON marketplace.domain_outbox TO brightglobe_play_scanner;
GRANT SELECT, INSERT, UPDATE ON marketplace.app_artifact_scan_runs TO brightglobe_play_scanner;
GRANT SELECT, INSERT, UPDATE ON marketplace.app_artifact_scan_provider_jobs TO brightglobe_play_scanner;
GRANT SELECT, INSERT ON marketplace.app_artifact_scan_provider_evidence TO brightglobe_play_scanner;
