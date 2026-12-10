-- DRAFT ONLY. Register the initial provider identities with the operator kill
-- switch disabled. No provider is activated by creating these rows.
-- Do not apply to shared Neon without separate migration approval.

INSERT INTO marketplace.app_artifact_scan_provider_health (
  provider_id, enabled, circuit_state, consecutive_failures, updated_at
)
VALUES
  ('opswat-metadefender', false, 'closed', 0, now()),
  ('virustotal-private', false, 'closed', 0, now()),
  ('ostorlab-mobile', false, 'closed', 0, now())
ON CONFLICT (provider_id) DO NOTHING;
