-- Disposable PostgreSQL behavior checks for OAuth state single-use and credential revocation.
BEGIN;
INSERT INTO public.canonical_users (id) VALUES ('00000000-0000-7000-8000-000000005601');
INSERT INTO marketplace.developers (id, slug, display_name, created_by_canonical_user_id)
VALUES ('00000000-0000-7000-8000-000000005602', 'oauth-fixture-dev', 'OAuth Fixture', '00000000-0000-7000-8000-000000005601');
INSERT INTO marketplace.apps (id, developer_id, slug, app_type, created_by_canonical_user_id)
VALUES ('00000000-0000-7000-8000-000000005603', '00000000-0000-7000-8000-000000005602', 'oauth-fixture-app', 'app', '00000000-0000-7000-8000-000000005601');

INSERT INTO marketplace.google_play_oauth_attempts (
  id, developer_id, app_id, canonical_user_id, package_name, state_hash,
  encrypted_pkce_verifier, expires_at
) VALUES (
  '00000000-0000-7000-8000-000000005604',
  '00000000-0000-7000-8000-000000005602',
  '00000000-0000-7000-8000-000000005603',
  '00000000-0000-7000-8000-000000005601',
  'com.example.oauthfixture',
  repeat('a', 64),
  '{"version":"v1","keyId":"ci-key","iv":"AAAAAAAAAAAAAAAA","ciphertext":"AAAAAAAAAAAAAAAAAAAAAA"}'::jsonb,
  now() + interval '5 minutes'
);

DO $$
DECLARE consumed_count integer;
BEGIN
  WITH consumed AS (
    UPDATE marketplace.google_play_oauth_attempts
    SET consumed_at = now()
    WHERE state_hash = repeat('a', 64) AND consumed_at IS NULL AND expires_at > now()
    RETURNING id
  ) SELECT count(*) INTO consumed_count FROM consumed;
  IF consumed_count <> 1 THEN RAISE EXCEPTION 'First OAuth state consumption must succeed exactly once'; END IF;

  WITH consumed AS (
    UPDATE marketplace.google_play_oauth_attempts
    SET consumed_at = now()
    WHERE state_hash = repeat('a', 64) AND consumed_at IS NULL AND expires_at > now()
    RETURNING id
  ) SELECT count(*) INTO consumed_count FROM consumed;
  IF consumed_count <> 0 THEN RAISE EXCEPTION 'OAuth state replay must not consume a second time'; END IF;
END $$;

INSERT INTO marketplace.google_play_credentials (
  id, developer_id, app_id, package_name, encrypted_refresh_token, scopes, connected_by_canonical_user_id
) VALUES (
  '00000000-0000-7000-8000-000000005605',
  '00000000-0000-7000-8000-000000005602',
  '00000000-0000-7000-8000-000000005603',
  'com.example.oauthfixture',
  '{"version":"v1","keyId":"ci-key","iv":"AAAAAAAAAAAAAAAA","ciphertext":"AAAAAAAAAAAAAAAAAAAAAA"}'::jsonb,
  ARRAY['https://www.googleapis.com/auth/androidpublisher'],
  '00000000-0000-7000-8000-000000005601'
);
UPDATE marketplace.google_play_credentials
SET status='revoked', revoked_at=now(), updated_at=now()
WHERE id='00000000-0000-7000-8000-000000005605';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM marketplace.google_play_credentials WHERE id='00000000-0000-7000-8000-000000005605' AND status='revoked' AND revoked_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Credential revocation must be persisted';
  END IF;
END $$;
ROLLBACK;
