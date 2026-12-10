-- DRAFT ONLY. Append-only provider evidence for APK scanning.
-- Do not apply to shared Neon without separate migration approval.

CREATE TABLE marketplace.app_artifact_scan_provider_evidence (
  id uuid PRIMARY KEY,
  provider_job_id uuid NOT NULL
    REFERENCES marketplace.app_artifact_scan_provider_jobs(id) ON DELETE RESTRICT,
  evidence_type varchar(32) NOT NULL,
  provider_api_version varchar(64) NOT NULL,
  evidence_sha256 varchar(64) NOT NULL,
  normalized_evidence jsonb NOT NULL,
  raw_report_reference varchar(512),
  callback_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_artifact_scan_provider_evidence_job_hash_uidx
    UNIQUE (provider_job_id, evidence_sha256),
  CONSTRAINT app_artifact_scan_provider_evidence_type_check
    CHECK (evidence_type IN ('submission','poll_result','callback','provider_error')),
  CONSTRAINT app_artifact_scan_provider_evidence_sha_check
    CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$')
);

CREATE INDEX app_artifact_scan_provider_evidence_created_idx
  ON marketplace.app_artifact_scan_provider_evidence(provider_job_id, created_at);

-- Deliberately no UPDATE or DELETE grant: evidence is immutable.
GRANT SELECT, INSERT ON marketplace.app_artifact_scan_provider_evidence
  TO brightglobe_play_scanner;
