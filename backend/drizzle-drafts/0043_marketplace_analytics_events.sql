-- DRAFT ONLY. Privacy-minimized marketplace analytics event storage.
-- Do not apply to shared Neon without the separately approved Staging migration
-- rehearsal and migration authorization. No raw IP, precise location, or device
-- fingerprint is stored in this table.

CREATE TABLE marketplace.marketplace_analytics_events (
  event_id uuid PRIMARY KEY,
  event_name varchar(40) NOT NULL,
  schema_version smallint NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  session_id varchar(128),
  canonical_user_id uuid REFERENCES public.canonical_users(id) ON DELETE SET NULL,
  app_id uuid REFERENCES marketplace.apps(id) ON DELETE SET NULL,
  app_version_id uuid REFERENCES marketplace.app_versions(id) ON DELETE SET NULL,
  platform varchar(12) NOT NULL,
  locale varchar(35) NOT NULL,
  coarse_region varchar(2),
  source_surface varchar(24) NOT NULL,
  campaign varchar(80),
  request_id varchar(128),
  bot_classification varchar(12) NOT NULL DEFAULT 'unknown',
  verification_evidence_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT marketplace_analytics_event_name_check
    CHECK (event_name IN ('impression','detail_view','search','search_result_click','bookmark','follow_developer','outbound_store_click','download_authorized','download_started','download_completed','install_verified','review_submitted','report_submitted','release_published')),
  CONSTRAINT marketplace_analytics_schema_version_check CHECK (schema_version = 1),
  CONSTRAINT marketplace_analytics_platform_check CHECK (platform IN ('android','ios','web','unknown')),
  CONSTRAINT marketplace_analytics_locale_check CHECK (locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  CONSTRAINT marketplace_analytics_region_check CHECK (coarse_region IS NULL OR coarse_region ~ '^[A-Z]{2}$'),
  CONSTRAINT marketplace_analytics_surface_check CHECK (source_surface IN ('home','search','category','collection','app_detail','developer','external','unknown')),
  CONSTRAINT marketplace_analytics_bot_check CHECK (bot_classification IN ('human','suspected','bot','unknown')),
  CONSTRAINT marketplace_analytics_install_evidence_check
    CHECK ((event_name = 'install_verified' AND verification_evidence_id IS NOT NULL)
      OR (event_name <> 'install_verified' AND verification_evidence_id IS NULL))
);

CREATE INDEX marketplace_analytics_app_occurred_idx
  ON marketplace.marketplace_analytics_events(app_id, occurred_at);
CREATE INDEX marketplace_analytics_name_occurred_idx
  ON marketplace.marketplace_analytics_events(event_name, occurred_at);
CREATE INDEX marketplace_analytics_user_occurred_idx
  ON marketplace.marketplace_analytics_events(canonical_user_id, occurred_at);
CREATE INDEX marketplace_analytics_received_idx
  ON marketplace.marketplace_analytics_events(received_at);

-- Register narrowly scoped staff analytics permissions. This draft intentionally
-- does not grant either permission to any role; assignments require separate approval.
INSERT INTO public.staff_permissions (id, permission_key, description) VALUES
  ('b1000000-0000-7000-8000-000000000017', 'globe.play.analytics.read', 'Read privacy-minimized aggregate Globe Play platform analytics.'),
  ('b1000000-0000-7000-8000-000000000018', 'globe.play.analytics.export', 'Export privacy-minimized aggregate Globe Play platform analytics.')
ON CONFLICT (permission_key) DO NOTHING;

-- Draft privileges are intentionally omitted until the dedicated Staging API
-- role and its tenant-scoped access path are verified. Never grant public access.
