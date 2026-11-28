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
      'globe.play.distribution.revoke'
    )
  );
-- Globe Play reviewer RBAC reuses BrightGlobe staff principals and governance.
-- No new staff identity is introduced. High-risk decisions require session-bound TOTP step-up.
INSERT INTO public.staff_roles (id, role_key, display_name, description) VALUES
  ('b0000000-0000-7000-8000-000000000007', 'globe_play_listing_reviewer', 'Globe Play Listing Reviewer', 'May inspect submitted listings and record review findings. Cannot approve publication.'),
  ('b0000000-0000-7000-8000-000000000008', 'globe_play_security_reviewer', 'Globe Play Security Reviewer', 'May inspect quarantined artifacts and record security review findings. Cannot approve releases.'),
  ('b0000000-0000-7000-8000-000000000009', 'globe_play_release_approver', 'Globe Play Release Approver', 'May approve release and revoke distribution after independent review.')
ON CONFLICT (role_key) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.staff_permissions (id, permission_key, description) VALUES
  ('b1000000-0000-7000-8000-000000000011', 'globe.play.listing.read', 'Read submitted Globe Play listing snapshots and review evidence.'),
  ('b1000000-0000-7000-8000-000000000012', 'globe.play.listing.review', 'Record Globe Play listing review findings and request changes.'),
  ('b1000000-0000-7000-8000-000000000013', 'globe.play.listing.approve', 'Approve a Globe Play listing for publication after independent review.'),
  ('b1000000-0000-7000-8000-000000000014', 'globe.play.artifact.review', 'Inspect quarantined Globe Play artifacts and record security findings.'),
  ('b1000000-0000-7000-8000-000000000015', 'globe.play.release.approve', 'Approve a Globe Play release after listing and artifact gates pass.'),
  ('b1000000-0000-7000-8000-000000000016', 'globe.play.distribution.revoke', 'Immediately revoke Globe Play distribution authorization.')
ON CONFLICT (permission_key) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM (VALUES
  ('globe_play_listing_reviewer', 'globe.play.listing.read'),
  ('globe_play_listing_reviewer', 'globe.play.listing.review'),
  ('globe_play_listing_reviewer', 'globe.play.artifact.review'),
  ('globe_play_security_reviewer', 'globe.play.listing.read'),
  ('globe_play_security_reviewer', 'globe.play.artifact.review'),
  ('globe_play_release_approver', 'globe.play.listing.read'),
  ('globe_play_release_approver', 'globe.play.listing.approve'),
  ('globe_play_release_approver', 'globe.play.release.approve'),
  ('globe_play_release_approver', 'globe.play.distribution.revoke')
) AS grants(role_key, permission_key)
JOIN public.staff_roles r ON r.role_key = grants.role_key
JOIN public.staff_permissions p ON p.permission_key = grants.permission_key
ON CONFLICT DO NOTHING;
