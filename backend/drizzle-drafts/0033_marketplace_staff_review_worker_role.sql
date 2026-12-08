-- DRAFT ONLY — do not execute against Neon.
-- Dedicated DB boundary for globe-play-staff-review; role creation and credential
-- provisioning require separate operator approval. CI creates this role as NOLOGIN.
-- This role is intentionally separate from brightglobe_play_developer_app and
-- brightglobe_play_public_reader.

GRANT USAGE ON SCHEMA public, marketplace TO brightglobe_play_staff_review_app;

-- Better Auth session verification and TOTP step-up. The role cannot read account
-- credentials, password hashes, email verification tokens, or mutate sessions.
GRANT SELECT (id, name, email, email_verified, image, created_at, updated_at, two_factor_enabled)
  ON TABLE public."user" TO brightglobe_play_staff_review_app;
GRANT SELECT (id, expires_at, token, created_at, updated_at, ip_address, user_agent, user_id)
  ON TABLE public."session" TO brightglobe_play_staff_review_app;
GRANT UPDATE (updated_at) ON TABLE public."session" TO brightglobe_play_staff_review_app;
GRANT SELECT ON TABLE public.two_factor TO brightglobe_play_staff_review_app;
GRANT UPDATE (backup_codes, failed_verification_count, locked_until)
  ON TABLE public.two_factor TO brightglobe_play_staff_review_app;

-- Existing staff principal and server-side RBAC are the only authority source.
GRANT SELECT ON TABLE
  public.staff_principals,
  public.staff_roles,
  public.staff_permissions,
  public.staff_role_permissions,
  public.staff_role_assignments
TO brightglobe_play_staff_review_app;

-- Single-use, session/action-bound step-up grants.
GRANT SELECT ON TABLE public.staff_step_up_grants TO brightglobe_play_staff_review_app;
GRANT INSERT (
  id, staff_principal_id, auth_user_id, session_id, operation,
  token_hash, issued_at, expires_at
) ON TABLE public.staff_step_up_grants TO brightglobe_play_staff_review_app;
GRANT UPDATE (consumed_at) ON TABLE public.staff_step_up_grants TO brightglobe_play_staff_review_app;

-- Staff audit records are append-only from this worker.
GRANT INSERT (
  id, actor_staff_id, subject_staff_id, action, reason, metadata, request_id, created_at
) ON TABLE public.staff_audit_events TO brightglobe_play_staff_review_app;

-- Narrow write scope for atomic reviewer self-claim only. Submitted snapshots
-- remain immutable; only the workflow status can move to in_review.
GRANT SELECT ON TABLE
  marketplace.apps,
  marketplace.app_listing_submissions,
  marketplace.app_listing_submission_revisions,
  marketplace.app_listing_revisions,
  marketplace.app_listing_revision_categories,
  marketplace.app_listing_revision_media,
  marketplace.app_listing_platform_targets,
  marketplace.app_listing_review_assignments,
  marketplace.app_listing_review_events
TO brightglobe_play_staff_review_app;
GRANT INSERT ON TABLE marketplace.app_listing_review_assignments
  TO brightglobe_play_staff_review_app;
GRANT INSERT ON TABLE marketplace.app_listing_review_events
  TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, reviewed_at, decision_code, decision_note, updated_at)
  ON TABLE marketplace.app_listing_submissions TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, reviewed_at, decision_code, decision_note, updated_at)
  ON TABLE marketplace.app_listing_revisions TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, completed_at)
  ON TABLE marketplace.app_listing_review_assignments TO brightglobe_play_staff_review_app;
GRANT INSERT (
  id, app_id, revision_number, content_locale, name, tagline, description,
  website_url, privacy_policy_url, support_url, content_rating,
  privacy_disclosure, rights_confirmed, metadata_checksum, status,
  created_at, updated_at
) ON TABLE marketplace.app_listing_revisions TO brightglobe_play_staff_review_app;
GRANT INSERT (revision_id, category_id)
  ON TABLE marketplace.app_listing_revision_categories TO brightglobe_play_staff_review_app;
GRANT INSERT (
  id, revision_id, media_type, object_version_id, alt_text, sort_order, created_at
) ON TABLE marketplace.app_listing_revision_media TO brightglobe_play_staff_review_app;
GRANT INSERT (
  id, revision_id, platform, architecture, minimum_os_version, maximum_os_version,
  availability_status, region_allowlist, device_families
) ON TABLE marketplace.app_listing_platform_targets TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, completed_at) ON TABLE marketplace.app_listing_review_assignments
  TO brightglobe_play_staff_review_app;

-- Explicitly absent: developer membership/invitation writes, submission snapshot
-- writes, listing/revision writes, artifact or release mutation, public projection
-- writes, outbox writes, BG/BD ledgers, DDL, role management, DELETE and TRUNCATE.
