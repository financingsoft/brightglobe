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
      'globe.play.appeal.decide',
      'globe.play.review.enforce',
      'globe.play.review.appeal.decide'
    )
  );
--> statement-breakpoint
INSERT INTO public.staff_roles (id, role_key, display_name, description) VALUES
  ('b0000000-0000-7000-8000-000000000015', 'globe_play_review_moderator', 'Globe Play Review Moderator', 'May read assigned first-party reviews and moderate pending review revisions and publisher responses.'),
  ('b0000000-0000-7000-8000-000000000016', 'globe_play_review_enforcement_approver', 'Globe Play Review Enforcement Approver', 'May participate in two-person hide, remove or restore enforcement for published first-party reviews.'),
  ('b0000000-0000-7000-8000-000000000017', 'globe_play_review_appeal_approver', 'Globe Play Review Appeal Approver', 'May decide first-party review appeals independently after action-bound TOTP step-up.')
ON CONFLICT (role_key) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.staff_permissions (id, permission_key, description) VALUES
  ('b1000000-0000-7000-8000-000000000024', 'globe.play.review.read', 'Read assigned first-party review moderation queues and permitted review metadata.'),
  ('b1000000-0000-7000-8000-000000000025', 'globe.play.review.moderate', 'Claim assigned first-party review work and approve or reject pending review revisions or publisher responses.'),
  ('b1000000-0000-7000-8000-000000000026', 'globe.play.review.enforce', 'Execute published first-party review hide, remove or restore after independent preparation and action-bound TOTP step-up.'),
  ('b1000000-0000-7000-8000-000000000027', 'globe.play.review.appeal.read', 'Read assigned first-party review appeal cases and permitted evidence.'),
  ('b1000000-0000-7000-8000-000000000028', 'globe.play.review.appeal.decide', 'Decide first-party review appeals independently from the original decision-maker; requires action-bound TOTP step-up.')
ON CONFLICT (permission_key) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM (VALUES
  ('globe_play_review_moderator', 'globe.play.review.read'),
  ('globe_play_review_moderator', 'globe.play.review.moderate'),
  ('globe_play_review_enforcement_approver', 'globe.play.review.read'),
  ('globe_play_review_enforcement_approver', 'globe.play.review.enforce'),
  ('globe_play_review_appeal_approver', 'globe.play.review.read'),
  ('globe_play_review_appeal_approver', 'globe.play.review.appeal.read'),
  ('globe_play_review_appeal_approver', 'globe.play.review.appeal.decide')
) AS grants(role_key, permission_key)
JOIN public.staff_roles r ON r.role_key = grants.role_key
JOIN public.staff_permissions p ON p.permission_key = grants.permission_key
ON CONFLICT DO NOTHING;
