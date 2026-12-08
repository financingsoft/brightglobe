-- DRAFT ONLY — allow the Listing media quarantine lifecycle event.
-- Keep the outbox event allowlist explicit; no wildcard event names.
ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1',
    'artifact.upload.quarantined.v1',
    'listing_media.upload.quarantined.v1'
  ));
