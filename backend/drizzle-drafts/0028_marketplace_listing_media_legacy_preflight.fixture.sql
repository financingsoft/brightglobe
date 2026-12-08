-- Disposable legacy-data fixture for the 0028 fail-closed preflight test.
-- Applied only to a cloned ephemeral CI database after the 0024 submission behavior fixture.
-- Create a separate draft revision because submitted revisions are intentionally immutable.
-- The object_version_id intentionally has no corresponding Listing media object-version row.
INSERT INTO marketplace.app_listing_revisions (
  id, app_id, revision_number, content_locale, name, description, metadata_checksum
) VALUES (
  '40000000-0000-4000-8000-000000000004',
  '30000000-0000-4000-8000-000000000002',
  4,
  'en-US',
  'Legacy media fixture',
  'Disposable draft revision for historical media migration coverage',
  repeat('d',64)
);

INSERT INTO marketplace.app_listing_revision_media (
  id, revision_id, media_type, object_version_id, alt_text, sort_order
) VALUES (
  '80000000-0000-4000-8000-000000000801',
  '40000000-0000-4000-8000-000000000004',
  'icon',
  '90000000-0000-4000-8000-000000000901',
  'Legacy media row requiring reconciliation',
  0
);
