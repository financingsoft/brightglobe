-- Google Play OAuth state and encrypted credential persistence.
-- Draft-only: do not apply to shared Neon, Staging, or Production.
-- Depends on the Marketplace source schema and canonical identity foundation.

CREATE TABLE IF NOT EXISTS marketplace.google_play_oauth_attempts (
  id uuid PRIMARY KEY,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  app_id uuid NOT NULL REFERENCES marketplace.apps(id) ON DELETE RESTRICT,
  canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  package_name varchar(255) NOT NULL,
  state_hash varchar(64) NOT NULL UNIQUE,
  encrypted_pkce_verifier jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT google_play_oauth_attempts_state_hash_check CHECK (length(state_hash) = 64 AND state_hash !~ '[^a-f0-9]'),
  CONSTRAINT google_play_oauth_attempts_package_check CHECK (length(btrim(package_name)) BETWEEN 3 AND 255),
  CONSTRAINT google_play_oauth_attempts_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT google_play_oauth_attempts_verifier_envelope_check CHECK (encrypted_pkce_verifier ?& ARRAY['version','keyId','iv','ciphertext'])
);
CREATE INDEX IF NOT EXISTS google_play_oauth_attempts_expiry_idx ON marketplace.google_play_oauth_attempts(expires_at);
CREATE INDEX IF NOT EXISTS google_play_oauth_attempts_app_created_idx ON marketplace.google_play_oauth_attempts(developer_id, app_id, created_at);

CREATE TABLE IF NOT EXISTS marketplace.google_play_credentials (
  id uuid PRIMARY KEY,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  app_id uuid NOT NULL REFERENCES marketplace.apps(id) ON DELETE RESTRICT,
  package_name varchar(255) NOT NULL,
  encrypted_refresh_token jsonb NOT NULL,
  scopes text[] NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active',
  connected_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  connected_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_token_refresh_at timestamptz,
  CONSTRAINT google_play_credentials_package_check CHECK (length(btrim(package_name)) BETWEEN 3 AND 255),
  CONSTRAINT google_play_credentials_status_check CHECK (status IN ('active','revoked','reauthorization_required')),
  CONSTRAINT google_play_credentials_revocation_check CHECK ((status = 'revoked' AND revoked_at IS NOT NULL) OR (status <> 'revoked' AND revoked_at IS NULL)),
  CONSTRAINT google_play_credentials_envelope_check CHECK (encrypted_refresh_token ?& ARRAY['version','keyId','iv','ciphertext']),
  CONSTRAINT google_play_credentials_scopes_check CHECK (cardinality(scopes) > 0 AND 'https://www.googleapis.com/auth/androidpublisher' = ANY(scopes)),
  CONSTRAINT google_play_credentials_developer_app_unique UNIQUE (developer_id, app_id)
);
CREATE INDEX IF NOT EXISTS google_play_credentials_status_updated_idx ON marketplace.google_play_credentials(status, updated_at);
