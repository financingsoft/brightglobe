-- DRAFT ONLY. Assertions for 0055_marketplace_incident_command.sql.
DO $$
BEGIN
  IF to_regclass('marketplace.incidents') IS NULL
    OR to_regclass('marketplace.incident_events') IS NULL THEN
    RAISE EXCEPTION 'incident command tables are incomplete';
  END IF;
  IF to_regclass('marketplace.marketplace_incidents_status_severity_created_idx') IS NULL
    OR to_regclass('marketplace.marketplace_incident_events_incident_created_idx') IS NULL THEN
    RAISE EXCEPTION 'incident query indexes are missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff_permissions WHERE permission_key = 'globe.play.incident.read')
    OR NOT EXISTS (SELECT 1 FROM public.staff_permissions WHERE permission_key = 'globe.play.incident.manage') THEN
    RAISE EXCEPTION 'incident RBAC permissions are missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'marketplace.incidents'::regclass
      AND conname = 'marketplace_incidents_resolved_check'
  ) THEN
    RAISE EXCEPTION 'incident resolution state constraint is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'marketplace.incident_events'::regclass
      AND conname = 'marketplace_incident_events_idempotency_uidx'
  ) THEN
    RAISE EXCEPTION 'incident event idempotency constraint is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'marketplace.incident_events'::regclass
      AND tgname = 'marketplace_incident_events_append_only'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'incident event append-only trigger is missing';
  END IF;
END;
$$;
