--> statement-breakpoint
ALTER TABLE public.staff_step_up_grants
  DROP CONSTRAINT staff_step_up_operation_check;
--> statement-breakpoint
ALTER TABLE public.staff_step_up_grants
  ADD CONSTRAINT staff_step_up_operation_check CHECK (
    operation IN (
      'bg.treasury.recovery.propose',
      'bg.treasury.recovery.approve',
      'bg.treasury.recovery.execute',
      'bg.staff.access.propose',
      'bg.staff.access.approve',
      'bg.staff.access.execute',
      'globe.play.listing.approve',
      'globe.play.release.approve',
      'globe.play.distribution.revoke',
      'globe.play.listing.takedown',
      'globe.play.appeal.decide'
    )
  );
--> statement-breakpoint
INSERT INTO public.staff_roles (id, role_key, display_name, description) VALUES
  ('b0000000-0000-7000-8000-000000000011', 'globe_play_trust_safety_reviewer', 'Globe Play Trust & Safety Reviewer', 'May inspect user reports, copyright notices and append moderation findings; cannot take down or restore listings.'),
  ('b0000000-0000-7000-8000-000000000012', 'globe_play_takedown_approver', 'Globe Play Takedown Approver', 'May execute or restore a listing takedown after independent review and action-bound TOTP step-up.'),
  ('b0000000-0000-7000-8000-000000000013', 'globe_play_appeal_approver', 'Globe Play Appeal Approver', 'May decide appeals independently from the original listing finding authors and decision-maker after action-bound TOTP step-up.')
ON CONFLICT (role_key) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.staff_permissions (id, permission_key, description) VALUES
  ('b1000000-0000-7000-8000-000000000017', 'globe.play.report.read', 'Read private Globe Play user reports and copyright notices.'),
  ('b1000000-0000-7000-8000-000000000018', 'globe.play.report.review', 'Assign reports and append moderation findings or dismiss non-actionable reports.'),
  ('b1000000-0000-7000-8000-000000000019', 'globe.play.listing.takedown', 'Suspend or restore a published Globe Play listing after independent review; requires TOTP step-up.'),
  ('b1000000-0000-7000-8000-000000000020', 'globe.play.appeal.read', 'Read private Globe Play listing appeals and appeal evidence.'),
  ('b1000000-0000-7000-8000-000000000021', 'globe.play.appeal.decide', 'Decide Globe Play listing appeals independently; requires action-bound TOTP step-up.')
ON CONFLICT (permission_key) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM (VALUES
  ('globe_play_trust_safety_reviewer', 'globe.play.report.read'),
  ('globe_play_trust_safety_reviewer', 'globe.play.report.review'),
  ('globe_play_takedown_approver', 'globe.play.report.read'),
  ('globe_play_takedown_approver', 'globe.play.listing.takedown'),
  ('globe_play_appeal_approver', 'globe.play.appeal.read'),
  ('globe_play_appeal_approver', 'globe.play.appeal.decide')
) AS grants(role_key, permission_key)
JOIN public.staff_roles r ON r.role_key = grants.role_key
JOIN public.staff_permissions p ON p.permission_key = grants.permission_key
ON CONFLICT DO NOTHING;
