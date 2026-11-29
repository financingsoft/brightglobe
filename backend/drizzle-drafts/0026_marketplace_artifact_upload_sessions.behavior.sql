-- Behavioral assertions for the artifact upload quarantine migration.
-- Requires the fixtures created by 0022_marketplace_source_schema.behavior.sql.
DO $behavior$
DECLARE
  v_unauthorized_rejected boolean := false;
  v_package_change_rejected boolean := false;
  v_provenance_mutation_rejected boolean := false;
  v_invalid_transition_rejected boolean := false;
  v_size_mismatch_rejected boolean := false;
  v_wrong_part_size_rejected boolean := false;
  v_wrong_part_uploader_rejected boolean := false;
  v_part_after_complete_rejected boolean := false;
BEGIN
  INSERT INTO public.canonical_users(id) VALUES ('00000000-0000-4000-8000-000000000003') ON CONFLICT (id) DO NOTHING;
  -- Owner transferred to canonical user 2 by the preceding fixture.
  INSERT INTO marketplace.app_versions(
    id, app_id, platform, version_name, package_identifier, version_code, status, created_by_canonical_user_id
  ) VALUES (
    '60000000-0000-4000-8000-000000000003',
    '30000000-0000-4000-8000-000000000001',
    'android', '1.1.0', 'com.example.ci', '2', 'draft',
    '00000000-0000-4000-8000-000000000002'
  );


  BEGIN
    INSERT INTO marketplace.app_versions(
      id, app_id, platform, version_name, package_identifier, version_code, status, created_by_canonical_user_id
    ) VALUES (
      '60000000-0000-4000-8000-000000000004',
      '30000000-0000-4000-8000-000000000001',
      'android', '1.2.0', 'com.example.changed', '3', 'draft',
      '00000000-0000-4000-8000-000000000002'
    );
  EXCEPTION WHEN check_violation THEN
    v_package_change_rejected := true;
  END;
  IF NOT v_package_change_rejected THEN RAISE EXCEPTION 'Android package identifier changed across versions'; END IF;

  BEGIN
    INSERT INTO marketplace.app_versions(
      id, app_id, platform, version_name, package_identifier, version_code, status, created_by_canonical_user_id
    ) VALUES (
      '60000000-0000-4000-8000-000000000005',
      '30000000-0000-4000-8000-000000000001',
      'android', '1.2.0', 'com.example.unauthorized', '3', 'draft',
      '00000000-0000-4000-8000-000000000003'
    );
  EXCEPTION WHEN check_violation THEN
    v_unauthorized_rejected := true;
  END;
  IF NOT v_unauthorized_rejected THEN RAISE EXCEPTION 'inactive/non-owner publisher member created a version'; END IF;

  INSERT INTO marketplace.storage_object_versions(
    id, storage_provider, bucket_name, object_key, expected_size_bytes, content_type, status
  ) VALUES (
    '72000000-0000-4000-8000-000000000006', 'r2', 'globe-play-artifacts-quarantine-ci',
    'quarantine/ci.apk', 1, 'application/vnd.android.package-archive', 'uploading'
  );

  INSERT INTO marketplace.app_artifact_upload_sessions(
    id, app_version_id, developer_id, uploaded_by_canonical_user_id, idempotency_key,
    object_key, r2_upload_id, storage_object_version_id, original_file_name,
    declared_mime, expected_size_bytes, claimed_sha256, part_size_bytes,
    expected_part_count, expires_at
  ) VALUES (
    '72000000-0000-4000-8000-000000000001',
    '60000000-0000-4000-8000-000000000003',
    '10000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
    'ci-artifact-upload-key-0001',
    'quarantine/ci/app/version/upload.apk',
    'ci-r2-multipart-upload',
    '73000000-0000-4000-8000-000000000001',
    'release.apk',
    'application/vnd.android.package-archive',
    1,
    repeat('c', 64),
    8388608,
    1,
    now() + interval '24 hours'
  );

  INSERT INTO marketplace.app_artifact_upload_parts(
    upload_session_id, part_number, uploaded_by_canonical_user_id, etag, size_bytes
  ) VALUES (
    '72000000-0000-4000-8000-000000000001', 1,
    '00000000-0000-4000-8000-000000000002', 'ci-part-etag', 1
  );
  UPDATE marketplace.app_artifact_upload_parts
  SET etag = 'ci-retried-part-etag', updated_at = now()
  WHERE upload_session_id = '72000000-0000-4000-8000-000000000001' AND part_number = 1;

  BEGIN
    INSERT INTO marketplace.app_artifact_upload_parts(
      upload_session_id, part_number, uploaded_by_canonical_user_id, etag, size_bytes
    ) VALUES (
      '72000000-0000-4000-8000-000000000001', 1,
      '00000000-0000-4000-8000-000000000002', 'wrong-size-etag', 2
    );
  EXCEPTION WHEN check_violation THEN
    v_wrong_part_size_rejected := true;
  END;
  IF NOT v_wrong_part_size_rejected THEN RAISE EXCEPTION 'incorrect multipart part size was accepted'; END IF;

  BEGIN
    INSERT INTO marketplace.app_artifact_upload_parts(
      upload_session_id, part_number, uploaded_by_canonical_user_id, etag, size_bytes
    ) VALUES (
      '72000000-0000-4000-8000-000000000001', 1,
      '00000000-0000-4000-8000-000000000001', 'wrong-uploader-etag', 1
    );
  EXCEPTION WHEN check_violation THEN
    v_wrong_part_uploader_rejected := true;
  END;
  IF NOT v_wrong_part_uploader_rejected THEN RAISE EXCEPTION 'part receipt accepted a different uploader'; END IF;

  UPDATE marketplace.storage_object_versions
  SET status = 'quarantined', object_etag = 'ci-object-etag', size_bytes = 1, updated_at = now()
  WHERE id = '72000000-0000-4000-8000-000000000006';
  UPDATE marketplace.app_artifact_upload_sessions
  SET status = 'uploaded_quarantined', object_etag = 'ci-object-etag',
      uploaded_size_bytes = 1, completed_at = now()
  WHERE id = '72000000-0000-4000-8000-000000000001';

  BEGIN
    UPDATE marketplace.app_artifact_upload_sessions
    SET claimed_sha256 = repeat('d', 64)
    WHERE id = '72000000-0000-4000-8000-000000000001';
  EXCEPTION WHEN check_violation THEN
    v_provenance_mutation_rejected := true;
  END;
  IF NOT v_provenance_mutation_rejected THEN
    RAISE EXCEPTION 'artifact upload provenance mutation was accepted';
  END IF;

  BEGIN
    UPDATE marketplace.app_artifact_upload_parts
    SET etag = 'late-part-mutation'
    WHERE upload_session_id = '72000000-0000-4000-8000-000000000001' AND part_number = 1;
  EXCEPTION WHEN check_violation THEN
    v_part_after_complete_rejected := true;
  END;
  IF NOT v_part_after_complete_rejected THEN
    RAISE EXCEPTION 'multipart part receipt remained mutable after quarantine completion';
  END IF;

  BEGIN
    UPDATE marketplace.app_artifact_upload_sessions
    SET status = 'approved'
    WHERE id = '72000000-0000-4000-8000-000000000001';
  EXCEPTION WHEN check_violation THEN
    v_invalid_transition_rejected := true;
  END;
  IF NOT v_invalid_transition_rejected THEN
    RAISE EXCEPTION 'artifact upload session accepted an approval shortcut';
  END IF;

  BEGIN
    INSERT INTO marketplace.app_artifact_upload_sessions(
      id, app_version_id, developer_id, uploaded_by_canonical_user_id, idempotency_key,
      object_key, r2_upload_id, storage_object_version_id, original_file_name,
      declared_mime, expected_size_bytes, claimed_sha256, part_size_bytes,
      expected_part_count, expires_at
    ) VALUES (
      '72000000-0000-4000-8000-000000000002',
      '60000000-0000-4000-8000-000000000003',
      '10000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
      'ci-artifact-upload-key-0002',
      'quarantine/ci/app/version/wrong-size.apk',
      'ci-r2-multipart-upload-2',
      '73000000-0000-4000-8000-000000000002',
      'wrong-size.apk',
      'application/vnd.android.package-archive',
      1,
      repeat('e', 64),
      8388608,
      2,
      now() + interval '24 hours'
    );
  EXCEPTION WHEN check_violation THEN
    v_size_mismatch_rejected := true;
  END;
  IF NOT v_size_mismatch_rejected THEN
    RAISE EXCEPTION 'inconsistent expected part count was accepted';
  END IF;

  IF (SELECT etag FROM marketplace.app_artifact_upload_parts
      WHERE upload_session_id = '72000000-0000-4000-8000-000000000001' AND part_number = 1)
      <> 'ci-retried-part-etag' THEN
    RAISE EXCEPTION 'part retry did not replace the previous R2 ETag';
  END IF;

  IF EXISTS (
    SELECT 1 FROM marketplace.app_artifacts
    WHERE storage_object_version_id = '73000000-0000-4000-8000-000000000001'
  ) THEN
    RAISE EXCEPTION 'quarantine upload created an app_artifacts approval record prematurely';
  END IF;
  RAISE NOTICE 'Marketplace artifact intake behavioral assertions passed.';
END;
$behavior$;
