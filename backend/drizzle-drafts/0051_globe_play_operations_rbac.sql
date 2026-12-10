-- Round 10 additive capability catalog. No staff principals or role assignments are created.
-- Assignment remains controlled by the existing BrightGlobe dual-control workflow.
BEGIN;

INSERT INTO public.staff_roles (id, role_key, display_name, description) VALUES
  ('b0000000-0000-7000-8000-000000000010', 'globe_play_support_agent', 'Globe Play Support Agent', 'May handle minimum-necessary support cases; cannot alter trust, review, artifact, release or staff authority state.'),
  ('b0000000-0000-7000-8000-000000000011', 'globe_play_support_lead', 'Globe Play Support Lead', 'May assign and escalate support cases; does not receive security evidence or publication approval authority.'),
  ('b0000000-0000-7000-8000-000000000012', 'globe_play_audit_reader', 'Globe Play Audit Reader', 'May read permitted operational audit records; export requires a separate capability.')
ON CONFLICT (role_key) DO NOTHING;

INSERT INTO public.staff_permissions (id, permission_key, description) VALUES
  ('b1000000-0000-7000-8000-000000000031', 'globe.play.support.read', 'Read support cases with minimum-necessary requester data.'),
  ('b1000000-0000-7000-8000-000000000032', 'globe.play.support.respond', 'Send requester-visible support responses and staff-only notes.'),
  ('b1000000-0000-7000-8000-000000000033', 'globe.play.support.assign', 'Assign, reassign, prioritize and escalate support cases.'),
  ('b1000000-0000-7000-8000-000000000034', 'globe.play.audit.read', 'Read authorized Globe Play operational audit records.'),
  ('b1000000-0000-7000-8000-000000000035', 'globe.play.audit.export', 'Export filtered and redacted audit records.'),
  ('b1000000-0000-7000-8000-000000000036', 'globe.play.analytics.read', 'Read privacy-minimized Globe Play operational analytics.'),
  ('b1000000-0000-7000-8000-000000000037', 'globe.play.analytics.export', 'Export aggregate analytics above minimum cohort thresholds.'),
  ('b1000000-0000-7000-8000-000000000038', 'globe.play.incident.read', 'Read incident records and operational status.'),
  ('b1000000-0000-7000-8000-000000000039', 'globe.play.incident.manage', 'Coordinate incident status and response actions within assigned scope.')
ON CONFLICT (permission_key) DO NOTHING;

-- Support agent: case read and response only.
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.staff_roles r CROSS JOIN public.staff_permissions p
WHERE r.role_key = 'globe_play_support_agent'
  AND p.permission_key IN ('globe.play.support.read', 'globe.play.support.respond')
ON CONFLICT DO NOTHING;

-- Support lead: agent abilities plus assignment/escalation.
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.staff_roles r CROSS JOIN public.staff_permissions p
WHERE r.role_key = 'globe_play_support_lead'
  AND p.permission_key IN ('globe.play.support.read', 'globe.play.support.respond', 'globe.play.support.assign')
ON CONFLICT DO NOTHING;

-- Audit reader is read-only; no export grant by default.
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM public.staff_roles r CROSS JOIN public.staff_permissions p
WHERE r.role_key = 'globe_play_audit_reader'
  AND p.permission_key = 'globe.play.audit.read'
ON CONFLICT DO NOTHING;

COMMIT;
