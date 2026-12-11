-- Run after the 0038 migration on disposable PostgreSQL.
DO $$
DECLARE
  constraint_definition text;
BEGIN
  SELECT pg_get_constraintdef(c.oid)
    INTO constraint_definition
  FROM pg_constraint c
  WHERE c.conrelid = 'public.staff_step_up_grants'::regclass
    AND c.conname = 'staff_step_up_operation_check';

  IF constraint_definition IS NULL
    OR position('globe.play.incident.manage' IN constraint_definition) = 0
    OR position('bg.treasury.recovery.propose' IN constraint_definition) = 0
    OR position('globe.play.review.appeal.decide' IN constraint_definition) = 0 THEN
    RAISE EXCEPTION 'Staff step-up operation allowlist is missing incident or existing operations';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.staff_step_up_grants
    WHERE operation = 'globe.play.incident.manage'
  ) THEN
    RAISE EXCEPTION 'Migration assertions must not create staff step-up grants';
  END IF;
END $$;
