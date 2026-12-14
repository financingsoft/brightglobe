DO $$
DECLARE
  attempt_columns text[];
  credential_columns text[];
BEGIN
  SELECT array_agg(column_name ORDER BY column_name) INTO attempt_columns
  FROM information_schema.columns
  WHERE table_schema = 'marketplace' AND table_name = 'google_play_oauth_attempts';
  IF attempt_columns IS NULL OR NOT (attempt_columns @> ARRAY['state_hash','encrypted_pkce_verifier','expires_at','consumed_at','canonical_user_id','developer_id','app_id','package_name']) THEN
    RAISE EXCEPTION 'Google Play OAuth attempt schema is incomplete';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'marketplace' AND table_name = 'google_play_oauth_attempts'
      AND column_name IN ('state','pkce_verifier','authorization_code')
  ) THEN
    RAISE EXCEPTION 'OAuth attempt schema must not store raw state, verifier or authorization code';
  END IF;
  SELECT array_agg(column_name ORDER BY column_name) INTO credential_columns
  FROM information_schema.columns
  WHERE table_schema = 'marketplace' AND table_name = 'google_play_credentials';
  IF credential_columns IS NULL OR NOT (credential_columns @> ARRAY['encrypted_refresh_token','developer_id','app_id','package_name','scopes','status','revoked_at']) THEN
    RAISE EXCEPTION 'Google Play credential schema is incomplete';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'marketplace' AND table_name = 'google_play_credentials'
      AND column_name IN ('refresh_token','access_token','client_secret')
  ) THEN
    RAISE EXCEPTION 'Google Play credentials must never persist plaintext tokens or OAuth client secrets';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='google_play_oauth_attempts_state_hash_uidx') THEN
    RAISE EXCEPTION 'OAuth state hash must be unique';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname='marketplace' AND indexname='google_play_credentials_developer_app_unique') THEN
    RAISE EXCEPTION 'Google Play credentials must be unique per developer/app';
  END IF;
END $$;
