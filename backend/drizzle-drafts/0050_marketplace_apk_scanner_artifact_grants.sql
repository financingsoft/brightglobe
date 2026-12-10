-- DRAFT ONLY. Least-privilege grants for the APK scan Worker after it
-- begins recording quarantined artifacts and resolving the app package id.
-- Do not apply to shared Neon without separate approval.

GRANT SELECT (id, package_identifier)
  ON marketplace.app_versions TO brightglobe_play_scanner;

GRANT INSERT ON marketplace.app_artifacts TO brightglobe_play_scanner;
GRANT SELECT (storage_object_version_id, sha256),
  UPDATE (scan_status)
  ON marketplace.app_artifacts TO brightglobe_play_scanner;
