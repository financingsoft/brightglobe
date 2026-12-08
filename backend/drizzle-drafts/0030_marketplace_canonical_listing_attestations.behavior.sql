DO $$
DECLARE v_rights text; v_families text;
BEGIN
  SELECT column_default INTO v_rights FROM information_schema.columns
    WHERE table_schema='marketplace' AND table_name='app_listing_revisions' AND column_name='rights_confirmed';
  IF v_rights IS NULL OR v_rights NOT IN ('false','false::boolean') THEN RAISE EXCEPTION 'rights confirmation must default to false'; END IF;
  SELECT column_default INTO v_families FROM information_schema.columns
    WHERE table_schema='marketplace' AND table_name='app_listing_platform_targets' AND column_name='device_families';
  IF v_families IS NULL OR v_families NOT LIKE '%[]%' THEN RAISE EXCEPTION 'device families must default to an empty array'; END IF;
END $$;
