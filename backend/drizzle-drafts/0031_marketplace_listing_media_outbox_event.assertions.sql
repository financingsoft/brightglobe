DO $assertions$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_definition
  FROM pg_constraint
  WHERE conname = 'domain_outbox_event_type_check'
    AND conrelid = 'marketplace.domain_outbox'::regclass;
  IF v_definition IS NULL
     OR position('app.projection.upsert.v1' IN v_definition) = 0
     OR position('app.projection.delete.v1' IN v_definition) = 0
     OR position('review.projection.upsert.v1' IN v_definition) = 0
     OR position('review.projection.delete.v1' IN v_definition) = 0
     OR position('listing.submitted.v1' IN v_definition) = 0
     OR position('artifact.upload.quarantined.v1' IN v_definition) = 0
     OR position('listing_media.upload.quarantined.v1' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'domain outbox event allowlist must retain listing submission and include listing media quarantine';
  END IF;
  RAISE NOTICE 'Listing media outbox event allowlist assertion passed.';
END;
$assertions$;
