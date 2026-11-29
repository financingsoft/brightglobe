-- Behavioral checks for Listing media lifecycle guards on disposable PostgreSQL only.
BEGIN;

INSERT INTO public.canonical_users (id, created_at, updated_at)
VALUES ('00000000-0000-4000-8000-000000000101', now(), now());
INSERT INTO marketplace.developers (id, slug, display_name, verification_status, status, created_by_canonical_user_id)
VALUES ('00000000-0000-4000-8000-000000000201', 'listing-media-ci', 'Listing Media CI', 'verified', 'active', '00000000-0000-4000-8000-000000000101');
INSERT INTO marketplace.developer_memberships (developer_id, canonical_user_id, role, status, created_by_canonical_user_id)
VALUES ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000101', 'owner', 'active', '00000000-0000-4000-8000-000000000101');
INSERT INTO marketplace.apps (id, developer_id, slug, app_type, created_by_canonical_user_id)
VALUES ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000201', 'listing-media-ci-app', 'app', '00000000-0000-4000-8000-000000000101');
INSERT INTO marketplace.app_listing_revisions (id, app_id, revision_number, content_locale, name, description, metadata_checksum)
VALUES ('00000000-0000-4000-8000-000000000401', '00000000-0000-4000-8000-000000000301', 1, 'en', 'Listing Media CI', 'Disposable database behavior fixture', repeat('a', 64));

GRANT SELECT, INSERT, UPDATE ON marketplace.listing_media_object_versions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT, UPDATE ON marketplace.listing_media_upload_sessions TO brightglobe_play_developer_app;
GRANT SELECT, INSERT ON marketplace.listing_media_upload_parts TO brightglobe_play_developer_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON marketplace.app_listing_revision_media TO brightglobe_play_developer_app;
GRANT SELECT ON marketplace.listing_media_scan_evidence TO brightglobe_play_developer_app;

SET ROLE brightglobe_play_developer_app;
INSERT INTO marketplace.listing_media_object_versions (id, developer_id, uploaded_by_canonical_user_id, bucket_name, object_key, declared_mime, expected_size_bytes)
VALUES ('00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000101', 'globe-media-ci', 'quarantine/listing-media/00000000-0000-4000-8000-000000000201/test.png', 'image/png', 1);
DO $test$
BEGIN
  BEGIN
    UPDATE marketplace.listing_media_object_versions
      SET status = 'clean', size_bytes = 1, object_etag = 'etag-ci', detected_mime = 'image/png',
          sha256 = repeat('b', 64), verified_at = now()
      WHERE id = '00000000-0000-4000-8000-000000000501';
    RAISE EXCEPTION 'developer Worker unexpectedly marked media clean';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$test$;
UPDATE marketplace.listing_media_object_versions
  SET status = 'quarantined', size_bytes = 1, object_etag = 'etag-ci', updated_at = now()
  WHERE id = '00000000-0000-4000-8000-000000000501';
INSERT INTO marketplace.listing_media_upload_sessions (id, object_version_id, developer_id, uploaded_by_canonical_user_id, idempotency_key, r2_upload_id, expected_size_bytes, part_size_bytes, expected_part_count, expires_at)
VALUES ('00000000-0000-4000-8000-000000000601', '00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000101', 'listing-media-test-key-001', 'r2-upload-ci', 1, 8388608, 1, now() + interval '1 hour');
DO $test$
BEGIN
  BEGIN
    INSERT INTO marketplace.listing_media_upload_parts (upload_session_id, part_number, uploaded_by_canonical_user_id, etag, size_bytes)
    VALUES ('00000000-0000-4000-8000-000000000601', 1, '00000000-0000-4000-8000-000000000101', 'wrong-size-etag', 2);
    RAISE EXCEPTION 'wrong-size part receipt unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END;
$test$;
INSERT INTO marketplace.listing_media_upload_parts (upload_session_id, part_number, uploaded_by_canonical_user_id, etag, size_bytes)
VALUES ('00000000-0000-4000-8000-000000000601', 1, '00000000-0000-4000-8000-000000000101', 'part-etag-ci', 1);
UPDATE marketplace.listing_media_upload_sessions
  SET status = 'uploaded_quarantined', completed_at = now(), updated_at = now()
  WHERE id = '00000000-0000-4000-8000-000000000601';
RESET ROLE;

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'brightglobe_play_scanner') THEN
    EXECUTE 'CREATE ROLE brightglobe_play_scanner NOLOGIN';
  END IF;
END;
$role$;
GRANT USAGE ON SCHEMA marketplace TO brightglobe_play_scanner;
GRANT SELECT, UPDATE ON marketplace.listing_media_object_versions TO brightglobe_play_scanner;
GRANT SELECT, INSERT, UPDATE ON marketplace.listing_media_scan_evidence TO brightglobe_play_scanner;
SET ROLE brightglobe_play_scanner;
UPDATE marketplace.listing_media_object_versions
  SET status = 'clean', detected_mime = 'image/png', sha256 = repeat('b', 64), verified_at = now(), updated_at = now()
  WHERE id = '00000000-0000-4000-8000-000000000501';
INSERT INTO marketplace.listing_media_scan_evidence (id, object_version_id, scanner_principal, scanner_version, policy_version, scan_status, detected_mime, object_sha256, evidence_sha256, scanned_at, valid_until)
VALUES ('00000000-0000-4000-8000-000000000701', '00000000-0000-4000-8000-000000000501', current_user, 'scanner-ci-1', 'listing-media-ci-v1', 'clean', 'image/png', repeat('b', 64), repeat('c', 64), now(), now() + interval '1 hour');
DO $test$
BEGIN
  BEGIN
    UPDATE marketplace.listing_media_scan_evidence SET policy_version = 'tampered'
      WHERE id = '00000000-0000-4000-8000-000000000701';
    RAISE EXCEPTION 'scan receipt unexpectedly mutable';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END;
$test$;
RESET ROLE;

SET ROLE brightglobe_play_developer_app;
INSERT INTO marketplace.app_listing_revision_media (id, revision_id, media_type, object_version_id, alt_text, sort_order)
VALUES ('00000000-0000-4000-8000-000000000801', '00000000-0000-4000-8000-000000000401', 'icon', '00000000-0000-4000-8000-000000000501', 'CI icon', 0);
DO $test$
BEGIN
  BEGIN
    INSERT INTO marketplace.app_listing_revision_media (id, revision_id, media_type, object_version_id, alt_text, sort_order)
    VALUES ('00000000-0000-4000-8000-000000000802', '00000000-0000-4000-8000-000000000401', 'video', '00000000-0000-4000-8000-000000000501', 'Wrong slot', 1);
    RAISE EXCEPTION 'MIME-incompatible media slot unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END;
$test$;
RESET ROLE;
ROLLBACK;
