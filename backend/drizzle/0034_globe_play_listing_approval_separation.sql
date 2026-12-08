--> statement-breakpoint
-- Round 7: separate listing publication approval from release approval.
-- Existing staff principals/assignments are preserved; no role is assigned automatically.
INSERT INTO public.staff_roles (id, role_key, display_name, description)
VALUES (
  'b0000000-0000-7000-8000-000000000010',
  'globe_play_listing_approver',
  'Globe Play Listing Approver',
  'May approve listing publication after independent review; cannot approve releases or revoke distribution.'
)
ON CONFLICT (role_key) DO NOTHING;
--> statement-breakpoint
DELETE FROM public.staff_role_permissions rp
USING public.staff_roles r, public.staff_permissions p
WHERE rp.role_id = r.id
  AND rp.permission_id = p.id
  AND r.role_key = 'globe_play_release_approver'
  AND p.permission_key = 'globe.play.listing.approve';
--> statement-breakpoint
INSERT INTO public.staff_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.staff_roles r
JOIN public.staff_permissions p
  ON p.permission_key IN ('globe.play.listing.read', 'globe.play.listing.approve')
WHERE r.role_key = 'globe_play_listing_approver'
ON CONFLICT DO NOTHING;
