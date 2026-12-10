DO $assertions$
DECLARE v_count integer; v_def text;
BEGIN
  SELECT count(*) INTO v_count FROM information_schema.tables
  WHERE table_schema='marketplace'
    AND table_name IN ('review_enforcement_requests','publisher_responses','publisher_response_revisions');
  IF v_count <> 3 THEN RAISE EXCEPTION 'Expected three enforcement/publisher response tables; found %',v_count; END IF;

  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
  WHERE conrelid='marketplace.review_enforcement_requests'::regclass
    AND conname='review_enforcement_requests_decision_check';
  IF v_def IS NULL OR position('approved_by_staff_principal_id <> requested_by_staff_principal_id' IN v_def)=0 THEN
    RAISE EXCEPTION 'Published-review enforcement must require a distinct second Staff Principal';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='review_enforcement_requests_idempotency_uidx') THEN
    RAISE EXCEPTION 'Enforcement request idempotency index is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='publisher_responses_review_uidx') THEN
    RAISE EXCEPTION 'Only one publisher response per review must be enforced';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='publisher_response_revisions_number_uidx') THEN
    RAISE EXCEPTION 'Publisher response revision numbering uniqueness is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='marketplace.publisher_responses'::regclass AND conname='publisher_responses_published_revision_fk') THEN
    RAISE EXCEPTION 'Published response revision pointer foreign key is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='marketplace.publisher_responses'::regclass AND conname='publisher_responses_pending_revision_fk') THEN
    RAISE EXCEPTION 'Pending response revision pointer foreign key is missing';
  END IF;

  IF NOT has_table_privilege('brightglobe_play_developer_app','marketplace.publisher_responses','SELECT')
     OR NOT has_table_privilege('brightglobe_play_developer_app','marketplace.publisher_response_revisions','SELECT')
     OR NOT has_column_privilege('brightglobe_play_developer_app','marketplace.publisher_responses','pending_revision_id','UPDATE')
     OR NOT has_column_privilege('brightglobe_play_developer_app','marketplace.publisher_response_revisions','body','INSERT') THEN
    RAISE EXCEPTION 'Developer Worker publisher response grants are incomplete';
  END IF;
  IF has_table_privilege('brightglobe_play_developer_app','marketplace.reviews','UPDATE') THEN
    RAISE EXCEPTION 'Developer Worker must not mutate user review rows while authoring publisher responses';
  END IF;
  IF NOT has_table_privilege('brightglobe_play_staff_review_app','marketplace.publisher_responses','SELECT')
     OR NOT has_column_privilege('brightglobe_play_staff_review_app','marketplace.reviews','updated_at','UPDATE')
     OR NOT has_column_privilege('brightglobe_play_staff_review_app','marketplace.publisher_responses','published_revision_id','UPDATE')
     OR NOT has_column_privilege('brightglobe_play_staff_review_app','marketplace.publisher_response_revisions','moderation_status','UPDATE') THEN
    RAISE EXCEPTION 'Staff Worker publisher response moderation grants are incomplete';
  END IF;
  RAISE NOTICE 'Review enforcement and publisher response schema/grant assertions passed.';
END;
$assertions$;
