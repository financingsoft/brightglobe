-- DRAFT ONLY — Listing media lifecycle and tenant-integrity hardening.
-- Depends on 0028_marketplace_listing_media_foundation.sql.
-- Do not execute against Neon; validate on disposable PostgreSQL first.

-- Listing media stays in quarantine storage. A clean verdict changes the
-- database lifecycle only; it does not move or publish the underlying R2 key.
ALTER TABLE marketplace.listing_media_object_versions
  DROP CONSTRAINT listing_media_object_versions_key_check;
ALTER TABLE marketplace.listing_media_object_versions
  ADD CONSTRAINT listing_media_object_versions_key_check
  CHECK (object_key LIKE 'quarantine/listing-media/%');

-- Bind upload session tenant and uploader to the exact object-version row.
ALTER TABLE marketplace.listing_media_object_versions
  ADD CONSTRAINT listing_media_object_versions_id_tenant_uploader_uidx
  UNIQUE (id, developer_id, uploaded_by_canonical_user_id);
ALTER TABLE marketplace.listing_media_upload_sessions
  DROP CONSTRAINT listing_media_upload_sessions_object_version_id_fkey;
ALTER TABLE marketplace.listing_media_upload_sessions
  ADD CONSTRAINT listing_media_upload_sessions_object_tenant_uploader_fk
  FOREIGN KEY (object_version_id, developer_id, uploaded_by_canonical_user_id)
  REFERENCES marketplace.listing_media_object_versions(id, developer_id, uploaded_by_canonical_user_id)
  ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION marketplace.guard_listing_media_object_version()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Listing media object history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF current_user NOT IN ('brightglobe_play_developer_app','postgres')
       OR NEW.status <> 'uploading'
       OR NEW.object_key NOT LIKE 'quarantine/listing-media/' || NEW.developer_id::text || '/%'
       OR NEW.size_bytes IS NOT NULL OR NEW.object_etag IS NOT NULL
       OR NEW.sha256 IS NOT NULL OR NEW.detected_mime IS NOT NULL
       OR NEW.verified_at IS NOT NULL THEN
      RAISE EXCEPTION 'new Listing media objects must be unverified quarantine uploads' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','size_bytes','object_etag','sha256','detected_mime','updated_at','verified_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','size_bytes','object_etag','sha256','detected_mime','updated_at','verified_at']) THEN
    RAISE EXCEPTION 'Listing media object identity and provenance are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status AND (
    NEW.size_bytes IS DISTINCT FROM OLD.size_bytes OR NEW.object_etag IS DISTINCT FROM OLD.object_etag
    OR NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.detected_mime IS DISTINCT FROM OLD.detected_mime
    OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
  ) THEN
    RAISE EXCEPTION 'Listing media verification metadata may change only during a lifecycle transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF current_user = 'brightglobe_play_developer_app' AND NOT (
      OLD.status = 'uploading' AND NEW.status IN ('quarantined','aborted','expired')
    ) THEN
      RAISE EXCEPTION 'developer Worker cannot approve or reject Listing media' USING ERRCODE = '42501';
    ELSIF current_user = 'brightglobe_play_developer_app' AND (
      NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.detected_mime IS DISTINCT FROM OLD.detected_mime
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
    ) THEN
      RAISE EXCEPTION 'developer Worker cannot set trusted scan metadata' USING ERRCODE = '42501';
    ELSIF current_user = 'brightglobe_play_scanner' AND NOT (
      (OLD.status = 'quarantined' AND NEW.status IN ('clean','rejected'))
      OR (OLD.status = 'clean' AND NEW.status = 'rejected')
    ) THEN
      RAISE EXCEPTION 'scanner cannot perform this Listing media transition' USING ERRCODE = '42501';
    ELSIF current_user = 'brightglobe_play_scanner' AND (
      NEW.size_bytes IS DISTINCT FROM OLD.size_bytes OR NEW.object_etag IS DISTINCT FROM OLD.object_etag
    ) THEN
      RAISE EXCEPTION 'scanner cannot rewrite upload completion metadata' USING ERRCODE = '42501';
    ELSIF current_user NOT IN ('brightglobe_play_developer_app','brightglobe_play_scanner','postgres') THEN
      RAISE EXCEPTION 'unauthorized Listing media lifecycle principal' USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'brightglobe_play_developer_app' AND (
    NEW.sha256 IS DISTINCT FROM OLD.sha256 OR NEW.detected_mime IS DISTINCT FROM OLD.detected_mime
    OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
  ) THEN
    RAISE EXCEPTION 'developer Worker cannot set trusted Listing media scan metadata' USING ERRCODE = '42501';
  ELSIF current_user = 'brightglobe_play_scanner' AND (
    NEW.size_bytes IS DISTINCT FROM OLD.size_bytes OR NEW.object_etag IS DISTINCT FROM OLD.object_etag
  ) THEN
    RAISE EXCEPTION 'scanner cannot rewrite upload completion metadata' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'quarantined' AND (
    NEW.size_bytes IS DISTINCT FROM OLD.expected_size_bytes OR NEW.object_etag IS NULL
    OR NEW.sha256 IS NOT NULL OR NEW.detected_mime IS NOT NULL OR NEW.verified_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'quarantined Listing media must match expected size and have no trusted scan verdict' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'clean' AND (
    NEW.size_bytes IS DISTINCT FROM OLD.expected_size_bytes OR NEW.object_etag IS NULL
    OR NEW.sha256 IS NULL OR NEW.detected_mime IS NULL OR NEW.verified_at IS NULL
  ) THEN
    RAISE EXCEPTION 'clean Listing media requires server-verified bytes and scan metadata' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER listing_media_object_versions_guard
  BEFORE INSERT OR UPDATE OR DELETE ON marketplace.listing_media_object_versions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_media_object_version();

CREATE OR REPLACE FUNCTION marketplace.guard_listing_media_upload_session()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE v_developer_status varchar(24); v_verification_status varchar(24);
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Listing media upload history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF current_user NOT IN ('brightglobe_play_developer_app','postgres')
       OR NEW.status <> 'uploading' OR NEW.completed_at IS NOT NULL THEN
      RAISE EXCEPTION 'new Listing media upload sessions must start uncompleted' USING ERRCODE = '42501';
    END IF;
    SELECT status, verification_status INTO v_developer_status, v_verification_status
      FROM marketplace.developers WHERE id = NEW.developer_id;
    IF NOT FOUND OR v_developer_status <> 'active' OR v_verification_status <> 'verified'
       OR NEW.expires_at <= now() OR NEW.r2_upload_id IS NULL OR length(btrim(NEW.r2_upload_id)) = 0 THEN
      RAISE EXCEPTION 'Listing media upload requires an active verified publisher' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM marketplace.developer_memberships m
      WHERE m.developer_id = NEW.developer_id
        AND m.canonical_user_id = NEW.uploaded_by_canonical_user_id
        AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
    ) THEN
      RAISE EXCEPTION 'Listing media uploader must be an authorized active publisher member' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','completed_at','updated_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','completed_at','updated_at']) THEN
    RAISE EXCEPTION 'Listing media upload session identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF current_user <> 'brightglobe_play_developer_app' AND current_user <> 'postgres' THEN
      RAISE EXCEPTION 'only the developer intake service may complete or abort upload sessions' USING ERRCODE = '42501';
    END IF;
    IF OLD.status <> 'uploading' OR NEW.status NOT IN ('uploaded_quarantined','aborted','expired','rejected') THEN
      RAISE EXCEPTION 'invalid Listing media upload session transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.status = 'uploaded_quarantined' AND (
    NEW.completed_at IS NULL
    OR (SELECT count(*) FROM marketplace.listing_media_upload_parts p WHERE p.upload_session_id = OLD.id) <> OLD.expected_part_count
    OR (SELECT coalesce(sum(p.size_bytes),0) FROM marketplace.listing_media_upload_parts p WHERE p.upload_session_id = OLD.id) <> OLD.expected_size_bytes
  ) THEN
    RAISE EXCEPTION 'upload session cannot complete without every exact-size part receipt' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER listing_media_upload_sessions_guard
  BEFORE INSERT OR UPDATE OR DELETE ON marketplace.listing_media_upload_sessions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_media_upload_session();

ALTER TABLE marketplace.listing_media_upload_parts
  ADD COLUMN uploaded_by_canonical_user_id uuid REFERENCES public.canonical_users(id) ON DELETE RESTRICT;
ALTER TABLE marketplace.listing_media_upload_parts
  ALTER COLUMN uploaded_by_canonical_user_id SET NOT NULL;

CREATE OR REPLACE FUNCTION marketplace.guard_listing_media_upload_part()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE v_size bigint; v_count integer; v_part_size integer; v_uploader uuid;
        v_status varchar(24); v_expires timestamptz; v_expected_part_size integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Listing media part receipts cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Listing media part receipts are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.uploaded_by_canonical_user_id IS NULL THEN
    RAISE EXCEPTION 'Listing media part receipt requires an authenticated uploader' USING ERRCODE = '23514';
  END IF;
  SELECT expected_size_bytes, expected_part_count, part_size_bytes,
         uploaded_by_canonical_user_id, status, expires_at
    INTO v_size, v_count, v_part_size, v_uploader, v_status, v_expires
    FROM marketplace.listing_media_upload_sessions WHERE id = NEW.upload_session_id FOR UPDATE;
  IF current_user NOT IN ('brightglobe_play_developer_app','postgres')
     OR NOT FOUND OR v_status <> 'uploading' OR v_expires <= now()
     OR v_uploader IS DISTINCT FROM NEW.uploaded_by_canonical_user_id
     OR NEW.part_number > v_count THEN
    RAISE EXCEPTION 'part receipt does not match an active Listing media upload session' USING ERRCODE = '23514';
  END IF;
  IF NEW.part_number < v_count THEN
    v_expected_part_size := v_part_size;
  ELSE
    v_expected_part_size := (v_size - (v_part_size::bigint * (v_count - 1)))::integer;
  END IF;
  IF NEW.size_bytes <> v_expected_part_size THEN
    RAISE EXCEPTION 'Listing media part size does not match the upload plan' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER listing_media_upload_parts_guard
  BEFORE INSERT OR UPDATE OR DELETE ON marketplace.listing_media_upload_parts
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_media_upload_part();

-- NOTE: scanner role grants and exact scanner identity must be provisioned
-- separately. Trigger checks are defense-in-depth, not a substitute for
-- role-specific column grants and authenticated service-to-service identity.

CREATE OR REPLACE FUNCTION marketplace.guard_listing_media_scan_evidence()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Listing media scan evidence is append-only' USING ERRCODE = '23514';
  END IF;
  IF current_user NOT IN ('brightglobe_play_scanner','postgres') THEN
    RAISE EXCEPTION 'only the authenticated Listing media scanner may create scan evidence' USING ERRCODE = '42501';
  END IF;
  IF current_user <> 'postgres' AND NEW.scanner_principal IS DISTINCT FROM current_user THEN
    RAISE EXCEPTION 'scan evidence principal must match the authenticated database role' USING ERRCODE = '42501';
  END IF;
  IF NEW.scanned_at > now() OR NEW.valid_until <= now() THEN
    RAISE EXCEPTION 'scan evidence timestamps must be current and unexpired' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.listing_media_object_versions o
    WHERE o.id = NEW.object_version_id
      AND o.sha256 = NEW.object_sha256 AND o.detected_mime = NEW.detected_mime
      AND o.status IN ('clean','rejected') AND NEW.scan_status = o.status
  ) THEN
    RAISE EXCEPTION 'scan evidence must match the exact verified media object digest and MIME' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER listing_media_scan_evidence_guard
  BEFORE INSERT OR UPDATE OR DELETE ON marketplace.listing_media_scan_evidence
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_media_scan_evidence();


CREATE OR REPLACE FUNCTION marketplace.guard_listing_media_revision_owner()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_revision_developer_id uuid;
  v_object_developer_id uuid;
  v_object_status varchar(24);
  v_detected_mime varchar(120);
  v_object_sha256 varchar(64);
BEGIN
  SELECT a.developer_id INTO v_revision_developer_id
    FROM marketplace.app_listing_revisions r
    JOIN marketplace.apps a ON a.id = r.app_id
    WHERE r.id = NEW.revision_id;
  SELECT developer_id, status, detected_mime, sha256
    INTO v_object_developer_id, v_object_status, v_detected_mime, v_object_sha256
    FROM marketplace.listing_media_object_versions WHERE id = NEW.object_version_id;
  IF v_revision_developer_id IS NULL OR v_object_developer_id IS DISTINCT FROM v_revision_developer_id THEN
    RAISE EXCEPTION 'Listing media object must belong to the same developer organization as its revision' USING ERRCODE = '23514';
  END IF;
  IF v_object_status <> 'clean' OR v_object_sha256 IS NULL OR v_detected_mime IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM marketplace.listing_media_scan_evidence e
       WHERE e.object_version_id = NEW.object_version_id
         AND e.scan_status = 'clean'
         AND e.object_sha256 = v_object_sha256
         AND e.detected_mime = v_detected_mime
         AND e.valid_until > now()
     ) THEN
    RAISE EXCEPTION 'Listing media can be attached only after a current clean scan receipt' USING ERRCODE = '23514';
  END IF;
  IF (NEW.media_type = 'video' AND v_detected_mime NOT LIKE 'video/%')
     OR (NEW.media_type <> 'video' AND v_detected_mime NOT LIKE 'image/%') THEN
    RAISE EXCEPTION 'Listing media slot type does not match detected object MIME' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

