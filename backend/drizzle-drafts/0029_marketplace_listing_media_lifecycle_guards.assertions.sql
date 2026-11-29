-- Assertions for draft Listing media lifecycle SQL 0029.
DO $assertions$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'listing_media_upload_sessions_object_tenant_uploader_fk') THEN
    RAISE EXCEPTION 'Composite upload-session tenant/uploader FK is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'marketplace' AND indexname = 'listing_media_object_versions_id_tenant_uploader_uidx') THEN
    RAISE EXCEPTION 'Composite object-version tenant/uploader unique index is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'listing_media_object_versions_guard' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Object-version lifecycle guard is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'listing_media_upload_sessions_guard' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Upload-session lifecycle guard is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'listing_media_upload_parts_guard' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Upload-part receipt guard is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'listing_media_scan_evidence_guard' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Trusted scanner evidence guard is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'app_listing_revision_media_owner_guard' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Clean-media attachment guard is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'marketplace' AND table_name = 'listing_media_upload_parts' AND column_name = 'uploaded_by_canonical_user_id' AND is_nullable = 'NO') THEN
    RAISE EXCEPTION 'Upload-part uploader identity must be NOT NULL';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'listing_media_object_versions_key_check') THEN
    RAISE EXCEPTION 'Quarantine-only media object key constraint is missing';
  END IF;
END;
$assertions$;
