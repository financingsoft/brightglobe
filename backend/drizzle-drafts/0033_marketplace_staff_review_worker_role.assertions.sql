DO $assertions$
DECLARE
  v_role name := 'brightglobe_play_staff_review_app';
BEGIN
  IF NOT has_schema_privilege(v_role, 'marketplace', 'USAGE')
     OR NOT has_column_privilege(v_role, 'public."user"', 'id', 'SELECT')
     OR NOT has_column_privilege(v_role, 'public."user"', 'two_factor_enabled', 'SELECT')
     OR has_column_privilege(v_role, 'public."user"', 'email', 'UPDATE')
     OR NOT has_column_privilege(v_role, 'public."session"', 'token', 'SELECT')
     OR NOT has_column_privilege(v_role, 'public."session"', 'user_id', 'SELECT')
     OR has_column_privilege(v_role, 'public."session"', 'token', 'UPDATE')
     OR NOT has_table_privilege(v_role, 'public.staff_principals', 'SELECT')
     OR NOT has_table_privilege(v_role, 'public.staff_role_assignments', 'SELECT')
     OR NOT has_table_privilege(v_role, 'marketplace.app_listing_submissions', 'SELECT')
     OR NOT has_table_privilege(v_role, 'marketplace.app_listing_review_events', 'SELECT')
     OR NOT has_table_privilege(v_role, 'marketplace.app_listing_revisions', 'SELECT')
     OR NOT has_table_privilege(v_role, 'marketplace.app_listing_submission_revisions', 'SELECT') THEN
    RAISE EXCEPTION 'Staff review role is missing a required read grant';
  END IF;

  IF NOT has_column_privilege(v_role, 'public.two_factor', 'secret', 'SELECT')
     OR NOT has_column_privilege(v_role, 'public.two_factor', 'backup_codes', 'SELECT')
     OR NOT has_column_privilege(v_role, 'public.two_factor', 'backup_codes', 'UPDATE')
     OR has_column_privilege(v_role, 'public.two_factor', 'secret', 'UPDATE') THEN
    RAISE EXCEPTION 'TOTP access must be limited to verification and backup-code rotation';
  END IF;

  IF NOT has_column_privilege(v_role, 'public.staff_step_up_grants', 'token_hash', 'SELECT')
     OR NOT has_column_privilege(v_role, 'public.staff_step_up_grants', 'consumed_at', 'UPDATE')
     OR has_column_privilege(v_role, 'public.staff_step_up_grants', 'token_hash', 'UPDATE')
     OR has_table_privilege(v_role, 'public.staff_step_up_grants', 'DELETE') THEN
    RAISE EXCEPTION 'Step-up grants must be readable and single-use without token mutation';
  END IF;

  IF NOT has_column_privilege(v_role, 'public.staff_audit_events', 'action', 'INSERT')
     OR has_table_privilege(v_role, 'public.staff_audit_events', 'SELECT')
     OR has_table_privilege(v_role, 'public.staff_audit_events', 'UPDATE')
     OR has_table_privilege(v_role, 'public.staff_audit_events', 'DELETE') THEN
    RAISE EXCEPTION 'Staff audit events must be insert-only';
  END IF;

  IF NOT has_table_privilege(v_role, 'marketplace.apps', 'SELECT')
     OR NOT has_table_privilege(v_role, 'marketplace.app_listing_review_assignments', 'SELECT')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_review_assignments', 'submission_id', 'INSERT')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_review_events', 'event_type', 'INSERT')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_review_events', 'idempotency_key', 'INSERT')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_submissions', 'status', 'UPDATE')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_submissions', 'decision_code', 'UPDATE')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'status', 'UPDATE')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_review_assignments', 'completed_at', 'UPDATE')
     OR has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'name', 'UPDATE')
     OR has_column_privilege(v_role, 'marketplace.app_listing_submissions', 'snapshot', 'UPDATE')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'id', 'INSERT')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'name', 'INSERT')
     OR has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'reviewed_by_canonical_user_id', 'INSERT')
     OR has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'submitted_by_canonical_user_id', 'INSERT')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_revision_categories', 'revision_id', 'INSERT')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_revision_media', 'revision_id', 'INSERT')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_platform_targets', 'revision_id', 'INSERT')
     OR has_table_privilege(v_role, 'marketplace.app_listing_revision_categories', 'DELETE')
     OR has_table_privilege(v_role, 'marketplace.app_listing_revision_media', 'DELETE')
     OR has_table_privilege(v_role, 'marketplace.app_listing_platform_targets', 'DELETE')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_review_assignments', 'completed_at', 'UPDATE')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_submissions', 'snapshot', 'SELECT')
     OR has_column_privilege(v_role, 'marketplace.app_listing_submissions', 'snapshot', 'UPDATE')
     OR has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'name', 'UPDATE')
     OR has_table_privilege(v_role, 'marketplace.app_listing_revisions', 'UPDATE')
     OR has_table_privilege(v_role, 'marketplace.app_listing_review_assignments', 'DELETE')
     OR has_table_privilege(v_role, 'marketplace.app_listing_review_events', 'UPDATE')
     OR has_table_privilege(v_role, 'marketplace.app_listing_review_events', 'DELETE')
     OR has_table_privilege(v_role, 'marketplace.developer_memberships', 'SELECT')
     OR has_table_privilege(v_role, 'marketplace.domain_outbox', 'INSERT') THEN
    RAISE EXCEPTION 'Staff review role exceeds the narrow reviewer-claim write scope';
  END IF;

  IF has_schema_privilege(v_role, 'marketplace', 'CREATE')
     OR has_database_privilege(v_role, current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'Staff review role must not have DDL privileges';
  END IF;
  RAISE NOTICE 'Staff review Worker least-privilege assertions passed.';
END;
$assertions$;
