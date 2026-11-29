-- DRAFT ONLY: Evidence records for Globe Play V1 listing readiness.
-- This migration is deliberately in drizzle-drafts. Do not apply to Neon or production.
-- Requires the existing marketplace schema and revision/media tables.

CREATE TABLE marketplace.app_listing_rights_attestations (
  id uuid PRIMARY KEY,
  revision_id uuid NOT NULL REFERENCES marketplace.app_listing_revisions(id) ON DELETE RESTRICT,
  locale varchar(35) NOT NULL,
  actor_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  policy_version varchar(64) NOT NULL,
  attestation_text_sha256 varchar(64) NOT NULL,
  scope jsonb NOT NULL,
  attested_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_rights_attestation_hash_check CHECK (attestation_text_sha256 ~ '^[a-f0-9]{64}$'),
  CONSTRAINT listing_rights_attestation_scope_check CHECK (jsonb_typeof(scope) = 'object')
);
CREATE INDEX listing_rights_attestation_revision_locale_idx
  ON marketplace.app_listing_rights_attestations(revision_id, locale, attested_at DESC);

CREATE TABLE marketplace.app_listing_media_scan_evidence (
  id uuid PRIMARY KEY,
  revision_media_id uuid NOT NULL REFERENCES marketplace.app_listing_revision_media(id) ON DELETE RESTRICT,
  object_version_id uuid NOT NULL,
  scanner_name varchar(100) NOT NULL,
  scanner_version varchar(100) NOT NULL,
  scan_status varchar(24) NOT NULL,
  evidence_sha256 varchar(64) NOT NULL,
  scanned_at timestamptz NOT NULL,
  valid_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_media_scan_status_check CHECK (scan_status IN ('clean','rejected','error','pending')),
  CONSTRAINT listing_media_scan_hash_check CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$')
);
CREATE INDEX listing_media_scan_media_scanned_idx
  ON marketplace.app_listing_media_scan_evidence(revision_media_id, scanned_at DESC);

ALTER TABLE marketplace.app_listing_platform_targets
  ADD COLUMN device_families jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT listing_platform_device_families_array_check CHECK (jsonb_typeof(device_families) = 'array');

-- Snapshot evidence is immutable membership; references retain IDs and hashes
-- rather than copied private scanner payloads.
CREATE TABLE marketplace.app_listing_submission_evidence (
  submission_id uuid NOT NULL REFERENCES marketplace.app_listing_submissions(id) ON DELETE RESTRICT,
  evidence_type varchar(24) NOT NULL,
  evidence_id uuid NOT NULL,
  evidence_sha256 varchar(64) NOT NULL,
  PRIMARY KEY (submission_id, evidence_type, evidence_id),
  CONSTRAINT listing_submission_evidence_type_check CHECK (evidence_type IN ('rights','media_scan')),
  CONSTRAINT listing_submission_evidence_hash_check CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$')
);
