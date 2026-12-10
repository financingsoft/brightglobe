-- DRAFT ONLY. Add explicit cost accounting to durable provider jobs.
-- Cost values use integer micro-units to avoid floating-point currency math.

ALTER TABLE marketplace.app_artifact_scan_provider_jobs
  ADD COLUMN estimated_cost_microunits bigint,
  ADD COLUMN actual_cost_microunits bigint,
  ADD COLUMN cost_currency varchar(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN cost_recorded_at timestamptz,
  ADD CONSTRAINT app_artifact_scan_provider_jobs_cost_check
    CHECK (
      (estimated_cost_microunits IS NULL OR estimated_cost_microunits >= 0)
      AND (actual_cost_microunits IS NULL OR actual_cost_microunits >= 0)
    );
