-- Durable Google Play import job and generated APK metadata.
-- Draft-only: never apply to shared Neon, Staging, or Production.
-- Depends on Marketplace base schema and draft 0056 OAuth credential persistence.

CREATE TABLE IF NOT EXISTS marketplace.google_play_sync_jobs (
  id uuid PRIMARY KEY,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  app_id uuid NOT NULL REFERENCES marketplace.apps(id) ON DELETE RESTRICT,
  credential_id uuid NOT NULL REFERENCES marketplace.google_play_credentials(id) ON DELETE RESTRICT,
  requested_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  track varchar(32) NOT NULL,
  idempotency_key varchar(128) NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'queued',
  attempt_count integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_owner varchar(120),
  lease_expires_at timestamptz,
  selected_release jsonb,
  last_error_code varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT google_play_sync_jobs_idempotency_unique UNIQUE (developer_id, app_id, idempotency_key),
  CONSTRAINT google_play_sync_jobs_track_check CHECK (track IN ('internal','alpha','beta','production')),
  CONSTRAINT google_play_sync_jobs_idempotency_check CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT google_play_sync_jobs_status_check CHECK (status IN ('queued','fetching_release','downloading','quarantined','failed','cancelled')),
  CONSTRAINT google_play_sync_jobs_attempt_check CHECK (attempt_count BETWEEN 0 AND 12),
  CONSTRAINT google_play_sync_jobs_lease_check CHECK ((lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CONSTRAINT google_play_sync_jobs_completion_check CHECK ((status IN ('quarantined','failed','cancelled') AND completed_at IS NOT NULL) OR (status NOT IN ('quarantined','failed','cancelled') AND completed_at IS NULL))
);
CREATE INDEX IF NOT EXISTS google_play_sync_jobs_dispatch_idx ON marketplace.google_play_sync_jobs(status, available_at, created_at);
CREATE INDEX IF NOT EXISTS google_play_sync_jobs_lease_idx ON marketplace.google_play_sync_jobs(lease_expires_at);

CREATE TABLE IF NOT EXISTS marketplace.google_play_sync_artifacts (
  id uuid PRIMARY KEY,
  sync_job_id uuid NOT NULL REFERENCES marketplace.google_play_sync_jobs(id) ON DELETE RESTRICT,
  download_id varchar(255) NOT NULL,
  version_code varchar(16) NOT NULL,
  apk_type varchar(24) NOT NULL,
  targeting_info jsonb NOT NULL DEFAULT '{}'::jsonb,
  signing_key_sha256 varchar(64),
  expected_size_bytes bigint,
  sha256 varchar(64),
  object_key text,
  r2_upload_id text,
  status varchar(24) NOT NULL DEFAULT 'pending',
  last_error_code varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT google_play_sync_artifacts_download_unique UNIQUE (sync_job_id, download_id),
  CONSTRAINT google_play_sync_artifacts_version_code_check CHECK (version_code ~ '^[0-9]{1,10}$'),
  CONSTRAINT google_play_sync_artifacts_type_check CHECK (apk_type IN ('base','split','standalone','universal','asset_pack','recovery')),
  CONSTRAINT google_play_sync_artifacts_signer_check CHECK (signing_key_sha256 IS NULL OR (length(signing_key_sha256) = 64 AND signing_key_sha256 !~ '[^a-f0-9]')),
  CONSTRAINT google_play_sync_artifacts_size_check CHECK (expected_size_bytes IS NULL OR expected_size_bytes BETWEEN 1 AND 2147483648),
  CONSTRAINT google_play_sync_artifacts_hash_check CHECK (sha256 IS NULL OR (length(sha256) = 64 AND sha256 !~ '[^a-f0-9]')),
  CONSTRAINT google_play_sync_artifacts_object_check CHECK ((object_key IS NULL AND r2_upload_id IS NULL) OR (object_key LIKE 'quarantine/google-play/%' AND r2_upload_id IS NOT NULL)),
  CONSTRAINT google_play_sync_artifacts_status_check CHECK (status IN ('pending','downloading','quarantined','failed'))
);
CREATE INDEX IF NOT EXISTS google_play_sync_artifacts_status_idx ON marketplace.google_play_sync_artifacts(status, updated_at);

ALTER TABLE marketplace.domain_outbox DROP CONSTRAINT IF EXISTS domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox ADD CONSTRAINT domain_outbox_event_type_check CHECK (
  event_type IN ('app.projection.upsert.v1','app.projection.delete.v1','review.projection.upsert.v1','review.projection.delete.v1','listing.submitted.v1','artifact.upload.quarantined.v1','listing_media.upload.quarantined.v1','google_play.sync.requested.v1')
);
