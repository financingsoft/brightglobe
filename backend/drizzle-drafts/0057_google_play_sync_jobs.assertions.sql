DO $$
DECLARE
  v_job_columns text[];
  v_artifact_columns text[];
BEGIN
  SELECT array_agg(column_name ORDER BY column_name) INTO v_job_columns
  FROM information_schema.columns
  WHERE table_schema='marketplace' AND table_name='google_play_sync_jobs';
  IF NOT (v_job_columns @> ARRAY['id','developer_id','app_id','credential_id','requested_by_canonical_user_id','track','idempotency_key','status','attempt_count','available_at','lease_owner','lease_expires_at','selected_release','last_error_code','completed_at']) THEN
    RAISE EXCEPTION 'Google Play sync job schema is incomplete';
  END IF;
  SELECT array_agg(column_name ORDER BY column_name) INTO v_artifact_columns
  FROM information_schema.columns
  WHERE table_schema='marketplace' AND table_name='google_play_sync_artifacts';
  IF NOT (v_artifact_columns @> ARRAY['sync_job_id','download_id','version_code','apk_type','targeting_info','signing_key_sha256','sha256','object_key','r2_upload_id','status']) THEN
    RAISE EXCEPTION 'Google Play sync artifact schema is incomplete';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='google_play_sync_jobs_idempotency_unique') THEN
    RAISE EXCEPTION 'Google Play sync idempotency uniqueness is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='marketplace.domain_outbox'::regclass AND conname='domain_outbox_event_type_check' AND pg_get_constraintdef(oid) LIKE '%google_play.sync.requested.v1%') THEN
    RAISE EXCEPTION 'Google Play sync outbox event is not allowed';
  END IF;
END $$;
