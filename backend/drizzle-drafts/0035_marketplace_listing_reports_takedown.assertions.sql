DO $$
DECLARE
  v_reports regclass := to_regclass('marketplace.app_listing_reports');
  v_events regclass := to_regclass('marketplace.app_listing_report_events');
  v_apps regclass := to_regclass('marketplace.apps');
  v_outbox regclass := to_regclass('marketplace.domain_outbox');
BEGIN
  IF v_reports IS NULL OR v_events IS NULL OR v_apps IS NULL OR v_outbox IS NULL THEN
    RAISE EXCEPTION 'Listing report/takedown source tables are missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = v_reports AND conname = 'app_listing_reports_copyright_check'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = v_reports AND conname = 'app_listing_reports_resolution_check'
  ) THEN
    RAISE EXCEPTION 'Copyright notice or report resolution constraints are missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = v_events AND tgname = 'app_listing_report_events_append_only' AND NOT tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = v_apps AND tgname = 'apps_takedown_pointer_guard' AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Append-only report ledger or app takedown pointer guard is missing';
  END IF;
  IF NOT has_table_privilege('brightglobe_play_staff_review_app', v_reports, 'SELECT')
     OR NOT has_table_privilege('brightglobe_play_staff_review_app', v_events, 'SELECT')
     OR NOT has_any_column_privilege('brightglobe_play_staff_review_app', v_events, 'INSERT')
     OR NOT has_column_privilege('brightglobe_play_staff_review_app', v_reports, 'status', 'UPDATE')
     OR NOT has_column_privilege('brightglobe_play_staff_review_app', v_apps, 'takedown_report_id', 'UPDATE')
     OR NOT has_any_column_privilege('brightglobe_play_staff_review_app', v_outbox, 'INSERT') THEN
    RAISE EXCEPTION 'Staff Review Worker is missing narrow report/takedown permissions';
  END IF;
  IF has_table_privilege('brightglobe_play_staff_review_app', v_events, 'UPDATE')
     OR has_table_privilege('brightglobe_play_staff_review_app', v_events, 'DELETE')
     OR has_column_privilege('brightglobe_play_staff_review_app', v_reports, 'details', 'UPDATE')
     OR has_column_privilege('brightglobe_play_staff_review_app', v_reports, 'copyright_notice', 'UPDATE') THEN
    RAISE EXCEPTION 'Staff Review Worker can mutate immutable report evidence or events';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.staff_permissions WHERE permission_key = 'globe.play.appeal.read'
     ) OR NOT EXISTS (
       SELECT 1 FROM public.staff_permissions WHERE permission_key = 'globe.play.appeal.decide'
     ) OR NOT EXISTS (
       SELECT 1 FROM public.staff_role_permissions rp
       JOIN public.staff_roles r ON r.id = rp.role_id
       JOIN public.staff_permissions p ON p.id = rp.permission_id
       WHERE r.role_key = 'globe_play_appeal_approver' AND p.permission_key = 'globe.play.appeal.decide'
     ) OR position('globe.play.appeal.decide' in pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conrelid = 'public.staff_step_up_grants'::regclass AND conname = 'staff_step_up_operation_check'))) = 0
     OR EXISTS (
       SELECT 1 FROM public.staff_role_permissions rp
       JOIN public.staff_roles r ON r.id = rp.role_id
       JOIN public.staff_permissions p ON p.id = rp.permission_id
       WHERE r.role_key = 'globe_play_appeal_approver'
         AND p.permission_key IN ('globe.play.listing.approve','globe.play.listing.review','globe.play.report.review','globe.play.listing.takedown')
     )
     OR EXISTS (
       SELECT 1 FROM public.staff_role_permissions rp
       JOIN public.staff_roles r ON r.id = rp.role_id
       JOIN public.staff_permissions p ON p.id = rp.permission_id
       WHERE r.role_key = 'globe_play_listing_approver' AND p.permission_key = 'globe.play.appeal.decide'
     ) THEN
    RAISE EXCEPTION 'Appeal decision requires a dedicated RBAC capability and action-bound step-up operation';
  END IF;
  IF has_table_privilege('brightglobe_play_developer_app', v_reports, 'SELECT')
     OR has_table_privilege('brightglobe_play_developer_app', v_reports, 'INSERT')
     OR has_table_privilege('brightglobe_play_developer_app', v_events, 'SELECT')
     OR has_table_privilege('brightglobe_play_developer_app', v_events, 'INSERT') THEN
    RAISE EXCEPTION 'Developer Worker must not access private user reports or copyright notices';
  END IF;
  RAISE NOTICE 'Marketplace listing reports, copyright privacy and takedown privilege assertions passed.';
END;
$$;
