DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='marketplace' AND table_name='app_listing_revisions' AND column_name='rights_confirmed' AND is_nullable='NO') THEN
    RAISE EXCEPTION 'rights_confirmed column is missing or nullable';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='marketplace' AND table_name='app_listing_platform_targets' AND column_name='device_families' AND is_nullable='NO') THEN
    RAISE EXCEPTION 'device_families column is missing or nullable';
  END IF;
END $$;
