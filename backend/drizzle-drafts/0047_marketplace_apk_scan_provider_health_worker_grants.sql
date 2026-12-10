-- DRAFT ONLY. Scanner may update circuit health but cannot change enabled.
GRANT UPDATE (
  circuit_state, consecutive_failures, opened_at, open_until,
  last_success_at, last_failure_at, last_error_code, updated_at
) ON marketplace.app_artifact_scan_provider_health TO brightglobe_play_scanner;
