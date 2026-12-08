-- DRAFT ONLY — Globe Play V1 Listing media object/version foundation.
-- Design draft; do not promote or execute against Neon without a reviewed
-- migration plan, disposable-Postgres rehearsal, grants review and approval.
-- Prerequisites: 0022 source schema, 0023 role grants, 0024 listing submissions.
-- Deliberately separate from storage_object_versions: that table is APK-only.

CREATE TABLE marketplace.listing_media_object_versions (
  id uuid PRIMARY KEY,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  uploaded_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  storage_provider varchar(16) NOT NULL DEFAULT 'r2',
  bucket_name varchar(128) NOT NULL,
  object_key text NOT NULL,
  object_version_token varchar(255),
  declared_mime varchar(120) NOT NULL,
  detected_mime varchar(120),
  expected_size_bytes bigint NOT NULL,
  size_bytes bigint,
  object_etag varchar(255),
  sha256 varchar(64),
  status varchar(24) NOT NULL DEFAULT 'uploading',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  CONSTRAINT listing_media_object_versions_bucket_key_uidx UNIQUE(bucket_name, object_key),
  CONSTRAINT listing_media_object_versions_id_developer_uidx UNIQUE(id, developer_id),
  CONSTRAINT listing_media_object_versions_provider_check CHECK(storage_provider = 'r2'),
  CONSTRAINT listing_media_object_versions_bucket_check CHECK(length(btrim(bucket_name)) BETWEEN 3 AND 128),
  CONSTRAINT listing_media_object_versions_key_check CHECK(object_key LIKE 'quarantine/listing-media/%' OR object_key LIKE 'approved/listing-media/%'),
  CONSTRAINT listing_media_object_versions_mime_check CHECK(declared_mime IN ('image/jpeg','image/png','image/webp','image/avif','video/mp4','video/webm')),
  CONSTRAINT listing_media_object_versions_detected_mime_check CHECK(detected_mime IS NULL OR detected_mime IN ('image/jpeg','image/png','image/webp','image/avif','video/mp4','video/webm')),
  CONSTRAINT listing_media_object_versions_size_check CHECK(expected_size_bytes BETWEEN 1 AND 524288000 AND (size_bytes IS NULL OR size_bytes = expected_size_bytes)),
  CONSTRAINT listing_media_object_versions_hash_check CHECK(sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT listing_media_object_versions_status_check CHECK(status IN ('uploading','quarantined','clean','rejected','aborted','expired','deleted')),
  CONSTRAINT listing_media_object_versions_verified_check CHECK((status = 'clean' AND size_bytes = expected_size_bytes AND object_etag IS NOT NULL AND detected_mime IS NOT NULL AND sha256 IS NOT NULL AND verified_at IS NOT NULL) OR (status <> 'clean' AND verified_at IS NULL))
);
CREATE INDEX listing_media_object_versions_developer_status_idx
  ON marketplace.listing_media_object_versions(developer_id, status, created_at DESC);

CREATE TABLE marketplace.listing_media_upload_sessions (
  id uuid PRIMARY KEY,
  object_version_id uuid NOT NULL REFERENCES marketplace.listing_media_object_versions(id) ON DELETE RESTRICT,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  uploaded_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL,
  r2_upload_id text,
  expected_size_bytes bigint NOT NULL,
  part_size_bytes integer NOT NULL DEFAULT 8388608,
  expected_part_count integer NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'uploading',
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_media_upload_sessions_object_version_id_uidx UNIQUE(object_version_id),
  CONSTRAINT listing_media_upload_sessions_idempotency_uidx UNIQUE(developer_id, uploaded_by_canonical_user_id, idempotency_key),
  CONSTRAINT listing_media_upload_sessions_key_check CHECK(length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT listing_media_upload_sessions_r2_upload_id_check CHECK(r2_upload_id IS NOT NULL AND length(btrim(r2_upload_id)) > 0),
  CONSTRAINT listing_media_upload_sessions_size_check CHECK(expected_size_bytes BETWEEN 1 AND 524288000),
  CONSTRAINT listing_media_upload_sessions_parts_check CHECK(part_size_bytes = 8388608 AND expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer AND expected_part_count BETWEEN 1 AND 64),
  CONSTRAINT listing_media_upload_sessions_status_check CHECK(status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')),
  CONSTRAINT listing_media_upload_sessions_completion_check CHECK((status = 'uploaded_quarantined' AND completed_at IS NOT NULL) OR (status <> 'uploaded_quarantined' AND completed_at IS NULL))
);
CREATE INDEX listing_media_upload_sessions_expiry_idx
  ON marketplace.listing_media_upload_sessions(status, expires_at);

CREATE TABLE marketplace.listing_media_upload_parts (
  upload_session_id uuid NOT NULL REFERENCES marketplace.listing_media_upload_sessions(id) ON DELETE RESTRICT,
  part_number integer NOT NULL,
  etag varchar(255) NOT NULL,
  size_bytes integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_media_upload_parts_pk PRIMARY KEY(upload_session_id, part_number),
  CONSTRAINT listing_media_upload_parts_number_check CHECK(part_number BETWEEN 1 AND 64),
  CONSTRAINT listing_media_upload_parts_etag_check CHECK(length(btrim(etag)) BETWEEN 1 AND 255),
  CONSTRAINT listing_media_upload_parts_size_check CHECK(size_bytes BETWEEN 1 AND 8388608)
);

-- Fail closed if the pre-existing media table contains rows. The new
-- object-version table is intentionally separate from APK storage, so legacy
-- object_version_id values cannot be assumed to identify Listing media objects.
-- A reviewed, auditable backfill must run before this foundation migration when
-- legacy rows exist; never fabricate object versions or mark them clean here.
DO $legacy_listing_media_preflight$
DECLARE
  v_existing_media_rows bigint;
BEGIN
  SELECT count(*) INTO v_existing_media_rows
    FROM marketplace.app_listing_revision_media;
  IF v_existing_media_rows > 0 THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = format(
        'Listing media foundation blocked: %s existing app_listing_revision_media row(s) require an approved object-version reconciliation/backfill before adding the object-version foreign key',
        v_existing_media_rows
      ),
      HINT = 'Inventory every legacy object_version_id and its authoritative source. Apply a reviewed backfill or data-repair plan, then rerun this draft migration on a disposable PostgreSQL clone.';
  END IF;
END;
$legacy_listing_media_preflight$;

-- Enforce that each Listing media row references a real immutable media object
-- and that the referenced object belongs to the same developer organization.
ALTER TABLE marketplace.app_listing_revision_media
  ADD CONSTRAINT app_listing_revision_media_id_object_uidx UNIQUE(id, object_version_id);
ALTER TABLE marketplace.app_listing_revision_media
  ADD CONSTRAINT app_listing_revision_media_object_fk
  FOREIGN KEY(object_version_id) REFERENCES marketplace.listing_media_object_versions(id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION marketplace.guard_listing_media_revision_owner()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_developer_id uuid; v_object_developer_id uuid;
BEGIN
  SELECT a.developer_id INTO v_developer_id
    FROM marketplace.app_listing_revisions r
    JOIN marketplace.apps a ON a.id = r.app_id
    WHERE r.id = NEW.revision_id;
  SELECT developer_id INTO v_object_developer_id
    FROM marketplace.listing_media_object_versions WHERE id = NEW.object_version_id;
  IF v_developer_id IS NULL OR v_object_developer_id IS DISTINCT FROM v_developer_id THEN
    RAISE EXCEPTION 'Listing media object must belong to the same developer organization as its revision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_listing_revision_media_owner_guard
  BEFORE INSERT OR UPDATE OF revision_id, object_version_id ON marketplace.app_listing_revision_media
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_media_revision_owner();

CREATE TABLE marketplace.listing_media_scan_evidence (
  id uuid PRIMARY KEY,
  object_version_id uuid NOT NULL REFERENCES marketplace.listing_media_object_versions(id) ON DELETE RESTRICT,
  scanner_principal varchar(128) NOT NULL,
  scanner_version varchar(100) NOT NULL,
  policy_version varchar(100) NOT NULL,
  scan_status varchar(24) NOT NULL,
  detected_mime varchar(120) NOT NULL,
  object_sha256 varchar(64) NOT NULL,
  evidence_sha256 varchar(64) NOT NULL,
  scanned_at timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_media_scan_evidence_scanner_check CHECK(length(btrim(scanner_principal)) BETWEEN 1 AND 128),
  CONSTRAINT listing_media_scan_evidence_scanner_version_check CHECK(length(btrim(scanner_version)) BETWEEN 1 AND 100),
  CONSTRAINT listing_media_scan_evidence_policy_version_check CHECK(length(btrim(policy_version)) BETWEEN 1 AND 100),
  CONSTRAINT listing_media_scan_evidence_status_check CHECK(scan_status IN ('clean','rejected')),
  CONSTRAINT listing_media_scan_evidence_digest_check CHECK(object_sha256 ~ '^[a-f0-9]{64}$' AND evidence_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT listing_media_scan_evidence_time_check CHECK(valid_until IS NULL OR valid_until > scanned_at)
);
CREATE INDEX listing_media_scan_evidence_media_latest_idx
  ON marketplace.listing_media_scan_evidence(object_version_id, scanned_at DESC);
CREATE UNIQUE INDEX listing_media_scan_evidence_receipt_uidx
  ON marketplace.listing_media_scan_evidence(object_version_id, object_sha256, scanner_principal, scanner_version, policy_version, scanned_at);

-- The initial DDL intentionally does not grant scanner or developer roles.
-- Role names, R2 multipart behavior, object-version semantics and scanner
-- identity must be reconciled with deployment configuration before grants.
-- A clean scan must be produced only by a separately authenticated scanner
-- service after server-side HEAD, byte digest, MIME sniff and policy validation.
