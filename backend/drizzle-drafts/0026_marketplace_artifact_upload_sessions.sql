-- DRAFT ONLY — Globe Play private Android APK artifact intake and quarantine storage.
-- Apply only to disposable PostgreSQL after prerequisites 0022/0023/0024.
-- Never apply to shared Neon without an approved rehearsal. Publisher SHA-256 is untrusted.

-- Android package identity is part of the private artifact intake contract.
-- The preceding marketplace foundation migration does not define this column.
ALTER TABLE marketplace.app_versions
  ADD COLUMN package_identifier varchar(255);
ALTER TABLE marketplace.app_versions
  ADD CONSTRAINT app_versions_package_identifier_check
  CHECK (package_identifier IS NULL OR package_identifier ~ '^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+

CREATE TABLE marketplace.storage_object_versions (
  id uuid PRIMARY KEY,
  storage_provider varchar(16) NOT NULL DEFAULT 'r2',
  bucket_name varchar(128) NOT NULL,
  object_key text NOT NULL,
  expected_size_bytes bigint NOT NULL,
  size_bytes bigint,
  content_type varchar(120) NOT NULL,
  object_etag varchar(255),
  sha256 varchar(64),
  status varchar(24) NOT NULL DEFAULT 'uploading',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  CONSTRAINT storage_object_versions_bucket_key_uidx UNIQUE (bucket_name, object_key),
  CONSTRAINT storage_object_versions_provider_check CHECK (storage_provider = 'r2'),
  CONSTRAINT storage_object_versions_bucket_check CHECK (length(btrim(bucket_name)) BETWEEN 3 AND 128),
  CONSTRAINT storage_object_versions_key_check CHECK (object_key LIKE 'quarantine/%' OR object_key LIKE 'approved/%'),
  CONSTRAINT storage_object_versions_expected_size_check CHECK (expected_size_bytes BETWEEN 1 AND 2147483648),
  CONSTRAINT storage_object_versions_size_check CHECK (size_bytes IS NULL OR size_bytes = expected_size_bytes),
  CONSTRAINT storage_object_versions_content_type_check CHECK (content_type = 'application/vnd.android.package-archive'),
  CONSTRAINT storage_object_versions_etag_check CHECK (object_etag IS NULL OR length(btrim(object_etag)) BETWEEN 1 AND 255),
  CONSTRAINT storage_object_versions_sha_check CHECK (sha256 IS NULL OR (length(sha256) = 64 AND sha256 !~ '[^a-f0-9]')),
  CONSTRAINT storage_object_versions_status_check CHECK (status IN ('uploading','quarantined','approved','rejected','aborted','expired','deleted')),
  CONSTRAINT storage_object_versions_verified_check CHECK (
    (status = 'approved' AND size_bytes = expected_size_bytes AND object_etag IS NOT NULL
      AND sha256 IS NOT NULL AND verified_at IS NOT NULL)
    OR (status <> 'approved' AND verified_at IS NULL)
  )
);
CREATE INDEX storage_object_versions_status_idx
  ON marketplace.storage_object_versions(status, created_at DESC);

CREATE OR REPLACE FUNCTION marketplace.guard_storage_object_version()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'storage object version history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF current_user IN ('brightglobe_play_developer_app','postgres') THEN
      IF NEW.status <> 'uploading' OR NEW.size_bytes IS NOT NULL OR NEW.object_etag IS NOT NULL
         OR NEW.sha256 IS NOT NULL OR NEW.verified_at IS NOT NULL
         OR NEW.object_key NOT LIKE 'quarantine/%' THEN
        RAISE EXCEPTION 'developer Worker may create only unverified quarantine object versions'
          USING ERRCODE = '23514';
      END IF;
    ELSIF current_user IN ('brightglobe_play_scanner','postgres') THEN
      IF NEW.status <> 'approved' OR NEW.size_bytes IS DISTINCT FROM NEW.expected_size_bytes
         OR NEW.object_etag IS NULL OR NEW.sha256 IS NULL OR NEW.verified_at IS NULL
         OR NEW.object_key NOT LIKE 'approved/%' THEN
        RAISE EXCEPTION 'scanner may create only fully verified approved object versions'
          USING ERRCODE = '23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'storage object versions require an authorized service role'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','size_bytes','object_etag','sha256','updated_at','verified_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','size_bytes','object_etag','sha256','updated_at','verified_at']) THEN
    RAISE EXCEPTION 'storage object version identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'uploading' AND NEW.status IN ('quarantined','aborted','expired','rejected'))
    OR (OLD.status = 'quarantined' AND NEW.status IN ('rejected','deleted'))
    OR (OLD.status = 'approved' AND NEW.status IN ('deleted'))
  ) THEN
    RAISE EXCEPTION 'invalid storage object version transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'quarantined' AND (
    NEW.size_bytes IS DISTINCT FROM OLD.expected_size_bytes OR NEW.object_etag IS NULL
    OR NEW.sha256 IS NOT NULL OR NEW.verified_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'quarantine object requires matching size and ETag but no trusted digest'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> 'approved' AND (NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.verified_at IS DISTINCT FROM OLD.verified_at) THEN
    RAISE EXCEPTION 'only the scanner may set verified digest metadata' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER storage_object_versions_guard
  BEFORE INSERT OR UPDATE OR DELETE ON marketplace.storage_object_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_storage_object_version();

CREATE TABLE marketplace.app_artifact_upload_sessions (
  id uuid PRIMARY KEY,
  app_version_id uuid NOT NULL REFERENCES marketplace.app_versions(id) ON DELETE RESTRICT,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  uploaded_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL,
  object_key text NOT NULL,
  r2_upload_id text NOT NULL,
  storage_object_version_id uuid NOT NULL REFERENCES marketplace.storage_object_versions(id) ON DELETE RESTRICT,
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
  CONSTRAINT app_artifact_upload_sessions_idempotency_uidx UNIQUE (
    developer_id, app_version_id, uploaded_by_canonical_user_id, idempotency_key
  ),
  CONSTRAINT app_artifact_upload_sessions_object_version_uidx UNIQUE (storage_object_version_id),
  CONSTRAINT app_artifact_upload_sessions_mime_check
    CHECK (declared_mime = 'application/vnd.android.package-archive'),
  CONSTRAINT app_artifact_upload_sessions_idempotency_check
    CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT app_artifact_upload_sessions_object_key_check
    CHECK (object_key LIKE 'quarantine/%'),
  CONSTRAINT app_artifact_upload_sessions_r2_upload_id_check
    CHECK (length(btrim(r2_upload_id)) > 0),
  CONSTRAINT app_artifact_upload_sessions_size_check
    CHECK (expected_size_bytes BETWEEN 1 AND 2147483648),
  CONSTRAINT app_artifact_upload_sessions_hash_check
    CHECK (claimed_sha256 IS NULL OR (length(claimed_sha256) = 64 AND claimed_sha256 !~ '[^a-f0-9]')),
  CONSTRAINT app_artifact_upload_sessions_part_size_check
    CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check
    CHECK (
      expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
      AND expected_part_count BETWEEN 1 AND 256
    ),
  CONSTRAINT app_artifact_upload_sessions_status_check
    CHECK (status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')),
  CONSTRAINT app_artifact_upload_sessions_completion_check
    CHECK (
      (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
        AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
      OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
    )
);

-- Link trusted artifact records back to the private intake session that produced them.
-- Upload completion itself never creates this row; the trusted scanner/approval workflow does.
ALTER TABLE marketplace.app_artifacts
  ADD COLUMN upload_session_id uuid
  REFERENCES marketplace.app_artifact_upload_sessions(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX app_artifacts_upload_session_uidx
  ON marketplace.app_artifacts(upload_session_id)
  WHERE upload_session_id IS NOT NULL;

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);


CREATE TABLE marketplace.app_artifact_upload_parts (
  upload_session_id uuid NOT NULL REFERENCES marketplace.app_artifact_upload_sessions(id) ON DELETE RESTRICT,
  part_number integer NOT NULL,
  uploaded_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  etag varchar(255) NOT NULL,
  size_bytes integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_artifact_upload_parts_pk PRIMARY KEY (upload_session_id, part_number),
  CONSTRAINT app_artifact_upload_parts_number_check CHECK (part_number BETWEEN 1 AND 256),
  CONSTRAINT app_artifact_upload_parts_etag_check CHECK (length(btrim(etag)) BETWEEN 1 AND 255),
  CONSTRAINT app_artifact_upload_parts_size_check CHECK (size_bytes BETWEEN 1 AND 8388608)
);
CREATE INDEX app_artifact_upload_parts_uploader_idx
  ON marketplace.app_artifact_upload_parts(uploaded_by_canonical_user_id, created_at DESC);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_part()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_expected_size bigint;
  v_expected_count integer;
  v_part_size integer;
  v_uploader_id uuid;
  v_status varchar(24);
  v_expires_at timestamptz;
  v_expected_part_size integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload part receipts cannot be deleted' USING ERRCODE = '23514';
  END IF;
  SELECT expected_size_bytes, expected_part_count, part_size_bytes,
         uploaded_by_canonical_user_id, status, expires_at
    INTO v_expected_size, v_expected_count, v_part_size, v_uploader_id, v_status, v_expires_at
    FROM marketplace.app_artifact_upload_sessions
    WHERE id = NEW.upload_session_id
    FOR UPDATE;
  IF NOT FOUND OR v_status <> 'uploading' OR v_expires_at <= now()
     OR v_uploader_id IS DISTINCT FROM NEW.uploaded_by_canonical_user_id
     OR NEW.part_number > v_expected_count THEN
    RAISE EXCEPTION 'part receipt is not valid for this active upload session'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.part_number < v_expected_count THEN
    v_expected_part_size := v_part_size;
  ELSE
    v_expected_part_size := (v_expected_size - (v_part_size::bigint * (v_expected_count - 1)))::integer;
  END IF;
  IF NEW.size_bytes <> v_expected_part_size THEN
    RAISE EXCEPTION 'uploaded part size does not match the upload session'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW.upload_session_id IS DISTINCT FROM OLD.upload_session_id
    OR NEW.part_number IS DISTINCT FROM OLD.part_number
    OR NEW.uploaded_by_canonical_user_id IS DISTINCT FROM OLD.uploaded_by_canonical_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'artifact part identity is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_parts_guard
  BEFORE INSERT OR UPDATE OR DELETE ON marketplace.app_artifact_upload_parts
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_part();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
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

  SELECT v.platform, a.developer_id, d.status, d.verification_status, v.status
    INTO v_platform, v_app_developer_id, v_developer_status, v_verification_status, v_version_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    JOIN marketplace.developers d ON d.id = a.developer_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft'
     OR v_developer_status IS DISTINCT FROM 'active'
     OR v_verification_status IS DISTINCT FROM 'verified' THEN
    RAISE EXCEPTION 'artifact intake requires a verified publisher and its draft Android version'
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
    OR (SELECT count(*) FROM marketplace.app_artifact_upload_parts p WHERE p.upload_session_id = OLD.id) <> OLD.expected_part_count
    OR (SELECT coalesce(sum(p.size_bytes), 0) FROM marketplace.app_artifact_upload_parts p WHERE p.upload_session_id = OLD.id) <> OLD.expected_size_bytes
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag, completion time and all recorded parts'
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
DECLARE
  v_existing_package_identifier varchar(255);
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NEW.package_identifier IS NULL THEN
    RAISE EXCEPTION 'Android app versions require a package identifier' USING ERRCODE = '23514';
  END IF;
  SELECT package_identifier INTO v_existing_package_identifier
  FROM marketplace.app_versions
  WHERE app_id = NEW.app_id AND platform = 'android'
    AND package_identifier IS NOT NULL
  ORDER BY created_at ASC
  LIMIT 1;
  IF FOUND AND v_existing_package_identifier IS DISTINCT FROM NEW.package_identifier THEN
    RAISE EXCEPTION 'Android package identifier cannot change across versions' USING ERRCODE = '23514';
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
    RAISE EXCEPTION 'app version creator must be a verified active publisher member'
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
GRANT SELECT, INSERT ON marketplace.storage_object_versions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, size_bytes, updated_at)
  ON marketplace.storage_object_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_parts TO brightglobe_play_developer_app;
GRANT UPDATE (etag, size_bytes, updated_at)
  ON marketplace.app_artifact_upload_parts TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
);



CREATE TABLE marketplace.storage_object_versions (
  id uuid PRIMARY KEY,
  storage_provider varchar(16) NOT NULL DEFAULT 'r2',
  bucket_name varchar(128) NOT NULL,
  object_key text NOT NULL,
  expected_size_bytes bigint NOT NULL,
  size_bytes bigint,
  content_type varchar(120) NOT NULL,
  object_etag varchar(255),
  sha256 varchar(64),
  status varchar(24) NOT NULL DEFAULT 'uploading',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  CONSTRAINT storage_object_versions_bucket_key_uidx UNIQUE (bucket_name, object_key),
  CONSTRAINT storage_object_versions_provider_check CHECK (storage_provider = 'r2'),
  CONSTRAINT storage_object_versions_bucket_check CHECK (length(btrim(bucket_name)) BETWEEN 3 AND 128),
  CONSTRAINT storage_object_versions_key_check CHECK (object_key LIKE 'quarantine/%' OR object_key LIKE 'approved/%'),
  CONSTRAINT storage_object_versions_expected_size_check CHECK (expected_size_bytes BETWEEN 1 AND 2147483648),
  CONSTRAINT storage_object_versions_size_check CHECK (size_bytes IS NULL OR size_bytes = expected_size_bytes),
  CONSTRAINT storage_object_versions_content_type_check CHECK (content_type = 'application/vnd.android.package-archive'),
  CONSTRAINT storage_object_versions_etag_check CHECK (object_etag IS NULL OR length(btrim(object_etag)) BETWEEN 1 AND 255),
  CONSTRAINT storage_object_versions_sha_check CHECK (sha256 IS NULL OR (length(sha256) = 64 AND sha256 !~ '[^a-f0-9]')),
  CONSTRAINT storage_object_versions_status_check CHECK (status IN ('uploading','quarantined','approved','rejected','aborted','expired','deleted')),
  CONSTRAINT storage_object_versions_verified_check CHECK (
    (status = 'approved' AND size_bytes = expected_size_bytes AND object_etag IS NOT NULL
      AND sha256 IS NOT NULL AND verified_at IS NOT NULL)
    OR (status <> 'approved' AND verified_at IS NULL)
  )
);
CREATE INDEX storage_object_versions_status_idx
  ON marketplace.storage_object_versions(status, created_at DESC);

CREATE OR REPLACE FUNCTION marketplace.guard_storage_object_version()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'storage object version history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF current_user IN ('brightglobe_play_developer_app','postgres') THEN
      IF NEW.status <> 'uploading' OR NEW.size_bytes IS NOT NULL OR NEW.object_etag IS NOT NULL
         OR NEW.sha256 IS NOT NULL OR NEW.verified_at IS NOT NULL
         OR NEW.object_key NOT LIKE 'quarantine/%' THEN
        RAISE EXCEPTION 'developer Worker may create only unverified quarantine object versions'
          USING ERRCODE = '23514';
      END IF;
    ELSIF current_user IN ('brightglobe_play_scanner','postgres') THEN
      IF NEW.status <> 'approved' OR NEW.size_bytes IS DISTINCT FROM NEW.expected_size_bytes
         OR NEW.object_etag IS NULL OR NEW.sha256 IS NULL OR NEW.verified_at IS NULL
         OR NEW.object_key NOT LIKE 'approved/%' THEN
        RAISE EXCEPTION 'scanner may create only fully verified approved object versions'
          USING ERRCODE = '23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'storage object versions require an authorized service role'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','size_bytes','object_etag','sha256','updated_at','verified_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','size_bytes','object_etag','sha256','updated_at','verified_at']) THEN
    RAISE EXCEPTION 'storage object version identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'uploading' AND NEW.status IN ('quarantined','aborted','expired','rejected'))
    OR (OLD.status = 'quarantined' AND NEW.status IN ('rejected','deleted'))
    OR (OLD.status = 'approved' AND NEW.status IN ('deleted'))
  ) THEN
    RAISE EXCEPTION 'invalid storage object version transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'quarantined' AND (
    NEW.size_bytes IS DISTINCT FROM OLD.expected_size_bytes OR NEW.object_etag IS NULL
    OR NEW.sha256 IS NOT NULL OR NEW.verified_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'quarantine object requires matching size and ETag but no trusted digest'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> 'approved' AND (NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.verified_at IS DISTINCT FROM OLD.verified_at) THEN
    RAISE EXCEPTION 'only the scanner may set verified digest metadata' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER storage_object_versions_guard
  BEFORE INSERT OR UPDATE OR DELETE ON marketplace.storage_object_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_storage_object_version();

CREATE TABLE marketplace.app_artifact_upload_sessions (
  id uuid PRIMARY KEY,
  app_version_id uuid NOT NULL REFERENCES marketplace.app_versions(id) ON DELETE RESTRICT,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  uploaded_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL,
  object_key text NOT NULL,
  r2_upload_id text NOT NULL,
  storage_object_version_id uuid NOT NULL REFERENCES marketplace.storage_object_versions(id) ON DELETE RESTRICT,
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
  CONSTRAINT app_artifact_upload_sessions_idempotency_uidx UNIQUE (
    developer_id, app_version_id, uploaded_by_canonical_user_id, idempotency_key
  ),
  CONSTRAINT app_artifact_upload_sessions_object_version_uidx UNIQUE (storage_object_version_id),
  CONSTRAINT app_artifact_upload_sessions_mime_check
    CHECK (declared_mime = 'application/vnd.android.package-archive'),
  CONSTRAINT app_artifact_upload_sessions_idempotency_check
    CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT app_artifact_upload_sessions_object_key_check
    CHECK (object_key LIKE 'quarantine/%'),
  CONSTRAINT app_artifact_upload_sessions_r2_upload_id_check
    CHECK (length(btrim(r2_upload_id)) > 0),
  CONSTRAINT app_artifact_upload_sessions_size_check
    CHECK (expected_size_bytes BETWEEN 1 AND 2147483648),
  CONSTRAINT app_artifact_upload_sessions_hash_check
    CHECK (claimed_sha256 IS NULL OR (length(claimed_sha256) = 64 AND claimed_sha256 !~ '[^a-f0-9]')),
  CONSTRAINT app_artifact_upload_sessions_part_size_check
    CHECK (part_size_bytes = 8388608),
  CONSTRAINT app_artifact_upload_sessions_part_count_check
    CHECK (
      expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer
      AND expected_part_count BETWEEN 1 AND 256
    ),
  CONSTRAINT app_artifact_upload_sessions_status_check
    CHECK (status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')),
  CONSTRAINT app_artifact_upload_sessions_completion_check
    CHECK (
      (status = 'uploaded_quarantined' AND object_etag IS NOT NULL
        AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL)
      OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)
    )
);

-- Link trusted artifact records back to the private intake session that produced them.
-- Upload completion itself never creates this row; the trusted scanner/approval workflow does.
ALTER TABLE marketplace.app_artifacts
  ADD COLUMN upload_session_id uuid
  REFERENCES marketplace.app_artifact_upload_sessions(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX app_artifacts_upload_session_uidx
  ON marketplace.app_artifacts(upload_session_id)
  WHERE upload_session_id IS NOT NULL;

CREATE INDEX app_artifact_upload_sessions_version_status_idx
  ON marketplace.app_artifact_upload_sessions(app_version_id, status, created_at DESC);
CREATE INDEX app_artifact_upload_sessions_uploader_status_idx
  ON marketplace.app_artifact_upload_sessions(uploaded_by_canonical_user_id, status, expires_at);


CREATE TABLE marketplace.app_artifact_upload_parts (
  upload_session_id uuid NOT NULL REFERENCES marketplace.app_artifact_upload_sessions(id) ON DELETE RESTRICT,
  part_number integer NOT NULL,
  uploaded_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  etag varchar(255) NOT NULL,
  size_bytes integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_artifact_upload_parts_pk PRIMARY KEY (upload_session_id, part_number),
  CONSTRAINT app_artifact_upload_parts_number_check CHECK (part_number BETWEEN 1 AND 256),
  CONSTRAINT app_artifact_upload_parts_etag_check CHECK (length(btrim(etag)) BETWEEN 1 AND 255),
  CONSTRAINT app_artifact_upload_parts_size_check CHECK (size_bytes BETWEEN 1 AND 8388608)
);
CREATE INDEX app_artifact_upload_parts_uploader_idx
  ON marketplace.app_artifact_upload_parts(uploaded_by_canonical_user_id, created_at DESC);

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_part()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_expected_size bigint;
  v_expected_count integer;
  v_part_size integer;
  v_uploader_id uuid;
  v_status varchar(24);
  v_expires_at timestamptz;
  v_expected_part_size integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'artifact upload part receipts cannot be deleted' USING ERRCODE = '23514';
  END IF;
  SELECT expected_size_bytes, expected_part_count, part_size_bytes,
         uploaded_by_canonical_user_id, status, expires_at
    INTO v_expected_size, v_expected_count, v_part_size, v_uploader_id, v_status, v_expires_at
    FROM marketplace.app_artifact_upload_sessions
    WHERE id = NEW.upload_session_id
    FOR UPDATE;
  IF NOT FOUND OR v_status <> 'uploading' OR v_expires_at <= now()
     OR v_uploader_id IS DISTINCT FROM NEW.uploaded_by_canonical_user_id
     OR NEW.part_number > v_expected_count THEN
    RAISE EXCEPTION 'part receipt is not valid for this active upload session'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.part_number < v_expected_count THEN
    v_expected_part_size := v_part_size;
  ELSE
    v_expected_part_size := (v_expected_size - (v_part_size::bigint * (v_expected_count - 1)))::integer;
  END IF;
  IF NEW.size_bytes <> v_expected_part_size THEN
    RAISE EXCEPTION 'uploaded part size does not match the upload session'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW.upload_session_id IS DISTINCT FROM OLD.upload_session_id
    OR NEW.part_number IS DISTINCT FROM OLD.part_number
    OR NEW.uploaded_by_canonical_user_id IS DISTINCT FROM OLD.uploaded_by_canonical_user_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'artifact part identity is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER app_artifact_upload_parts_guard
  BEFORE INSERT OR UPDATE OR DELETE ON marketplace.app_artifact_upload_parts
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_artifact_upload_part();

CREATE OR REPLACE FUNCTION marketplace.guard_artifact_upload_session_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_platform varchar(24);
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

  SELECT v.platform, a.developer_id, d.status, d.verification_status, v.status
    INTO v_platform, v_app_developer_id, v_developer_status, v_verification_status, v_version_status
    FROM marketplace.app_versions v
    JOIN marketplace.apps a ON a.id = v.app_id
    JOIN marketplace.developers d ON d.id = a.developer_id
    WHERE v.id = NEW.app_version_id;

  IF NOT FOUND OR v_platform IS DISTINCT FROM 'android'
     OR v_app_developer_id IS DISTINCT FROM NEW.developer_id
     OR v_version_status IS DISTINCT FROM 'draft'
     OR v_developer_status IS DISTINCT FROM 'active'
     OR v_verification_status IS DISTINCT FROM 'verified' THEN
    RAISE EXCEPTION 'artifact intake requires a verified publisher and its draft Android version'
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
    OR (SELECT count(*) FROM marketplace.app_artifact_upload_parts p WHERE p.upload_session_id = OLD.id) <> OLD.expected_part_count
    OR (SELECT coalesce(sum(p.size_bytes), 0) FROM marketplace.app_artifact_upload_parts p WHERE p.upload_session_id = OLD.id) <> OLD.expected_size_bytes
  ) THEN
    RAISE EXCEPTION 'quarantined upload requires matching object size, ETag, completion time and all recorded parts'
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
DECLARE
  v_existing_package_identifier varchar(255);
BEGIN
  IF NEW.platform <> 'android' OR NEW.status <> 'draft' THEN
    RAISE EXCEPTION 'V1 hosted APK intake only creates draft Android versions' USING ERRCODE = '23514';
  END IF;
  IF NEW.package_identifier IS NULL THEN
    RAISE EXCEPTION 'Android app versions require a package identifier' USING ERRCODE = '23514';
  END IF;
  SELECT package_identifier INTO v_existing_package_identifier
  FROM marketplace.app_versions
  WHERE app_id = NEW.app_id AND platform = 'android'
    AND package_identifier IS NOT NULL
  ORDER BY created_at ASC
  LIMIT 1;
  IF FOUND AND v_existing_package_identifier IS DISTINCT FROM NEW.package_identifier THEN
    RAISE EXCEPTION 'Android package identifier cannot change across versions' USING ERRCODE = '23514';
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
    RAISE EXCEPTION 'app version creator must be a verified active publisher member'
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
GRANT SELECT, INSERT ON marketplace.storage_object_versions TO brightglobe_play_developer_app;
GRANT UPDATE (status, object_etag, size_bytes, updated_at)
  ON marketplace.storage_object_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.app_artifact_upload_parts TO brightglobe_play_developer_app;
GRANT UPDATE (etag, size_bytes, updated_at)
  ON marketplace.app_artifact_upload_parts TO brightglobe_play_developer_app;
GRANT INSERT ON marketplace.audit_events, marketplace.domain_outbox
  TO brightglobe_play_developer_app;

-- No grants are added for marketplace.app_artifacts or distribution_sources.
