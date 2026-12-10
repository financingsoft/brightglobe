-- Round 10 additive capability catalog. No staff principals or role assignments are created.
-- Assignment remains controlled by the existing BrightGlobe dual-control workflow.
BEGIN;

INSERT INTO public.staff_roles (id, role_key, display_name, description) VALUES
  ('c0510000-0000-7000-8000-000000000001', 'globe_play_support_agent', 'Globe Play Support Agent', 'May handle minimum-necessary support cases; cannot alter trust, review, artifact, release or staff authority state.'),
  ('c0510000-0000-7000-8000-000000000002', 'globe_play_support_lead', 'Globe Play Support Lead', 'May assign and escalate support cases; does not receive security evidence or publication approval authority.'),
  ('c0510000-0000-7000-8000-000000000003', 'globe_play_audit_reader', 'Globe Play Audit Reader', 'May read permitted operational audit records; export requires a separate capability.')
ON CONFLICT (role_key) DO NOTHING;

INSERT INTO public.staff_permissions (id, permission_key, description) VALUES
  ('c0510000-0000-7000-8000-000000000011', 'globe.play.support.read', 'Read support cases with minimum-necessary requester data.'),
  ('c0510000-0000-7000-8000-000000000012', 'globe.play.support.respond', 'Send requester-visible support responses and staff-only notes.'),
  ('c0510000-0000-7000-8000-000000000013', 'globe.play.support.assign', 'Assign, reassign, prioritize and escalate support cases.'),
  ('c0510000-0000-7000-8000-000000000014', 'globe.play.audit.read', 'Read authorized Globe Play operational audit records.'),
  ('c0510000-0000-7000-8000-000000000015', 'globe.play.audit.export', 'Export filtered and redacted audit records.'),
  ('c0510000-0000-7000-8000-000000000016', 'globe.play.analytics.read', 'Read privacy-minimized Globe Play operational analytics.'),
  ('c0510000-0000-7000-8000-000000000017', 'globe.play.analytics.export', 'Export aggregate analytics above minimum cohort thresholds.'),
  ('c0510000-0000-7000-8000-000000000018', 'globe.play.incident.read', 'Read incident records and operational status.'),
  ('c0510000-0000-7000-8000-000000000019', 'globe.play.incident.manage', 'Coordinate incident status and response actions within assigned scope.')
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
