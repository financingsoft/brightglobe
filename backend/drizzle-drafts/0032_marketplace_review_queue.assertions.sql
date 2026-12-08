DO $assertions$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM pg_constraint
  WHERE conrelid IN (
    'marketplace.app_listing_review_assignments'::regclass,
    'marketplace.app_listing_review_events'::regclass
  ) AND contype = 'f';
  IF v_count <> 5 THEN
    RAISE EXCEPTION 'Expected four restrictive foreign keys for review assignment/event records; found %', v_count;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'marketplace.app_listing_review_events'::regclass
      AND tgname = 'app_listing_review_events_append_only'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Listing review event append-only trigger is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'marketplace'
      AND indexname = 'app_listing_review_assignments_one_active_reviewer_uidx'
  ) THEN
    RAISE EXCEPTION 'Active reviewer uniqueness index is missing';
  END IF;
  RAISE NOTICE 'Marketplace review queue schema assertions passed.';
END;
$assertions$;
