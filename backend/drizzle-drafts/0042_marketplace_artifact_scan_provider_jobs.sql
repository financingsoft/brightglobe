-- DRAFT ONLY. Durable provider submission/polling state for Round 9.
-- Never apply to shared Neon without separate migration approval.

CREATE TABLE marketplace.app_artifact_scan_provider_jobs (
  id uuid PRIMARY KEY,
  scan_run_id uuid NOT NULL
    REFERENCES marketplace.app_artifact_scan_runs(id) ON DELETE RESTRICT,
  provider_id varchar(64) NOT NULL,
  provider_job_id varchar(200),
  idempotency_key varchar(160) NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'queued',
  verdict varchar(16) NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  next_poll_at timestamptz,
  submitted_at timestamptz,
  completed_at timestamptz,
  last_error_code varchar(80),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_artifact_scan_provider_jobs_idempotency_uidx UNIQUE (idempotency_key),
  CONSTRAINT app_artifact_scan_provider_jobs_provider_job_uidx UNIQUE (provider_id, provider_job_id),
  CONSTRAINT app_artifact_scan_provider_jobs_status_check
    CHECK (status IN ('queued','submitting','pending','completed','manual_review','failed','expired')),
  CONSTRAINT app_artifact_scan_provider_jobs_verdict_check
    CHECK (verdict IN ('pending','clean','malicious','suspicious','unsupported','error','informational')),
  CONSTRAINT app_artifact_scan_provider_jobs_attempts_check CHECK (attempt_count BETWEEN 0 AND 12),
  CONSTRAINT app_artifact_scan_provider_jobs_provider_check
    CHECK (provider_id ~ '^[a-z0-9][a-z0-9-]{1,63}$')
);

CREATE INDEX app_artifact_scan_provider_jobs_poll_idx
  ON marketplace.app_artifact_scan_provider_jobs(status, next_poll_at)
  WHERE status IN ('queued','pending');

-- Scanner service can advance provider job state but cannot delete history.
GRANT SELECT, INSERT, UPDATE ON marketplace.app_artifact_scan_provider_jobs
  TO brightglobe_play_scanner;
