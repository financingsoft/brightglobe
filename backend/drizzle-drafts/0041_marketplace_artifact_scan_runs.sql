-- DRAFT ONLY — reconcile the existing Drizzle appArtifactScanRuns declaration.
-- The table was declared in backend/src/db/marketplace-schema.ts but was absent
-- from the original marketplace source and artifact-upload draft migrations.
-- Keep this file under drizzle-drafts; do not apply to shared Neon without an
-- approved disposable-database rehearsal and explicit migration approval.

CREATE TABLE marketplace.app_artifact_scan_runs (
  id uuid PRIMARY KEY,
  upload_session_id uuid NOT NULL
    REFERENCES marketplace.app_artifact_upload_sessions(id) ON DELETE RESTRICT,
  app_version_id uuid NOT NULL
    REFERENCES marketplace.app_versions(id) ON DELETE RESTRICT,
  quarantine_storage_object_version_id uuid NOT NULL
    REFERENCES marketplace.storage_object_versions(id) ON DELETE RESTRICT,
  object_etag varchar(255) NOT NULL,
  scanner_engine varchar(32) NOT NULL,
  scanner_version varchar(64) NOT NULL,
  signature_database_version varchar(64) NOT NULL,
  sha256 varchar(64) NOT NULL,
  verdict varchar(16) NOT NULL,
  package_identifier varchar(255),
  version_name varchar(80),
  version_code varchar(80),
  signer_fingerprint varchar(64),
  findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  scan_duration_ms integer NOT NULL,
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_artifact_scan_runs_idempotency_uidx UNIQUE (
    upload_session_id, object_etag, scanner_engine, scanner_version, signature_database_version
  ),
  CONSTRAINT app_artifact_scan_runs_sha_check
    CHECK (length(sha256) = 64 AND sha256 !~ '[^a-f0-9]'),
  CONSTRAINT app_artifact_scan_runs_verdict_check
    CHECK (verdict IN ('pending','clean','suspicious','malicious','error','informational')),
  CONSTRAINT app_artifact_scan_runs_duration_check CHECK (scan_duration_ms >= 0),
  CONSTRAINT app_artifact_scan_runs_etag_check
    CHECK (length(btrim(object_etag)) BETWEEN 1 AND 255),
  CONSTRAINT app_artifact_scan_runs_engine_check
    CHECK (length(btrim(scanner_engine)) BETWEEN 1 AND 32)
);

CREATE INDEX app_artifact_scan_runs_verdict_idx
  ON marketplace.app_artifact_scan_runs(verdict, completed_at DESC);

-- Scanner evidence is append-only. The scanning service cannot rewrite or
-- delete a prior result; a new scan creates a new row with a new engine/version.
GRANT SELECT, INSERT ON marketplace.app_artifact_scan_runs TO brightglobe_play_scanner;
