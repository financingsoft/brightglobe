-- Assertions for the Globe Play listing submission workflow.
-- Run after 0022 source schema, 0023 private role grants and 0024 submission draft.
DO $assertions$
DECLARE
  v_role name := 'brightglobe_play_developer_app';
BEGIN
  IF NOT has_table_privilege(v_role, 'marketplace.app_listing_submissions', 'SELECT')
     OR NOT has_any_column_privilege(v_role, 'marketplace.app_listing_submissions', 'INSERT')
     OR has_table_privilege(v_role, 'marketplace.app_listing_submissions', 'UPDATE')
     OR has_table_privilege(v_role, 'marketplace.app_listing_submissions', 'DELETE') THEN
    RAISE EXCEPTION 'developer role must create/read submission envelopes but never decide or delete them';
  END IF;
  IF NOT has_table_privilege(v_role, 'marketplace.app_listing_submission_revisions', 'SELECT')
     OR NOT has_table_privilege(v_role, 'marketplace.app_listing_submission_revisions', 'INSERT')
     OR has_table_privilege(v_role, 'marketplace.app_listing_submission_revisions', 'UPDATE')
     OR has_table_privilege(v_role, 'marketplace.app_listing_submission_revisions', 'DELETE') THEN
    RAISE EXCEPTION 'submission revision membership must be immutable to developer role';
  END IF;
  IF NOT has_table_privilege(v_role, 'marketplace.apps', 'SELECT')
     OR NOT has_column_privilege(v_role, 'marketplace.apps', 'id', 'INSERT')
     OR NOT has_table_privilege(v_role, 'marketplace.app_listing_revisions', 'SELECT')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'id', 'INSERT')
     OR NOT has_column_privilege(v_role, 'marketplace.apps', 'slug', 'UPDATE')
     OR NOT has_column_privilege(v_role, 'marketplace.apps', 'aggregate_version', 'UPDATE')
     OR has_column_privilege(v_role, 'marketplace.apps', 'status', 'UPDATE') THEN
    RAISE EXCEPTION 'developer role app updates must exclude app lifecycle state';
  END IF;
  IF NOT has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'status', 'UPDATE')
     OR NOT has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'submitted_at', 'UPDATE')
     OR has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'reviewed_by_canonical_user_id', 'UPDATE')
     OR has_column_privilege(v_role, 'marketplace.app_listing_revisions', 'decision_code', 'UPDATE') THEN
    RAISE EXCEPTION 'developer role may submit revisions but cannot write reviewer decisions';
  END IF;
  IF NOT has_table_privilege(v_role, 'marketplace.domain_outbox', 'INSERT')
     OR has_table_privilege(v_role, 'marketplace.domain_outbox', 'UPDATE')
     OR has_table_privilege(v_role, 'marketplace.domain_outbox', 'DELETE') THEN
    RAISE EXCEPTION 'developer role outbox access must be append-only';
  END IF;
  RAISE NOTICE 'Marketplace listing submission privilege assertions passed.';
END;
$assertions$;
