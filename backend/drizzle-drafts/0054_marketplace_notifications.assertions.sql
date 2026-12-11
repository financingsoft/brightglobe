-- DRAFT ONLY. Assertions for 0054_marketplace_notifications.sql.
DO $$
BEGIN
  IF to_regclass('marketplace.notification_preferences') IS NULL
    OR to_regclass('marketplace.notifications') IS NULL
    OR to_regclass('marketplace.notification_deliveries') IS NULL THEN
    RAISE EXCEPTION 'notification tables are incomplete';
  END IF;
  IF to_regclass('marketplace.marketplace_notifications_recipient_unread_idx') IS NULL
    OR to_regclass('marketplace.notification_deliveries_pending_idx') IS NULL THEN
    RAISE EXCEPTION 'notification inbox or pending delivery indexes are missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'marketplace.notification_deliveries'::regclass
      AND conname = 'notification_deliveries_lease_check'
  ) THEN
    RAISE EXCEPTION 'notification delivery lease constraint is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'marketplace.notification_deliveries'::regclass
      AND conname = 'notification_deliveries_frequency_check'
  ) THEN
    RAISE EXCEPTION 'notification delivery frequency constraint is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'marketplace.notifications'::regclass
      AND conname = 'marketplace_notifications_target_path_check'
  ) THEN
    RAISE EXCEPTION 'safe relative notification target constraint is missing';
  END IF;
END;
$$;
