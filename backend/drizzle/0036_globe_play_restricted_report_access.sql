--> statement-breakpoint
-- Restricted access to private report evidence and copyright claimant contact fields.
-- Role definitions are seeded only; no staff principal receives a role automatically.
INSERT INTO public.staff_roles (id, role_key, display_name, description) VALUES
  ('b0000000-0000-7000-8000-000000000014', 'globe_play_copyright_reviewer', 'Globe Play Copyright Reviewer', 'May review copyright notices and restricted evidence metadata; cannot execute takedowns or listing decisions.')
ON CONFLICT (role_key) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.staff_permissions (id, permission_key, description) VALUES
  ('b1000000-0000-7000-8000-000000000022', 'globe.play.copyright.read', 'Read restricted copyright claimant contact fields and notice declarations.'),
  ('b1000000-0000-7000-8000-000000000023', 'globe.play.evidence.read', 'Read restricted report evidence references and evidence metadata; access is audited.')
ON CONFLICT (permission_key) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM (VALUES
  ('globe_play_trust_safety_reviewer', 'globe.play.evidence.read'),
  ('globe_play_takedown_approver', 'globe.play.evidence.read'),
  ('globe_play_appeal_approver', 'globe.play.evidence.read'),
  ('globe_play_copyright_reviewer', 'globe.play.report.read'),
  ('globe_play_copyright_reviewer', 'globe.play.report.review'),
  ('globe_play_copyright_reviewer', 'globe.play.copyright.read'),
  ('globe_play_copyright_reviewer', 'globe.play.evidence.read')
) AS grants(role_key, permission_key)
JOIN public.staff_roles r ON r.role_key = grants.role_key
JOIN public.staff_permissions p ON p.permission_key = grants.permission_key
ON CONFLICT DO NOTHING;
