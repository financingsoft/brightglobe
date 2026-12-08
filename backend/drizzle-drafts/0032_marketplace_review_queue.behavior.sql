-- Verify the review event ledger is protected by a row-level append-only trigger.
DO $behavior$
DECLARE
  v_trigger_count integer;
  v_function_source text;
BEGIN
  SELECT count(*) INTO v_trigger_count
  FROM pg_trigger
  WHERE tgrelid = 'marketplace.app_listing_review_events'::regclass
    AND tgname = 'app_listing_review_events_append_only'
    AND NOT tgisinternal;
  IF v_trigger_count <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one append-only trigger on listing review events';
  END IF;

  SELECT pg_get_functiondef(p.oid) INTO v_function_source
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'marketplace'
    AND p.proname = 'reject_listing_review_event_mutation';
  IF v_function_source IS NULL
     OR position('UPDATE' IN upper(v_function_source)) = 0
     OR position('DELETE' IN upper(v_function_source)) = 0
     OR position('55000' IN v_function_source) = 0 THEN
    RAISE EXCEPTION 'Append-only trigger function must reject UPDATE and DELETE with SQLSTATE 55000';
  END IF;
  RAISE NOTICE 'Marketplace review queue behavior assertions passed.';
END;
$behavior$;
