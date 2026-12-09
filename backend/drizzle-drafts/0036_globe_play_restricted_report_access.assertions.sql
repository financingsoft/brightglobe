DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.staff_permissions WHERE permission_key = 'globe.play.copyright.read'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.staff_permissions WHERE permission_key = 'globe.play.evidence.read'
  ) THEN
    RAISE EXCEPTION 'Restricted copyright/evidence read permissions are missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key = 'globe_play_copyright_reviewer'
      AND p.permission_key = 'globe.play.copyright.read'
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key = 'globe_play_copyright_reviewer'
      AND p.permission_key = 'globe.play.evidence.read'
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key = 'globe_play_trust_safety_reviewer'
      AND p.permission_key = 'globe.play.evidence.read'
  ) THEN
    RAISE EXCEPTION 'Copyright/evidence reviewer roles are missing required restricted read grants';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key = 'globe_play_takedown_approver' AND p.permission_key = 'globe.play.evidence.read'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key = 'globe_play_appeal_approver' AND p.permission_key = 'globe.play.evidence.read'
  ) OR EXISTS (
    SELECT 1
    FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key IN ('globe_play_takedown_approver', 'globe_play_appeal_approver')
      AND p.permission_key = 'globe.play.copyright.read'
  ) OR EXISTS (
    SELECT 1
    FROM public.staff_role_permissions rp
    JOIN public.staff_roles r ON r.id = rp.role_id
    JOIN public.staff_permissions p ON p.id = rp.permission_id
    WHERE r.role_key = 'globe_play_trust_safety_reviewer'
      AND p.permission_key = 'globe.play.copyright.read'
  ) THEN
    RAISE EXCEPTION 'Copyright claimant contact access leaked to takedown, appeal or ordinary trust roles';
  END IF;

  RAISE NOTICE 'Restricted copyright and evidence RBAC assertions passed.';
END;
$$;
