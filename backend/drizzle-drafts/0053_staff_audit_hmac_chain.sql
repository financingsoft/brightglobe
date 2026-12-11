-- Round 10: HMAC hash chain for the existing append-only staff audit log.
-- Legacy rows remain unchained and are not represented as cryptographically verified.
BEGIN;

ALTER TABLE public.staff_audit_events
  ADD COLUMN IF NOT EXISTS chain_sequence bigint,
  ADD COLUMN IF NOT EXISTS previous_hash varchar(64),
  ADD COLUMN IF NOT EXISTS event_hash varchar(64),
  ADD COLUMN IF NOT EXISTS key_id varchar(64);

ALTER TABLE public.staff_audit_events
  DROP CONSTRAINT IF EXISTS staff_audit_events_chain_shape_check;
ALTER TABLE public.staff_audit_events
  ADD CONSTRAINT staff_audit_events_chain_shape_check CHECK (
    (chain_sequence IS NULL AND previous_hash IS NULL AND event_hash IS NULL AND key_id IS NULL)
    OR (
      chain_sequence IS NOT NULL
      AND chain_sequence > 0
      AND previous_hash IS NOT NULL
      AND event_hash IS NOT NULL
      AND key_id IS NOT NULL
      AND length(previous_hash) = 64
      AND previous_hash !~ '[^a-f0-9]'
      AND length(event_hash) = 64
      AND event_hash !~ '[^a-f0-9]'
      AND length(key_id) BETWEEN 1 AND 64
      AND key_id !~ '[^A-Za-z0-9._-]'
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS staff_audit_events_chain_sequence_uidx
  ON public.staff_audit_events (chain_sequence)
  WHERE chain_sequence IS NOT NULL;

COMMENT ON COLUMN public.staff_audit_events.chain_sequence IS
  'Monotonic sequence for the HMAC-verifiable audit chain; NULL marks legacy pre-chain events.';
COMMENT ON COLUMN public.staff_audit_events.previous_hash IS
  'Previous event HMAC-SHA256; the first chained event uses 64 zeroes as the genesis hash.';
COMMENT ON COLUMN public.staff_audit_events.event_hash IS
  'HMAC-SHA256 over the canonical event payload, chain sequence, previous hash and key ID.';
COMMENT ON COLUMN public.staff_audit_events.key_id IS
  'Identifier of the HMAC key used; key material is held only in Worker secrets.';

CREATE OR REPLACE FUNCTION public.require_staff_audit_hmac_chain()
RETURNS trigger LANGUAGE plpgsql AS $staff_audit$
BEGIN
  IF NEW.chain_sequence IS NULL
     OR NEW.previous_hash IS NULL
     OR NEW.event_hash IS NULL
     OR NEW.key_id IS NULL THEN
    RAISE EXCEPTION 'New staff audit events must be HMAC chained' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$staff_audit$;

DROP TRIGGER IF EXISTS staff_audit_events_require_chain ON public.staff_audit_events;
CREATE TRIGGER staff_audit_events_require_chain
  BEFORE INSERT ON public.staff_audit_events
  FOR EACH ROW EXECUTE FUNCTION public.require_staff_audit_hmac_chain();

-- The existing staff_audit_events_append_only trigger remains in force.
COMMIT;

      AND event_hash ~ '^[a-f0-9]{64}$'
      AND key_id ~ '^[A-Za-z0-9._-]{1,64}$'
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS staff_audit_events_chain_sequence_uidx
  ON public.staff_audit_events (chain_sequence)
  WHERE chain_sequence IS NOT NULL;

COMMENT ON COLUMN public.staff_audit_events.chain_sequence IS
  'Monotonic sequence for the HMAC-verifiable audit chain; NULL marks legacy pre-chain events.';
COMMENT ON COLUMN public.staff_audit_events.previous_hash IS
  'Previous event HMAC-SHA256; the first chained event uses 64 zeroes as the genesis hash.';
COMMENT ON COLUMN public.staff_audit_events.event_hash IS
  'HMAC-SHA256 over the canonical event payload, chain sequence, previous hash and key ID.';
COMMENT ON COLUMN public.staff_audit_events.key_id IS
  'Identifier of the HMAC key used; key material is held only in Worker secrets.';

CREATE OR REPLACE FUNCTION public.require_staff_audit_hmac_chain()
RETURNS trigger LANGUAGE plpgsql AS $staff_audit$
BEGIN
  IF NEW.chain_sequence IS NULL
     OR NEW.previous_hash IS NULL
     OR NEW.event_hash IS NULL
     OR NEW.key_id IS NULL THEN
    RAISE EXCEPTION 'New staff audit events must be HMAC chained' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$staff_audit$;

DROP TRIGGER IF EXISTS staff_audit_events_require_chain ON public.staff_audit_events;
CREATE TRIGGER staff_audit_events_require_chain
  BEFORE INSERT ON public.staff_audit_events
  FOR EACH ROW EXECUTE FUNCTION public.require_staff_audit_hmac_chain();

-- The existing staff_audit_events_append_only trigger remains in force.
COMMIT;
