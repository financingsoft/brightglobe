-- DRAFT ONLY — run after 0048 on disposable PostgreSQL.
DO $$
BEGIN
  IF NOT has_table_privilege('brightglobe_play_staff_review_app', 'marketplace.app_artifact_security_reviews', 'SELECT')
     OR NOT has_table_privilege('brightglobe_play_staff_review_app', 'marketplace.app_artifact_security_reviews', 'INSERT')
     OR NOT has_column_privilege('brightglobe_play_staff_review_app', 'marketplace.app_artifact_security_reviews', 'status', 'UPDATE') THEN
    RAISE EXCEPTION 'staff review role is missing artifact security review access';
  END IF;
  IF has_table_privilege('brightglobe_play_staff_review_app', 'marketplace.app_artifact_security_review_events', 'UPDATE')
     OR has_table_privilege('brightglobe_play_staff_review_app', 'marketplace.app_artifact_security_review_events', 'DELETE') THEN
    RAISE EXCEPTION 'artifact security review events must remain append-only';
  END IF;
  IF has_table_privilege('brightglobe_play_staff_review_app', 'marketplace.app_release_events', 'UPDATE')
     OR has_table_privilege('brightglobe_play_staff_review_app', 'marketplace.app_release_events', 'DELETE') THEN
    RAISE EXCEPTION 'release events must remain append-only';
  END IF;
  IF NOT has_column_privilege('brightglobe_play_staff_review_app', 'marketplace.app_artifacts', 'signer_fingerprint', 'UPDATE')
     OR has_column_privilege('brightglobe_play_staff_review_app', 'marketplace.app_artifacts', 'sha256', 'UPDATE') THEN
    RAISE EXCEPTION 'staff review artifact update columns are too broad or incomplete';
  END IF;
  IF NOT has_table_privilege('brightglobe_play_public_reader', 'marketplace.app_releases', 'SELECT')
     OR NOT has_table_privilege('brightglobe_play_public_reader', 'marketplace.app_release_tracks', 'SELECT')
     OR NOT has_table_privilege('brightglobe_play_public_reader', 'marketplace.storage_object_versions', 'SELECT') THEN
    RAISE EXCEPTION 'public reader is missing approved release metadata reads';
  END IF;
  IF has_table_privilege('brightglobe_play_public_reader', 'marketplace.app_releases', 'UPDATE')
     OR has_table_privilege('brightglobe_play_public_reader', 'marketplace.app_artifacts', 'UPDATE') THEN
    RAISE EXCEPTION 'public reader must remain read-only';
  END IF;
END
$$;
