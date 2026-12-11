DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'staff_audit_events_append_only'
      AND tgrelid = 'public.staff_audit_events'::regclass
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Staff audit append-only trigger is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'staff_audit_events_require_chain'
      AND tgrelid = 'public.staff_audit_events'::regclass
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Staff audit HMAC chain insert guard is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'staff_audit_events'
      AND indexname = 'staff_audit_events_chain_sequence_uidx'
  ) THEN
    RAISE EXCEPTION 'Staff audit chain sequence unique index is missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.staff_audit_events
    WHERE (chain_sequence IS NULL) <> (event_hash IS NULL)
       OR (chain_sequence IS NULL) <> (previous_hash IS NULL)
       OR (chain_sequence IS NULL) <> (key_id IS NULL)
  ) THEN
    RAISE EXCEPTION 'Staff audit chain fields are only partially populated';
  END IF;
END;
$$;
