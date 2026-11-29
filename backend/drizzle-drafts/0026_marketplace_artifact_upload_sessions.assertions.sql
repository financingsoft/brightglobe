-- Static privilege and schema assertions for the private artifact intake migration.
DO $assertions$
DECLARE
  v_constraint text;
BEGIN
  IF to_regclass('marketplace.app_artifact_upload_sessions') IS NULL THEN
    RAISE EXCEPTION 'artifact upload session table is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'marketplace' AND table_name = 'app_artifacts'
      AND column_name = 'upload_session_id'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'marketplace.app_artifacts'::regclass
      AND conname = 'app_artifacts_upload_session_id_fkey'
  ) THEN
    RAISE EXCEPTION 'trusted artifact upload-session provenance link is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'marketplace' AND table_name = 'app_versions'
      AND column_name = 'package_identifier'
  ) THEN
    RAISE EXCEPTION 'Android package identifier declaration column is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'app_versions_package_identifier_check'
  ) THEN
    RAISE EXCEPTION 'Android package identifier constraint is missing';
  END IF;
  IF to_regclass('marketplace.storage_object_versions') IS NULL THEN
    RAISE EXCEPTION 'storage object version registry is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'storage_object_versions_guard' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'storage object version guard is missing';
  END IF;
  IF to_regclass('marketplace.app_artifact_upload_parts') IS NULL THEN
    RAISE EXCEPTION 'artifact upload part receipt table is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'app_artifact_upload_parts_guard' AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'artifact upload part receipt guard is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'app_artifact_upload_sessions_initial_state_guard'
      AND NOT tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'app_artifact_upload_sessions_immutable_guard'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'artifact upload session lifecycle guards are missing';
  END IF;
  IF NOT has_table_privilege('brightglobe_play_developer_app', 'marketplace.app_versions', 'INSERT')
     OR NOT has_table_privilege('brightglobe_play_developer_app', 'marketplace.app_versions', 'SELECT') THEN
    RAISE EXCEPTION 'developer Worker lacks the scoped app version metadata privileges';
  END IF;
  IF NOT has_table_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_sessions', 'SELECT')
     OR NOT has_table_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_sessions', 'INSERT') THEN
    RAISE EXCEPTION 'developer Worker lacks artifact upload session read/insert privileges';
  END IF;
  IF NOT has_column_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_sessions', 'status', 'UPDATE')
     OR NOT has_column_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_sessions', 'object_etag', 'UPDATE')
     OR NOT has_column_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_sessions', 'completed_at', 'UPDATE') THEN
    RAISE EXCEPTION 'developer Worker lacks the narrow upload lifecycle update privileges';
  END IF;
  IF NOT has_table_privilege('brightglobe_play_developer_app', 'marketplace.storage_object_versions', 'SELECT')
     OR NOT has_table_privilege('brightglobe_play_developer_app', 'marketplace.storage_object_versions', 'INSERT')
     OR NOT has_column_privilege('brightglobe_play_developer_app', 'marketplace.storage_object_versions', 'status', 'UPDATE')
     OR has_column_privilege('brightglobe_play_developer_app', 'marketplace.storage_object_versions', 'sha256', 'UPDATE') THEN
    RAISE EXCEPTION 'developer Worker storage object version privileges are incorrect';
  END IF;
  IF NOT has_table_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_parts', 'SELECT')
     OR NOT has_table_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_parts', 'INSERT')
     OR NOT has_column_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_parts', 'etag', 'UPDATE')
     OR has_table_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_parts', 'DELETE') THEN
    RAISE EXCEPTION 'developer Worker multipart part receipt privileges are incorrect';
  END IF;
  IF has_table_privilege('brightglobe_play_developer_app', 'marketplace.app_artifacts', 'INSERT')
     OR has_table_privilege('brightglobe_play_developer_app', 'marketplace.distribution_sources', 'INSERT')
     OR has_table_privilege('brightglobe_play_developer_app', 'marketplace.app_artifact_upload_sessions', 'DELETE') THEN
    RAISE EXCEPTION 'developer Worker was granted artifact approval/distribution or destructive upload privileges';
  END IF;
  SELECT pg_get_constraintdef(oid) INTO v_constraint
  FROM pg_constraint
  WHERE conrelid = 'marketplace.domain_outbox'::regclass
    AND conname = 'domain_outbox_event_type_check';
  IF v_constraint IS NULL OR position('artifact.upload.quarantined.v1' IN v_constraint) = 0 THEN
    RAISE EXCEPTION 'artifact quarantine outbox event is not permitted';
  END IF;
  RAISE NOTICE 'Marketplace artifact intake static assertions passed.';
END;
$assertions$;
