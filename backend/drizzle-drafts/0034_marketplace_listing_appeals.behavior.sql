-- Behavioral checks for the listing appeal lifecycle.
-- Run after 0022–0034 draft migrations on disposable PostgreSQL only.
DO $behavior$
DECLARE
  v_staff_id uuid := 'b0000000-0000-7000-8000-000000000099';
  v_appeal_id uuid := 'b1000000-0000-7000-8000-000000000001';
  v_event_id uuid := 'b2000000-0000-7000-8000-000000000001';
  v_rejected boolean := false;
BEGIN
  INSERT INTO public.canonical_users(id)
  VALUES ('00000000-0000-4000-8000-000000000003')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public."user"(id, name, email, email_verified, two_factor_enabled)
  VALUES ('appeal-ci-staff', 'Appeal CI Staff', 'appeal-ci-staff@example.invalid', true, true)
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.staff_principals(id, auth_user_id, status, display_label)
  VALUES (v_staff_id, 'appeal-ci-staff', 'active', 'Appeal CI Reviewer')
  ON CONFLICT (id) DO NOTHING;

  UPDATE marketplace.app_listing_submissions
  SET status = 'rejected',
      reviewed_by_staff_principal_id = v_staff_id,
      reviewed_at = now(),
      decision_code = 'ci.rejected',
      decision_note = 'Disposable CI rejection fixture.',
      updated_at = now()
  WHERE id = 'b0000000-0000-4000-8000-000000000001';

  INSERT INTO marketplace.app_listing_appeals(
    id, submission_id, app_id, developer_id, appellant_canonical_user_id,
    idempotency_key, reason, evidence
  ) VALUES (
    v_appeal_id,
    'b0000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
    'ci-appeal-idempotency-0001',
    'The rejection did not address the evidence submitted with this listing.',
    '{"evidenceRef":"ci://appeal/evidence"}'::jsonb
  );

  INSERT INTO marketplace.app_listing_appeal_events(
    id, appeal_id, actor_type, actor_canonical_user_id, event_type,
    note, evidence, idempotency_key
  ) VALUES (
    v_event_id, v_appeal_id, 'developer',
    '00000000-0000-4000-8000-000000000002',
    'opened', 'Appeal opened by the developer owner.',
    '{}'::jsonb, 'ci-appeal-event-key-0001'
  );

  BEGIN
    UPDATE marketplace.app_listing_appeal_events
    SET note = 'tampered'
    WHERE id = v_event_id;
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'listing appeal event mutation was accepted';
  END IF;

  v_rejected := false;
  BEGIN
    INSERT INTO marketplace.app_listing_appeal_events(
      id, appeal_id, actor_type, actor_canonical_user_id, event_type, note
    ) VALUES (
      'b2000000-0000-7000-8000-000000000002', v_appeal_id, 'developer',
      '00000000-0000-4000-8000-000000000002', 'decided',
      'A developer must not forge a staff decision.'
    );
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'developer-forged staff appeal decision event was accepted';
  END IF;

  v_rejected := false;
  BEGIN
    INSERT INTO marketplace.app_listing_appeals(
      id, submission_id, app_id, developer_id, appellant_canonical_user_id,
      idempotency_key, reason, evidence
    ) VALUES (
      'b1000000-0000-7000-8000-000000000002',
      'b0000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000002',
      '10000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000003',
      'ci-appeal-idempotency-0002',
      'A non-member must not appeal this listing submission.',
      '{}'::jsonb
    );
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'appeal by a non-member was accepted';
  END IF;

  UPDATE marketplace.app_listing_appeals
  SET status = 'overturned',
      decision_code = 'ci.appeal_overturned',
      decision_note = 'The rejection is overturned; submit a fresh editable revision.',
      decided_by_staff_principal_id = v_staff_id,
      decided_at = now(),
      updated_at = now()
  WHERE id = v_appeal_id;

  UPDATE marketplace.app_listing_submissions
  SET status = 'changes_requested',
      reviewed_by_staff_principal_id = v_staff_id,
      reviewed_at = now(),
      decision_code = 'appeal_overturned',
      decision_note = 'The appeal is upheld and a new draft is required.',
      updated_at = now()
  WHERE id = 'b0000000-0000-4000-8000-000000000001';

  RAISE NOTICE 'Marketplace listing appeal behavioral assertions passed.';
END;
$behavior$;
SET ROLE brightglobe_play_developer_app;
DO $developer_actor_guard$
BEGIN
  BEGIN
    INSERT INTO marketplace.app_listing_appeal_events(
      id, appeal_id, actor_type, actor_staff_principal_id, event_type, note
    ) VALUES (
      'b2000000-0000-7000-8000-000000000003',
      'b1000000-0000-7000-8000-000000000001',
      'staff',
      'b0000000-0000-7000-8000-000000000099',
      'decided',
      'A developer database role must not forge a staff decision.'
    );
    RAISE EXCEPTION 'developer Worker forged a staff appeal event';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    RAISE NOTICE 'Developer role actor guard rejected a forged staff event.';
  END;
END;
$developer_actor_guard$;
RESET ROLE;

SET ROLE brightglobe_play_staff_review_app;
DO $staff_actor_guard$
BEGIN
  BEGIN
    INSERT INTO marketplace.app_listing_appeal_events(
      id, appeal_id, actor_type, actor_canonical_user_id, event_type, note
    ) VALUES (
      'b2000000-0000-7000-8000-000000000004',
      'b1000000-0000-7000-8000-000000000001',
      'developer',
      '00000000-0000-4000-8000-000000000002',
      'opened',
      'A staff database role must not forge a developer event.'
    );
    RAISE EXCEPTION 'Staff Review Worker forged a developer appeal event';
  EXCEPTION WHEN SQLSTATE '42501' THEN
    RAISE NOTICE 'Staff role actor guard rejected a forged developer event.';
  END;
END;
$staff_actor_guard$;
RESET ROLE;

