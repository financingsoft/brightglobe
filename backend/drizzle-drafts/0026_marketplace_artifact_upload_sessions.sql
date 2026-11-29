-- DRAFT ONLY — Globe Play private Android APK upload intake.
-- Apply only to disposable PostgreSQL after prerequisites 0022/0023/0024.
-- Never apply to shared Neon without a separately approved migration rehearsal.
--
-- The client-supplied SHA-256 is a claim, not a verified digest. This table
-- records upload intake only; app_artifacts rows are created by the trusted
-- scanner/metadata processor after independently hashing and extracting APKs.

CREATE TABLE marketplace.app_artifact_upload_sessions (
  id uuid PRIMARY KEY,
  app_version_id uuid NOT NULL REFERENCES marketplace.app_versions(id) ON DELETE RESTRICT,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  uploaded_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL,
  object_key text NOT NULL,
  r2_upload_id text NOT NULL,
  storage_object_version_id uuid NOT NULL,
  original_file_name varchar(255) NOT NULL,
  declared_mime varchar(120) NOT NULL,
  expected_size_bytes bigint NOT NULL,
  claimed_sha256 varchar(64),
  part_size_bytes integer NOT NULL DEFAULT 8388608,
  expected_part_count integer NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'uploading',
  object_etag varchar(255),
  uploaded_size_bytes bigint,
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_artifact_upload_sessions_object_key_uidx UNIQUE (object_key),
  CONSTRAINT app_artifact_upload_sessions_idempotency_uidx UNIQUE (developer_id, app_version_id, uploaded_by_canonical_user_id, idempotency_key),
  CONSTRAINT app_artifact_upload_sessions_object_version_uidx UNIQUE (storage_object_version_id),
  CONSTRAINT app_artifact_upload_sessions_mime_check CHECK (declared_mime = 'application/vnd.android.package-archive'),
  CONSTRAINT app_artifact_upload_sessions_idempotency_check CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT app_artifact_upload_sessions_object_key_check CHECK (object_key LIKE 'quarantine/%'),
  CONSTRAINT app_artifact_upload_sessions_filename_check CHECK (original_file_name ~* '\.apk
  CONSTRAINT app_artifact_upload_sessions_size_check CHECK (expected_size_bytes BETWEEN 1 AND 2147483648),
  CONSTRAINT app_artifact_upload_sessions_hash_check CHECK (claimed_sha256 IS NULL OR claimed_sha256 ~ '^[a-f0-9]{64}
  CONSTRAINT app_artifact_upload_sessions_part_size_check CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check CHECK (
    expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
    AND expected_part_count BETWEEN 1 AND 256
  ),
  CONSTRAINT app_artifact_upload_sessions_status_check CHECK (
    status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')
  ),
  CONSTRAINT app_artifact_upload_sessions_completion_check CHECK (
    (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
      AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
    OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
  )
);

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
  v_app_id uuid;
  v_app_developer_id uuid;
  v_developer_status varchar(24);
  v_verification_status varchar(24);
  v_version_status varchar(20);
BEGIN
  IF NEW.status <> 'uploading' OR NEW.object_etag IS NOT NULL
     OR NEW.uploaded_size_bytes IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'new artifact upload sessions must start uploading without completion evidence'
      USING ERRCODE = '23514';
  END IF;

  SELECT v.platform, v.app_id, a.developer_id, v.status, d.status, d.verification_status
    INTO v_platform, v_app_id, v_app_developer_id, v_version_status, v_developer_status, v_verification_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    JOIN marketplace.developers d ON d.id = a.developer_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft'
     OR v_developer_status IS DISTINCT FROM 'active'
     OR v_verification_status IS DISTINCT FROM 'verified' THEN
    RAISE EXCEPTION 'artifact intake requires a draft Android version belonging to the selected publisher'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM marketplace.developer_memberships m
    WHERE m.developer_id = NEW.developer_id
      AND m.canonical_user_id = NEW.uploaded_by_canonical_user_id
      AND m.status = 'active'
      AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'artifact uploader must be an active authorized publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_initial_state_guard
  BEFORE INSERT ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_initial_state();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_immutable()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at']) THEN
    RAISE EXCEPTION 'artifact upload identity and provenance are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    OLD.status = 'uploading' AND NEW.status IN ('uploaded_quarantined','aborted','expired','rejected')
  ) THEN
    RAISE EXCEPTION 'invalid artifact upload session transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'uploaded_quarantined' AND (
    NEW.object_etag IS NULL OR NEW.uploaded_size_bytes IS DISTINCT FROM OLD.expected_size_bytes
    OR NEW.completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag and completion time'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_immutable();

CREATE OR REPLACE FUNCTION marketplace.guard_android_app_version_insert()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    JOIN marketplace.developers d ON d.id = a.developer_id
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE a.id = NEW.app_id AND a.status IN ('draft','published')
      AND d.status = 'active' AND d.verification_status = 'verified'
      AND m.canonical_user_id = NEW.created_by_canonical_user_id
      AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'app version creator must be an authorized active publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_versions_android_intake_guard
  BEFORE INSERT ON marketplace.app_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_android_app_version_insert();

ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1','artifact.upload.quarantined.v1'
  ));

-- Developer Worker may create Android version metadata and manage only its own
-- upload session lifecycle. It receives no app_artifacts or distribution grants.
GRANT SELECT, INSERT ON marketplace.app_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, uploaded_size_bytes, completed_at, updated_at)
  ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
),
  CONSTRAINT app_artifact_upload_sessions_part_size_check CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check CHECK (
    expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
    AND expected_part_count BETWEEN 1 AND 256
  ),
  CONSTRAINT app_artifact_upload_sessions_status_check CHECK (
    status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')
  ),
  CONSTRAINT app_artifact_upload_sessions_completion_check CHECK (
    (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
      AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
    OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
  )
);

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
  v_app_id uuid;
  v_app_developer_id uuid;
  v_version_status varchar(20);
BEGIN
  IF NEW.status <> 'uploading' OR NEW.object_etag IS NOT NULL
     OR NEW.uploaded_size_bytes IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'new artifact upload sessions must start uploading without completion evidence'
      USING ERRCODE = '23514';
  END IF;

  SELECT v.platform, v.app_id, a.developer_id, v.status
    INTO v_platform, v_app_id, v_app_developer_id, v_version_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'artifact intake requires a draft Android version belonging to the selected publisher'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM marketplace.developer_memberships m
    WHERE m.developer_id = NEW.developer_id
      AND m.canonical_user_id = NEW.uploaded_by_canonical_user_id
      AND m.status = 'active'
      AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'artifact uploader must be an active authorized publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_initial_state_guard
  BEFORE INSERT ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_initial_state();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_immutable()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at']) THEN
    RAISE EXCEPTION 'artifact upload identity and provenance are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    OLD.status = 'uploading' AND NEW.status IN ('uploaded_quarantined','aborted','expired','rejected')
  ) THEN
    RAISE EXCEPTION 'invalid artifact upload session transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'uploaded_quarantined' AND (
    NEW.object_etag IS NULL OR NEW.uploaded_size_bytes IS DISTINCT FROM OLD.expected_size_bytes
    OR NEW.completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag and completion time'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_immutable();

CREATE OR REPLACE FUNCTION marketplace.guard_android_app_version_insert()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE a.id = NEW.app_id AND a.status IN ('draft','published')
      AND m.canonical_user_id = NEW.created_by_canonical_user_id
      AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'app version creator must be an authorized active publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_versions_android_intake_guard
  BEFORE INSERT ON marketplace.app_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_android_app_version_insert();

ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1','artifact.upload.quarantined.v1'
  ));

-- Developer Worker may create Android version metadata and manage only its own
-- upload session lifecycle. It receives no app_artifacts or distribution grants.
GRANT SELECT, INSERT ON marketplace.app_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, uploaded_size_bytes, completed_at, updated_at)
  ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
 AND original_file_name !~ '[[:cntrl:]/\\\\]'),
  CONSTRAINT app_artifact_upload_sessions_size_check CHECK (expected_size_bytes BETWEEN 1 AND 2147483648),
  CONSTRAINT app_artifact_upload_sessions_hash_check CHECK (claimed_sha256 IS NULL OR claimed_sha256 ~ '^[a-f0-9]{64}
  CONSTRAINT app_artifact_upload_sessions_part_size_check CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check CHECK (
    expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
    AND expected_part_count BETWEEN 1 AND 256
  ),
  CONSTRAINT app_artifact_upload_sessions_status_check CHECK (
    status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')
  ),
  CONSTRAINT app_artifact_upload_sessions_completion_check CHECK (
    (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
      AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
    OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
  )
);

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
  v_app_id uuid;
  v_app_developer_id uuid;
  v_developer_status varchar(24);
  v_verification_status varchar(24);
  v_version_status varchar(20);
BEGIN
  IF NEW.status <> 'uploading' OR NEW.object_etag IS NOT NULL
     OR NEW.uploaded_size_bytes IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'new artifact upload sessions must start uploading without completion evidence'
      USING ERRCODE = '23514';
  END IF;

  SELECT v.platform, v.app_id, a.developer_id, v.status, d.status, d.verification_status
    INTO v_platform, v_app_id, v_app_developer_id, v_version_status, v_developer_status, v_verification_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    JOIN marketplace.developers d ON d.id = a.developer_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft'
     OR v_developer_status IS DISTINCT FROM 'active'
     OR v_verification_status IS DISTINCT FROM 'verified' THEN
    RAISE EXCEPTION 'artifact intake requires a draft Android version belonging to the selected publisher'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM marketplace.developer_memberships m
    WHERE m.developer_id = NEW.developer_id
      AND m.canonical_user_id = NEW.uploaded_by_canonical_user_id
      AND m.status = 'active'
      AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'artifact uploader must be an active authorized publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_initial_state_guard
  BEFORE INSERT ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_initial_state();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_immutable()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at']) THEN
    RAISE EXCEPTION 'artifact upload identity and provenance are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    OLD.status = 'uploading' AND NEW.status IN ('uploaded_quarantined','aborted','expired','rejected')
  ) THEN
    RAISE EXCEPTION 'invalid artifact upload session transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'uploaded_quarantined' AND (
    NEW.object_etag IS NULL OR NEW.uploaded_size_bytes IS DISTINCT FROM OLD.expected_size_bytes
    OR NEW.completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag and completion time'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_immutable();

CREATE OR REPLACE FUNCTION marketplace.guard_android_app_version_insert()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    JOIN marketplace.developers d ON d.id = a.developer_id
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE a.id = NEW.app_id AND a.status IN ('draft','published')
      AND d.status = 'active' AND d.verification_status = 'verified'
      AND m.canonical_user_id = NEW.created_by_canonical_user_id
      AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'app version creator must be an authorized active publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_versions_android_intake_guard
  BEFORE INSERT ON marketplace.app_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_android_app_version_insert();

ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1','artifact.upload.quarantined.v1'
  ));

-- Developer Worker may create Android version metadata and manage only its own
-- upload session lifecycle. It receives no app_artifacts or distribution grants.
GRANT SELECT, INSERT ON marketplace.app_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, uploaded_size_bytes, completed_at, updated_at)
  ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
),
  CONSTRAINT app_artifact_upload_sessions_part_size_check CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check CHECK (
    expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
    AND expected_part_count BETWEEN 1 AND 256
  ),
  CONSTRAINT app_artifact_upload_sessions_status_check CHECK (
    status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')
  ),
  CONSTRAINT app_artifact_upload_sessions_completion_check CHECK (
    (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
      AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
    OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
  )
);

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
  v_app_id uuid;
  v_app_developer_id uuid;
  v_version_status varchar(20);
BEGIN
  IF NEW.status <> 'uploading' OR NEW.object_etag IS NOT NULL
     OR NEW.uploaded_size_bytes IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'new artifact upload sessions must start uploading without completion evidence'
      USING ERRCODE = '23514';
  END IF;

  SELECT v.platform, v.app_id, a.developer_id, v.status
    INTO v_platform, v_app_id, v_app_developer_id, v_version_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'artifact intake requires a draft Android version belonging to the selected publisher'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM marketplace.developer_memberships m
    WHERE m.developer_id = NEW.developer_id
      AND m.canonical_user_id = NEW.uploaded_by_canonical_user_id
      AND m.status = 'active'
      AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'artifact uploader must be an active authorized publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_initial_state_guard
  BEFORE INSERT ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_initial_state();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_immutable()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at']) THEN
    RAISE EXCEPTION 'artifact upload identity and provenance are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    OLD.status = 'uploading' AND NEW.status IN ('uploaded_quarantined','aborted','expired','rejected')
  ) THEN
    RAISE EXCEPTION 'invalid artifact upload session transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'uploaded_quarantined' AND (
    NEW.object_etag IS NULL OR NEW.uploaded_size_bytes IS DISTINCT FROM OLD.expected_size_bytes
    OR NEW.completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag and completion time'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_immutable();

CREATE OR REPLACE FUNCTION marketplace.guard_android_app_version_insert()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE a.id = NEW.app_id AND a.status IN ('draft','published')
      AND m.canonical_user_id = NEW.created_by_canonical_user_id
      AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'app version creator must be an authorized active publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_versions_android_intake_guard
  BEFORE INSERT ON marketplace.app_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_android_app_version_insert();

ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1','artifact.upload.quarantined.v1'
  ));

-- Developer Worker may create Android version metadata and manage only its own
-- upload session lifecycle. It receives no app_artifacts or distribution grants.
GRANT SELECT, INSERT ON marketplace.app_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, uploaded_size_bytes, completed_at, updated_at)
  ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
 AND original_file_name !~ '[[:cntrl:]/\\]'),
  CONSTRAINT app_artifact_upload_sessions_size_check CHECK (expected_size_bytes BETWEEN 1 AND 2147483648),
  CONSTRAINT app_artifact_upload_sessions_hash_check CHECK (claimed_sha256 IS NULL OR claimed_sha256 ~ '^[a-f0-9]{64}
  CONSTRAINT app_artifact_upload_sessions_part_size_check CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check CHECK (
    expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
    AND expected_part_count BETWEEN 1 AND 256
  ),
  CONSTRAINT app_artifact_upload_sessions_status_check CHECK (
    status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')
  ),
  CONSTRAINT app_artifact_upload_sessions_completion_check CHECK (
    (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
      AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
    OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
  )
);

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
  v_app_id uuid;
  v_app_developer_id uuid;
  v_developer_status varchar(24);
  v_verification_status varchar(24);
  v_version_status varchar(20);
BEGIN
  IF NEW.status <> 'uploading' OR NEW.object_etag IS NOT NULL
     OR NEW.uploaded_size_bytes IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'new artifact upload sessions must start uploading without completion evidence'
      USING ERRCODE = '23514';
  END IF;

  SELECT v.platform, v.app_id, a.developer_id, v.status, d.status, d.verification_status
    INTO v_platform, v_app_id, v_app_developer_id, v_version_status, v_developer_status, v_verification_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    JOIN marketplace.developers d ON d.id = a.developer_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft'
     OR v_developer_status IS DISTINCT FROM 'active'
     OR v_verification_status IS DISTINCT FROM 'verified' THEN
    RAISE EXCEPTION 'artifact intake requires a draft Android version belonging to the selected publisher'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM marketplace.developer_memberships m
    WHERE m.developer_id = NEW.developer_id
      AND m.canonical_user_id = NEW.uploaded_by_canonical_user_id
      AND m.status = 'active'
      AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'artifact uploader must be an active authorized publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_initial_state_guard
  BEFORE INSERT ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_initial_state();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_immutable()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at']) THEN
    RAISE EXCEPTION 'artifact upload identity and provenance are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    OLD.status = 'uploading' AND NEW.status IN ('uploaded_quarantined','aborted','expired','rejected')
  ) THEN
    RAISE EXCEPTION 'invalid artifact upload session transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'uploaded_quarantined' AND (
    NEW.object_etag IS NULL OR NEW.uploaded_size_bytes IS DISTINCT FROM OLD.expected_size_bytes
    OR NEW.completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag and completion time'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_immutable();

CREATE OR REPLACE FUNCTION marketplace.guard_android_app_version_insert()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    JOIN marketplace.developers d ON d.id = a.developer_id
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE a.id = NEW.app_id AND a.status IN ('draft','published')
      AND d.status = 'active' AND d.verification_status = 'verified'
      AND m.canonical_user_id = NEW.created_by_canonical_user_id
      AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'app version creator must be an authorized active publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_versions_android_intake_guard
  BEFORE INSERT ON marketplace.app_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_android_app_version_insert();

ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1','artifact.upload.quarantined.v1'
  ));

-- Developer Worker may create Android version metadata and manage only its own
-- upload session lifecycle. It receives no app_artifacts or distribution grants.
GRANT SELECT, INSERT ON marketplace.app_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, uploaded_size_bytes, completed_at, updated_at)
  ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
),
  CONSTRAINT app_artifact_upload_sessions_part_size_check CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check CHECK (
    expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
    AND expected_part_count BETWEEN 1 AND 256
  ),
  CONSTRAINT app_artifact_upload_sessions_status_check CHECK (
    status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')
  ),
  CONSTRAINT app_artifact_upload_sessions_completion_check CHECK (
    (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
      AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
    OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
  )
);

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
  v_app_id uuid;
  v_app_developer_id uuid;
  v_version_status varchar(20);
BEGIN
  IF NEW.status <> 'uploading' OR NEW.object_etag IS NOT NULL
     OR NEW.uploaded_size_bytes IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'new artifact upload sessions must start uploading without completion evidence'
      USING ERRCODE = '23514';
  END IF;

  SELECT v.platform, v.app_id, a.developer_id, v.status
    INTO v_platform, v_app_id, v_app_developer_id, v_version_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'artifact intake requires a draft Android version belonging to the selected publisher'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM marketplace.developer_memberships m
    WHERE m.developer_id = NEW.developer_id
      AND m.canonical_user_id = NEW.uploaded_by_canonical_user_id
      AND m.status = 'active'
      AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'artifact uploader must be an active authorized publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_initial_state_guard
  BEFORE INSERT ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_initial_state();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_immutable()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at']) THEN
    RAISE EXCEPTION 'artifact upload identity and provenance are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    OLD.status = 'uploading' AND NEW.status IN ('uploaded_quarantined','aborted','expired','rejected')
  ) THEN
    RAISE EXCEPTION 'invalid artifact upload session transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'uploaded_quarantined' AND (
    NEW.object_etag IS NULL OR NEW.uploaded_size_bytes IS DISTINCT FROM OLD.expected_size_bytes
    OR NEW.completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag and completion time'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_immutable();

CREATE OR REPLACE FUNCTION marketplace.guard_android_app_version_insert()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE a.id = NEW.app_id AND a.status IN ('draft','published')
      AND m.canonical_user_id = NEW.created_by_canonical_user_id
      AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'app version creator must be an authorized active publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_versions_android_intake_guard
  BEFORE INSERT ON marketplace.app_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_android_app_version_insert();

ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1','artifact.upload.quarantined.v1'
  ));

-- Developer Worker may create Android version metadata and manage only its own
-- upload session lifecycle. It receives no app_artifacts or distribution grants.
GRANT SELECT, INSERT ON marketplace.app_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, uploaded_size_bytes, completed_at, updated_at)
  ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
 AND original_file_name !~ '[[:cntrl:]/\\\\]'),
  CONSTRAINT app_artifact_upload_sessions_size_check CHECK (expected_size_bytes BETWEEN 1 AND 2147483648),
  CONSTRAINT app_artifact_upload_sessions_hash_check CHECK (claimed_sha256 IS NULL OR claimed_sha256 ~ '^[a-f0-9]{64}
  CONSTRAINT app_artifact_upload_sessions_part_size_check CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check CHECK (
    expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
    AND expected_part_count BETWEEN 1 AND 256
  ),
  CONSTRAINT app_artifact_upload_sessions_status_check CHECK (
    status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')
  ),
  CONSTRAINT app_artifact_upload_sessions_completion_check CHECK (
    (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
      AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
    OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
  )
);

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
  v_app_id uuid;
  v_app_developer_id uuid;
  v_developer_status varchar(24);
  v_verification_status varchar(24);
  v_version_status varchar(20);
BEGIN
  IF NEW.status <> 'uploading' OR NEW.object_etag IS NOT NULL
     OR NEW.uploaded_size_bytes IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'new artifact upload sessions must start uploading without completion evidence'
      USING ERRCODE = '23514';
  END IF;

  SELECT v.platform, v.app_id, a.developer_id, v.status, d.status, d.verification_status
    INTO v_platform, v_app_id, v_app_developer_id, v_version_status, v_developer_status, v_verification_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    JOIN marketplace.developers d ON d.id = a.developer_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft'
     OR v_developer_status IS DISTINCT FROM 'active'
     OR v_verification_status IS DISTINCT FROM 'verified' THEN
    RAISE EXCEPTION 'artifact intake requires a draft Android version belonging to the selected publisher'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM marketplace.developer_memberships m
    WHERE m.developer_id = NEW.developer_id
      AND m.canonical_user_id = NEW.uploaded_by_canonical_user_id
      AND m.status = 'active'
      AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'artifact uploader must be an active authorized publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_initial_state_guard
  BEFORE INSERT ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_initial_state();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_immutable()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at']) THEN
    RAISE EXCEPTION 'artifact upload identity and provenance are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    OLD.status = 'uploading' AND NEW.status IN ('uploaded_quarantined','aborted','expired','rejected')
  ) THEN
    RAISE EXCEPTION 'invalid artifact upload session transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'uploaded_quarantined' AND (
    NEW.object_etag IS NULL OR NEW.uploaded_size_bytes IS DISTINCT FROM OLD.expected_size_bytes
    OR NEW.completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag and completion time'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_immutable();

CREATE OR REPLACE FUNCTION marketplace.guard_android_app_version_insert()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    JOIN marketplace.developers d ON d.id = a.developer_id
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE a.id = NEW.app_id AND a.status IN ('draft','published')
      AND d.status = 'active' AND d.verification_status = 'verified'
      AND m.canonical_user_id = NEW.created_by_canonical_user_id
      AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'app version creator must be an authorized active publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_versions_android_intake_guard
  BEFORE INSERT ON marketplace.app_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_android_app_version_insert();

ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1','artifact.upload.quarantined.v1'
  ));

-- Developer Worker may create Android version metadata and manage only its own
-- upload session lifecycle. It receives no app_artifacts or distribution grants.
GRANT SELECT, INSERT ON marketplace.app_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, uploaded_size_bytes, completed_at, updated_at)
  ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
),
  CONSTRAINT app_artifact_upload_sessions_part_size_check CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check CHECK (
    expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
    AND expected_part_count BETWEEN 1 AND 256
  ),
  CONSTRAINT app_artifact_upload_sessions_status_check CHECK (
    status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')
  ),
  CONSTRAINT app_artifact_upload_sessions_completion_check CHECK (
    (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
      AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
    OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
  )
);

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
  v_app_id uuid;
  v_app_developer_id uuid;
  v_version_status varchar(20);
BEGIN
  IF NEW.status <> 'uploading' OR NEW.object_etag IS NOT NULL
     OR NEW.uploaded_size_bytes IS NOT NULL OR NEW.completed_at IS NOT NULL THEN
    RAISE EXCEPTION 'new artifact upload sessions must start uploading without completion evidence'
      USING ERRCODE = '23514';
  END IF;

  SELECT v.platform, v.app_id, a.developer_id, v.status
    INTO v_platform, v_app_id, v_app_developer_id, v_version_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'artifact intake requires a draft Android version belonging to the selected publisher'
      USING ERRCODE = '23514';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM marketplace.developer_memberships m
    WHERE m.developer_id = NEW.developer_id
      AND m.canonical_user_id = NEW.uploaded_by_canonical_user_id
      AND m.status = 'active'
      AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'artifact uploader must be an active authorized publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_initial_state_guard
  BEFORE INSERT ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_initial_state();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_immutable()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','object_etag','uploaded_size_bytes','completed_at','updated_at']) THEN
    RAISE EXCEPTION 'artifact upload identity and provenance are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    OLD.status = 'uploading' AND NEW.status IN ('uploaded_quarantined','aborted','expired','rejected')
  ) THEN
    RAISE EXCEPTION 'invalid artifact upload session transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'uploaded_quarantined' AND (
    NEW.object_etag IS NULL OR NEW.uploaded_size_bytes IS DISTINCT FROM OLD.expected_size_bytes
    OR NEW.completed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag and completion time'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_sessions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_artifact_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_session_immutable();

CREATE OR REPLACE FUNCTION marketplace.guard_android_app_version_insert()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE a.id = NEW.app_id AND a.status IN ('draft','published')
      AND m.canonical_user_id = NEW.created_by_canonical_user_id
      AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'app version creator must be an authorized active publisher member'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_versions_android_intake_guard
  BEFORE INSERT ON marketplace.app_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_android_app_version_insert();

ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1','artifact.upload.quarantined.v1'
  ));

-- Developer Worker may create Android version metadata and manage only its own
-- upload session lifecycle. It receives no app_artifacts or distribution grants.
GRANT SELECT, INSERT ON marketplace.app_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, uploaded_size_bytes, completed_at, updated_at)
  ON marketplace.app_artifact_upload_sessions TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
