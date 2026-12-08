-- DRAFT ONLY — canonical listing rights and platform compatibility fields.
-- Apply only after contract review and disposable PostgreSQL validation.
ALTER TABLE marketplace.app_listing_revisions
  ADD COLUMN rights_confirmed boolean NOT NULL DEFAULT false;
ALTER TABLE marketplace.app_listing_platform_targets
  ADD COLUMN device_families jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE marketplace.app_listing_platform_targets
  ADD CONSTRAINT app_listing_platform_targets_device_families_check
  CHECK (
    jsonb_typeof(device_families) = 'array'
    AND jsonb_array_length(device_families) BETWEEN 0 AND 6
    AND device_families <@ '["phone","tablet","desktop","tv","wearable","automotive"]'::jsonb
  );
