-- Assertions for draft Listing media foundation SQL 0028.
DO $assertions$
BEGIN
  IF to_regclass('marketplace.listing_media_object_versions') IS NULL
     OR to_regclass('marketplace.listing_media_upload_sessions') IS NULL
     OR to_regclass('marketplace.listing_media_upload_parts') IS NULL
     OR to_regclass('marketplace.listing_media_scan_evidence') IS NULL THEN
    RAISE EXCEPTION 'Listing media foundation tables are missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'app_listing_revision_media_object_fk') THEN
    RAISE EXCEPTION 'Listing media object-version FK is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'listing_media_upload_sessions_object_version_id_fkey') THEN
    RAISE EXCEPTION 'Upload session object-version FK is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'listing_media_scan_evidence_object_version_id_fkey') THEN
    RAISE EXCEPTION 'Scan evidence object-version FK is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'marketplace' AND indexname = 'listing_media_scan_evidence_receipt_uidx') THEN
    RAISE EXCEPTION 'Unique scan receipt index is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'app_listing_revision_media_owner_guard' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'Listing media tenant ownership trigger is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'marketplace' AND table_name = 'listing_media_scan_evidence' AND column_name = 'valid_until' AND is_nullable = 'NO') THEN
    RAISE EXCEPTION 'Scan evidence validity deadline must be NOT NULL';
  END IF;
END;
$assertions$;
