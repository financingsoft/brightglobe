-- Round 10 capability catalog assertions. Run after 0051 migration in ephemeral PostgreSQL.
DO $$
DECLARE
  missing_count integer;
BEGIN
  SELECT count(*) INTO missing_count
  FROM (VALUES
    ('globe.play.support.read'),
    ('globe.play.support.respond'),
    ('globe.play.support.assign'),
    ('globe.play.audit.read'),
    ('globe.play.audit.export'),
    ('globe.play.analytics.read'),
    ('globe.play.analytics.export'),
    ('globe.play.incident.read'),
    ('globe.play.incident.manage')
  ) AS required(permission_key)
  LEFT JOIN public.staff_permissions p USING (permission_key)
  WHERE p.id IS NULL;
  IF missing_count <> 0 THEN
    RAISE EXCEPTION 'Round 10 permission catalog missing % permissions', missing_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key = 'globe_play_support_agent'
      AND p.permission_key NOT IN ('globe.play.support.read', 'globe.play.support.respond')
  ) THEN
    RAISE EXCEPTION 'Support agent has an out-of-scope permission';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key = 'globe_play_support_lead'
      AND p.permission_key NOT IN ('globe.play.support.read', 'globe.play.support.respond', 'globe.play.support.assign')
  ) THEN
    RAISE EXCEPTION 'Support lead has an out-of-scope permission';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key = 'globe_play_audit_reader'
      AND p.permission_key <> 'globe.play.audit.read'
  ) THEN
    RAISE EXCEPTION 'Audit reader must remain read-only';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.staff_role_assignments a
    JOIN public.staff_roles r ON r.id = a.role_id
    WHERE r.role_key IN ('globe_play_support_agent', 'globe_play_support_lead', 'globe_play_audit_reader')
  ) THEN
    RAISE EXCEPTION 'Round 10 migration must not assign roles to staff principals';
  END IF;
END $$;
