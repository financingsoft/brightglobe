DO $$
DECLARE v_dev name := 'brightglobe_play_developer_app'; v_staff name := 'brightglobe_play_staff_review_app';
BEGIN
  IF NOT has_column_privilege(v_dev, 'marketplace.app_listing_appeals', 'id', 'INSERT')
     OR NOT has_column_privilege(v_dev, 'marketplace.app_listing_appeals', 'reason', 'INSERT')
     OR NOT has_column_privilege(v_dev, 'marketplace.app_listing_appeal_events', 'actor_staff_principal_id', 'INSERT')
     OR NOT has_column_privilege(v_dev, 'marketplace.app_listing_appeals', 'status', 'SELECT')
     OR has_table_privilege(v_dev, 'marketplace.app_listing_appeals', 'UPDATE')
     OR has_table_privilege(v_dev, 'marketplace.app_listing_appeals', 'DELETE')
     OR has_table_privilege(v_dev, 'marketplace.app_listing_appeal_events', 'SELECT')
     OR has_table_privilege(v_dev, 'marketplace.app_listing_appeal_events', 'UPDATE')
     OR has_table_privilege(v_dev, 'marketplace.app_listing_appeal_events', 'DELETE') THEN
    RAISE EXCEPTION 'developer appeal role grants exceed open/read-only outcome scope';
  END IF;
  IF NOT has_table_privilege(v_staff, 'marketplace.app_listing_appeals', 'SELECT')
     OR NOT has_column_privilege(v_staff, 'marketplace.app_listing_appeals', 'assigned_to_staff_principal_id', 'UPDATE')
     OR NOT has_column_privilege(v_staff, 'marketplace.app_listing_appeals', 'assigned_at', 'UPDATE')
     OR NOT has_column_privilege(v_staff, 'marketplace.app_listing_appeals', 'status', 'UPDATE')
     OR NOT has_column_privilege(v_staff, 'marketplace.app_listing_appeal_events', 'id', 'INSERT')
     OR NOT has_column_privilege(v_staff, 'marketplace.app_listing_appeal_events', 'actor_canonical_user_id', 'INSERT')
     OR has_table_privilege(v_staff, 'marketplace.app_listing_appeal_events', 'UPDATE')
     OR has_table_privilege(v_staff, 'marketplace.app_listing_appeal_events', 'DELETE')
     OR NOT has_column_privilege(v_staff, 'marketplace.app_listing_submissions', 'reviewed_by_staff_principal_id', 'UPDATE')
     OR NOT has_column_privilege(v_staff, 'marketplace.app_listing_revisions', 'reviewed_by_staff_principal_id', 'UPDATE')
     OR has_column_privilege(v_staff, 'marketplace.app_listing_submissions', 'snapshot', 'UPDATE') THEN
    RAISE EXCEPTION 'staff appeal role is missing required narrow grants or has excessive access';
  END IF;
END;
$$;
