-- DRAFT ONLY — artifact security review, release tracks and immutable release history.
-- Apply only to disposable PostgreSQL in CI. Never apply to shared Neon without separate approval.

CREATE TABLE marketplace.app_artifact_security_reviews (
  id uuid PRIMARY KEY,
  artifact_id uuid NOT NULL UNIQUE REFERENCES marketplace.app_artifacts(id) ON DELETE RESTRICT,
  status varchar(24) NOT NULL DEFAULT 'pending',
  reviewer_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  claimed_at timestamptz,
  completed_at timestamptz,
  reason_code varchar(80),
  note varchar(2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_artifact_security_reviews_status_check
    CHECK (status IN ('pending','in_review','security_cleared','rejected')),
  CONSTRAINT app_artifact_security_reviews_assignment_check
    CHECK ((status = 'pending' AND reviewer_staff_principal_id IS NULL AND claimed_at IS NULL AND completed_at IS NULL)
      OR (status = 'in_review' AND reviewer_staff_principal_id IS NOT NULL AND claimed_at IS NOT NULL AND completed_at IS NULL)
      OR (status IN ('security_cleared','rejected') AND reviewer_staff_principal_id IS NOT NULL AND claimed_at IS NOT NULL AND completed_at IS NOT NULL))
);

CREATE TABLE marketplace.app_artifact_security_review_events (
  id uuid PRIMARY KEY,
  security_review_id uuid NOT NULL REFERENCES marketplace.app_artifact_security_reviews(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(32) NOT NULL,
  reason_code varchar(80),
  note varchar(2000) NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key varchar(128) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_artifact_security_review_events_idempotency_uidx UNIQUE (security_review_id, idempotency_key),
  CONSTRAINT app_artifact_security_review_events_type_check
    CHECK (event_type IN ('claimed','finding','security_cleared','rejected')),
  CONSTRAINT app_artifact_security_review_events_note_check
    CHECK (length(trim(note)) BETWEEN 1 AND 2000)
);
CREATE INDEX app_artifact_security_review_events_created_idx
  ON marketplace.app_artifact_security_review_events(security_review_id, created_at DESC);

CREATE TABLE marketplace.app_release_tracks (
  id uuid PRIMARY KEY,
  app_id uuid NOT NULL REFERENCES marketplace.apps(id) ON DELETE RESTRICT,
  track_type varchar(16) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active',
  public_access boolean NOT NULL DEFAULT false,
  rollout_percent smallint NOT NULL DEFAULT 100,
  region_policy jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_release_tracks_app_type_uidx UNIQUE (app_id, track_type),
  CONSTRAINT app_release_tracks_type_check CHECK (track_type IN ('internal','beta','production')),
  CONSTRAINT app_release_tracks_status_check CHECK (status IN ('active','paused','withdrawn')),
  CONSTRAINT app_release_tracks_rollout_check CHECK (rollout_percent BETWEEN 0 AND 100),
  CONSTRAINT app_release_tracks_public_check CHECK (track_type <> 'production' OR public_access = true)
);
CREATE INDEX app_release_tracks_status_idx ON marketplace.app_release_tracks(status, track_type);

CREATE TABLE marketplace.app_releases (
  id uuid PRIMARY KEY,
  app_version_id uuid NOT NULL REFERENCES marketplace.app_versions(id) ON DELETE RESTRICT,
  artifact_id uuid NOT NULL REFERENCES marketplace.app_artifacts(id) ON DELETE RESTRICT,
  track_id uuid NOT NULL REFERENCES marketplace.app_release_tracks(id) ON DELETE RESTRICT,
  status varchar(20) NOT NULL DEFAULT 'pending_approval',
  rollout_percent smallint NOT NULL DEFAULT 0,
  idempotency_key varchar(128) NOT NULL UNIQUE,
  approved_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  activated_at timestamptz,
  paused_at timestamptz,
  withdrawn_at timestamptz,
  rollback_target_release_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_releases_track_version_uidx UNIQUE (track_id, app_version_id),
  CONSTRAINT app_releases_rollback_target_fk FOREIGN KEY (rollback_target_release_id) REFERENCES marketplace.app_releases(id) ON DELETE RESTRICT,
  CONSTRAINT app_releases_status_check CHECK (status IN ('pending_approval','approved','active','paused','withdrawn','rolled_back','rejected')),
  CONSTRAINT app_releases_rollout_check CHECK (rollout_percent BETWEEN 0 AND 100),
  CONSTRAINT app_releases_approval_check
    CHECK (status NOT IN ('approved','active','paused','withdrawn','rolled_back') OR (approved_by_staff_principal_id IS NOT NULL AND approved_at IS NOT NULL)),
  CONSTRAINT app_releases_activation_check
    CHECK (status <> 'active' OR (activated_at IS NOT NULL AND rollout_percent BETWEEN 1 AND 100))
);
CREATE INDEX app_releases_track_status_idx ON marketplace.app_releases(track_id, status, updated_at DESC);
CREATE INDEX app_releases_artifact_idx ON marketplace.app_releases(artifact_id, status);

CREATE TABLE marketplace.app_release_events (
  id uuid PRIMARY KEY,
  release_id uuid NOT NULL REFERENCES marketplace.app_releases(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(32) NOT NULL,
  reason_code varchar(80),
  note varchar(2000) NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key varchar(128) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_release_events_idempotency_uidx UNIQUE (release_id, idempotency_key),
  CONSTRAINT app_release_events_type_check
    CHECK (event_type IN ('submitted','approved','activated','rollout_changed','paused','withdrawn','rolled_back','revoked')),
  CONSTRAINT app_release_events_note_check CHECK (length(trim(note)) BETWEEN 1 AND 2000)
);
CREATE INDEX app_release_events_created_idx ON marketplace.app_release_events(release_id, created_at DESC);

-- The Staff Review Worker receives only narrow access to security and release state.
GRANT SELECT ON TABLE
  marketplace.apps, marketplace.app_versions, marketplace.app_artifacts,
  marketplace.app_artifact_upload_sessions, marketplace.app_artifact_scan_runs,
  marketplace.app_artifact_scan_provider_jobs, marketplace.app_artifact_scan_provider_evidence,
  marketplace.storage_object_versions, marketplace.distribution_sources
TO brightglobe_play_staff_review_app;
GRANT SELECT, INSERT ON TABLE marketplace.app_artifact_security_reviews
  TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, reviewer_staff_principal_id, claimed_at, completed_at, reason_code, note, updated_at)
  ON TABLE marketplace.app_artifact_security_reviews TO brightglobe_play_staff_review_app;
GRANT SELECT, INSERT ON TABLE marketplace.app_artifact_security_review_events
  TO brightglobe_play_staff_review_app;
GRANT SELECT, INSERT ON TABLE marketplace.app_release_tracks
  TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, public_access, rollout_percent, region_policy, updated_at)
  ON TABLE marketplace.app_release_tracks TO brightglobe_play_staff_review_app;
GRANT SELECT, INSERT ON TABLE marketplace.app_releases
  TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, rollout_percent, approved_by_staff_principal_id, approved_at, activated_at, paused_at, withdrawn_at, rollback_target_release_id, updated_at)
  ON TABLE marketplace.app_releases TO brightglobe_play_staff_review_app;
GRANT SELECT, INSERT ON TABLE marketplace.app_release_events
  TO brightglobe_play_staff_review_app;
GRANT INSERT ON TABLE marketplace.storage_object_versions TO brightglobe_play_staff_review_app;
GRANT UPDATE (storage_object_version_id, signer_fingerprint, provenance, approval_status)
  ON TABLE marketplace.app_artifacts TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, sha256, object_etag, verified_at, updated_at, size_bytes)
  ON TABLE marketplace.storage_object_versions TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, updated_at) ON TABLE marketplace.app_versions TO brightglobe_play_staff_review_app;

-- Public downloads read only the approved release projection and approved R2 object metadata.
GRANT SELECT ON TABLE
  marketplace.apps, marketplace.app_versions, marketplace.app_artifacts,
  marketplace.storage_object_versions, marketplace.app_release_tracks,
  marketplace.app_releases
TO brightglobe_play_public_reader;
