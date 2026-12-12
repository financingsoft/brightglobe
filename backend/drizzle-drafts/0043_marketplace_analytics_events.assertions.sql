-- DRAFT ONLY. Assertions for 0043_marketplace_analytics_events.sql.
DO $$
BEGIN
  IF to_regclass('marketplace.marketplace_analytics_events') IS NULL THEN
    RAISE EXCEPTION 'marketplace_analytics_events table is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'marketplace.marketplace_analytics_events'::regclass
      AND conname = 'marketplace_analytics_install_evidence_check'
  ) THEN
    RAISE EXCEPTION 'verified-install evidence constraint is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'marketplace.marketplace_analytics_events'::regclass
      AND contype = 'p'
  ) THEN
    RAISE EXCEPTION 'analytics event UUID primary key is missing';
  END IF;
  IF to_regclass('marketplace.marketplace_analytics_app_occurred_idx') IS NULL
    OR to_regclass('marketplace.marketplace_analytics_name_occurred_idx') IS NULL
    OR to_regclass('marketplace.marketplace_analytics_user_occurred_idx') IS NULL
    OR to_regclass('marketplace.marketplace_analytics_received_idx') IS NULL THEN
    RAISE EXCEPTION 'analytics query and retention indexes are incomplete';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff_permissions WHERE permission_key = 'globe.play.analytics.read')
    OR NOT EXISTS (SELECT 1 FROM public.staff_permissions WHERE permission_key = 'globe.play.analytics.export') THEN
    RAISE EXCEPTION 'staff analytics permissions are missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.staff_role_permissions rp
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE p.permission_key IN ('globe.play.analytics.read', 'globe.play.analytics.export')
  ) THEN
    RAISE EXCEPTION 'analytics permissions must not be granted to a staff role by this draft';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'marketplace'
      AND table_name = 'marketplace_analytics_events'
      AND column_name IN ('raw_ip','precise_latitude','precise_longitude','device_fingerprint')
  ) THEN
    RAISE EXCEPTION 'analytics schema contains prohibited tracking fields';
  END IF;
END;
$$;
