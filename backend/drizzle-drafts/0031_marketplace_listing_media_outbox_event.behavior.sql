-- Exercise the new outbox event type and ensure unknown event types remain rejected.
DO $behavior$
DECLARE
  v_event_id uuid := 'b3100000-0000-4000-8000-000000000001';
  v_rejected boolean := false;
BEGIN
  INSERT INTO marketplace.domain_outbox(
    event_id, event_type, schema_version, aggregate_type, aggregate_id,
    aggregate_version, payload, invalidation_tags, occurred_at
  ) VALUES (
    v_event_id, 'listing_media.upload.quarantined.v1', 1,
    'listing_media_upload_session', 'b3100000-0000-4000-8000-000000000002',
    1, jsonb_build_object('objectVersionId', 'b3100000-0000-4000-8000-000000000003'),
    ARRAY['developer:b3100000-0000-4000-8000-000000000004','listing-media:b3100000-0000-4000-8000-000000000003'],
    now()
  );

  INSERT INTO marketplace.domain_outbox(
    event_id, event_type, schema_version, aggregate_type, aggregate_id,
    aggregate_version, payload, invalidation_tags, occurred_at
  ) VALUES (
    'b3100000-0000-4000-8000-000000000007', 'artifact.upload.quarantined.v1', 1,
    'artifact_upload_session', 'b3100000-0000-4000-8000-000000000008',
    1, '{}'::jsonb, ARRAY['developer:b3100000-0000-4000-8000-000000000004'], now()
  );

  IF NOT EXISTS (
    SELECT 1 FROM marketplace.domain_outbox
    WHERE event_id = v_event_id AND event_type = 'listing_media.upload.quarantined.v1'
  ) OR NOT EXISTS (
    SELECT 1 FROM marketplace.domain_outbox
    WHERE event_type = 'artifact.upload.quarantined.v1'
      AND aggregate_id = 'b3100000-0000-4000-8000-000000000008'
  ) THEN
    RAISE EXCEPTION 'Listing media quarantine event was not persisted';
  END IF;

  BEGIN
    INSERT INTO marketplace.domain_outbox(
      event_id, event_type, schema_version, aggregate_type, aggregate_id,
      aggregate_version, payload, invalidation_tags, occurred_at
    ) VALUES (
      'b3100000-0000-4000-8000-000000000005', 'listing_media.unknown.v1', 1,
      'listing_media_upload_session', 'b3100000-0000-4000-8000-000000000006',
      1, '{}'::jsonb,
      ARRAY['developer:b3100000-0000-4000-8000-000000000004'],
      now()
    );
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Unknown Listing media outbox event type was accepted';
  END IF;
  RAISE NOTICE 'Listing media outbox event behavioral assertions passed.';
END;
$behavior$;
