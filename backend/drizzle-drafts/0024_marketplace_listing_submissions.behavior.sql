-- Behavioral assertions for immutable listing submissions.
-- Run after 0022, 0023 and 0024 on disposable PostgreSQL.
DO $behavior$
DECLARE
  v_submission_id uuid := 'b0000000-0000-4000-8000-000000000001';
  v_app_id uuid := '30000000-0000-4000-8000-000000000002';
  v_revision_id uuid := '40000000-0000-4000-8000-000000000003';
  v_actor uuid := '00000000-0000-4000-8000-000000000002';
  v_rejected boolean := false;
  v_revision_immutable_rejected boolean := false;
BEGIN
  INSERT INTO marketplace.apps(
    id, developer_id, slug, app_type, status, created_by_canonical_user_id
  ) VALUES (
    v_app_id, '10000000-0000-4000-8000-000000000001',
    'ci-submission-app', 'app', 'draft', v_actor
  );

  INSERT INTO marketplace.app_listing_revisions(
    id, app_id, revision_number, content_locale, name, description, metadata_checksum
  ) VALUES (
    v_revision_id, v_app_id, 3, 'zh-CN', 'CI App zh-CN',
    'Disposable submission workflow fixture', repeat('c',64)
  );
  INSERT INTO marketplace.app_listing_platform_targets(id, revision_id, platform)
  VALUES ('41000000-0000-4000-8000-000000000003', v_revision_id, 'android');

  INSERT INTO marketplace.app_listing_submissions(
    id, app_id, submission_number, idempotency_key,
    submitted_by_canonical_user_id, status, snapshot, snapshot_checksum,
    revision_count, submitted_at
  ) VALUES (
    v_submission_id, v_app_id, 1, 'ci-submission-key-0001',
    v_actor, 'submitted',
    jsonb_build_object(
      'schemaVersion', 1,
      'app', jsonb_build_object('id', v_app_id),
      'revisions', jsonb_build_array(jsonb_build_object(
        'revisionId', v_revision_id, 'locale', 'zh-CN',
        'revisionNumber', 3, 'metadataChecksum', repeat('c',64)
      ))
    ),
    repeat('b',64), 1, now()
  );
  INSERT INTO marketplace.app_listing_submission_revisions(
    submission_id, revision_id, content_locale, revision_number, metadata_checksum
  ) VALUES (v_submission_id, v_revision_id, 'zh-CN', 3, repeat('c',64));

  UPDATE marketplace.app_listing_revisions
    SET status = 'submitted', submitted_by_canonical_user_id = v_actor, submitted_at = now()
    WHERE id = v_revision_id;
  BEGIN
    UPDATE marketplace.app_listing_revisions SET name = 'tampered snapshot'
      WHERE id = v_revision_id;
  EXCEPTION WHEN check_violation THEN
    v_revision_immutable_rejected := true;
  END;
  IF NOT v_revision_immutable_rejected THEN
    RAISE EXCEPTION 'submitted listing revision content mutation was accepted';
  END IF;

  BEGIN
    UPDATE marketplace.app_listing_submissions
      SET snapshot = '{"tampered":true}'::jsonb
      WHERE id = v_submission_id;
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'submission snapshot mutation was accepted'; END IF;

  v_rejected := false;
  BEGIN
    DELETE FROM marketplace.app_listing_submission_revisions
      WHERE submission_id = v_submission_id AND revision_id = v_revision_id;
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'submission revision membership deletion was accepted'; END IF;

  v_rejected := false;
  UPDATE marketplace.app_listing_submissions
    SET status = 'in_review'
    WHERE id = v_submission_id;
  BEGIN
    UPDATE marketplace.app_listing_submissions
      SET status = 'submitted'
      WHERE id = v_submission_id;
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'invalid submission lifecycle transition was accepted'; END IF;

  RAISE NOTICE 'Marketplace listing submission behavioral assertions passed.';
END;
$behavior$;
