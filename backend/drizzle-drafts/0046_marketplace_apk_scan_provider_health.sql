-- DRAFT ONLY. Durable provider kill switch and circuit-breaker state.
-- enabled defaults false; an operator must explicitly enable a qualified provider.

CREATE TABLE marketplace.app_artifact_scan_provider_health (
  provider_id varchar(64) PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  circuit_state varchar(16) NOT NULL DEFAULT 'closed',
  consecutive_failures integer NOT NULL DEFAULT 0,
  opened_at timestamptz,
  open_until timestamptz,
  last_success_at timestamptz,
  last_failure_at timestamptz,
  last_error_code varchar(80),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_artifact_scan_provider_health_circuit_check
    CHECK (circuit_state IN ('closed','open','half_open')),
  CONSTRAINT app_artifact_scan_provider_health_failures_check
    CHECK (consecutive_failures BETWEEN 0 AND 1000),
  CONSTRAINT app_artifact_scan_provider_health_lease_check
    CHECK ((circuit_state = 'open' AND open_until IS NOT NULL) OR (circuit_state <> 'open' AND open_until IS NULL))
);

-- Worker can read health but cannot override an operator kill switch.
GRANT SELECT ON marketplace.app_artifact_scan_provider_health TO brightglobe_play_scanner;
