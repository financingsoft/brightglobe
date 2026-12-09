-- DRAFT ONLY — Globe Play listing appeals.
-- Apply only to disposable PostgreSQL until Staging migration approval.
-- Staff decisions continue to use the existing dedicated Staff Review Worker.
-- The developer Worker may open and read only the public-facing appeal status.

ALTER TABLE marketplace.app_listing_submissions
  ADD COLUMN reviewed_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT;
ALTER TABLE marketplace.app_listing_revisions
  ADD COLUMN reviewed_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT;

ALTER TABLE marketplace.app_listing_submissions
  ADD CONSTRAINT app_listing_submissions_staff_decision_identity_check
  CHECK (
    status NOT IN ('changes_requested','approved','rejected')
    OR (reviewed_by_staff_principal_id IS NOT NULL AND reviewed_by_canonical_user_id IS NULL)
  ) NOT VALID;
ALTER TABLE marketplace.app_listing_revisions
  ADD CONSTRAINT app_listing_revisions_staff_decision_identity_check
  CHECK (
    status NOT IN ('approved','rejected')
    OR (reviewed_by_staff_principal_id IS NOT NULL AND reviewed_by_canonical_user_id IS NULL)
  ) NOT VALID;

-- Permit only the staff reviewer identity field to change alongside the
-- existing review lifecycle metadata; submitted content remains immutable.
CREATE OR REPLACE FUNCTION marketplace.guard_listing_revision_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'submitted listing revisions cannot be deleted' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' AND
     (to_jsonb(NEW) - ARRAY['status','submitted_by_canonical_user_id','reviewed_by_canonical_user_id','reviewed_by_staff_principal_id','decision_code','decision_note','submitted_at','reviewed_at','published_at','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','submitted_by_canonical_user_id','reviewed_by_canonical_user_id','reviewed_by_staff_principal_id','decision_code','decision_note','submitted_at','reviewed_at','published_at','updated_at']) THEN
    RAISE EXCEPTION 'submitted listing revision content is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- Replace the legacy canonical-user reviewer guard. A staff principal is the
-- authoritative reviewer identity; never overload a canonical end-user ID.


CREATE TABLE marketplace.app_listing_appeals (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES marketplace.app_listing_submissions(id) ON DELETE RESTRICT,
  app_id uuid NOT NULL REFERENCES marketplace.apps(id) ON DELETE RESTRICT,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  appellant_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL,
  reason text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  status varchar(16) NOT NULL DEFAULT 'open',
  assigned_to_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  assigned_at timestamptz,
  decision_code varchar(48),
  decision_note text,
  decided_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_listing_appeals_status_check CHECK (status IN ('open','upheld','overturned','withdrawn')),
  CONSTRAINT app_listing_appeals_reason_check CHECK (length(btrim(reason)) BETWEEN 8 AND 5000),
  CONSTRAINT app_listing_appeals_idempotency_check CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT app_listing_appeals_evidence_check CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT app_listing_appeals_assignment_check CHECK ((assigned_to_staff_principal_id IS NULL AND assigned_at IS NULL) OR (assigned_to_staff_principal_id IS NOT NULL AND assigned_at IS NOT NULL)),
  CONSTRAINT app_listing_appeals_decision_check CHECK (
    (status IN ('open','withdrawn') AND decision_code IS NULL AND decision_note IS NULL AND decided_by_staff_principal_id IS NULL AND decided_at IS NULL)
    OR
    (status IN ('upheld','overturned') AND decision_code IS NOT NULL AND decision_note IS NOT NULL AND length(btrim(decision_note)) BETWEEN 8 AND 10000 AND decided_by_staff_principal_id IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT app_listing_appeals_submission_uidx UNIQUE (submission_id),
  CONSTRAINT app_listing_appeals_idempotency_uidx UNIQUE (submission_id, idempotency_key)
);
CREATE INDEX app_listing_appeals_status_created_idx ON marketplace.app_listing_appeals(status, created_at DESC);
CREATE INDEX app_listing_appeals_assignee_status_idx ON marketplace.app_listing_appeals(assigned_to_staff_principal_id, status, created_at DESC);
CREATE INDEX app_listing_appeals_developer_created_idx ON marketplace.app_listing_appeals(developer_id, created_at DESC);

CREATE OR REPLACE FUNCTION marketplace.guard_listing_submission_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'listing submission history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','reviewed_by_canonical_user_id','reviewed_by_staff_principal_id','reviewed_at','decision_code','decision_note','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','reviewed_by_canonical_user_id','reviewed_by_staff_principal_id','reviewed_at','decision_code','decision_note','updated_at']) THEN
    RAISE EXCEPTION 'listing submission snapshot is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'submitted' AND NEW.status IN ('in_review','changes_requested','approved','rejected','withdrawn')) OR
    (OLD.status = 'in_review' AND NEW.status IN ('changes_requested','approved','rejected','withdrawn')) OR
    (OLD.status = 'rejected' AND NEW.status = 'changes_requested' AND EXISTS (
      SELECT 1 FROM marketplace.app_listing_appeals a
      WHERE a.submission_id = OLD.id
        AND a.status = 'overturned'
        AND a.decided_by_staff_principal_id = NEW.reviewed_by_staff_principal_id
    ))
  ) THEN
    RAISE EXCEPTION 'invalid listing submission state transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IN ('changes_requested','approved','rejected') AND
     (NEW.reviewed_by_staff_principal_id IS NULL OR NEW.reviewed_at IS NULL OR
      NEW.decision_code IS NULL OR btrim(NEW.decision_code) = '') THEN
    RAISE EXCEPTION 'listing review decision requires a staff principal, timestamp and reason code' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION marketplace.guard_listing_appeal_intake()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'open' OR NEW.decision_code IS NOT NULL OR NEW.decision_note IS NOT NULL
     OR NEW.decided_by_staff_principal_id IS NOT NULL OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'developer appeal intake must start open without staff decision fields'
      USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM marketplace.app_listing_submissions s
    JOIN marketplace.apps a ON a.id = s.app_id
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE s.id = NEW.submission_id
      AND s.app_id = NEW.app_id
      AND s.status = 'rejected'
      AND a.developer_id = NEW.developer_id
      AND m.canonical_user_id = NEW.appellant_canonical_user_id
      AND m.status = 'active'
      AND m.role IN ('owner','admin')
  ) THEN
    RAISE EXCEPTION 'appeal must be opened by an active developer owner/admin for their rejected listing submission'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_listing_appeals_intake_guard
  BEFORE INSERT ON marketplace.app_listing_appeals
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_appeal_intake();

CREATE TABLE marketplace.app_listing_appeal_events (
  id uuid PRIMARY KEY,
  appeal_id uuid NOT NULL REFERENCES marketplace.app_listing_appeals(id) ON DELETE RESTRICT,
  actor_type varchar(16) NOT NULL,
  actor_canonical_user_id uuid REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(24) NOT NULL,
  reason_code varchar(48),
  note text,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key varchar(128),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_listing_appeal_events_actor_check CHECK (
    (actor_type = 'developer' AND actor_canonical_user_id IS NOT NULL AND actor_staff_principal_id IS NULL AND event_type IN ('opened','withdrawn'))
    OR
    (actor_type = 'staff' AND actor_canonical_user_id IS NULL AND actor_staff_principal_id IS NOT NULL AND event_type IN ('assigned','finding','decided'))
  ),
  CONSTRAINT app_listing_appeal_events_type_check CHECK (event_type IN ('opened','assigned','finding','decided','withdrawn')),
  CONSTRAINT app_listing_appeal_events_reason_check CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'),
  CONSTRAINT app_listing_appeal_events_note_check CHECK (note IS NULL OR length(note) <= 10000),
  CONSTRAINT app_listing_appeal_events_evidence_check CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT app_listing_appeal_events_idempotency_check CHECK (idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128)
);
CREATE INDEX app_listing_appeal_events_appeal_created_idx
  ON marketplace.app_listing_appeal_events(appeal_id, created_at);
CREATE UNIQUE INDEX app_listing_appeal_events_developer_idempotency_uidx
  ON marketplace.app_listing_appeal_events(appeal_id, actor_canonical_user_id, idempotency_key)
  WHERE actor_type = 'developer' AND idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX app_listing_appeal_events_staff_idempotency_uidx
  ON marketplace.app_listing_appeal_events(appeal_id, actor_staff_principal_id, idempotency_key)
  WHERE actor_type = 'staff' AND idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION marketplace.guard_listing_appeal_event_actor()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'brightglobe_play_developer_app' THEN
    IF NEW.actor_type <> 'developer' OR NEW.actor_staff_principal_id IS NOT NULL
       OR NEW.actor_canonical_user_id IS NULL OR NEW.event_type <> 'opened'
       OR NOT EXISTS (
         SELECT 1
         FROM marketplace.app_listing_appeals a
         JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
         WHERE a.id = NEW.appeal_id
           AND m.canonical_user_id = NEW.actor_canonical_user_id
           AND m.status = 'active'
           AND m.role IN ('owner','admin')
       ) THEN
      RAISE EXCEPTION 'developer Worker may only append its authenticated owner/admin appeal-opened event'
        USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'brightglobe_play_staff_review_app' THEN
    IF NEW.actor_type <> 'staff' OR NEW.actor_canonical_user_id IS NOT NULL
       OR NEW.actor_staff_principal_id IS NULL OR NEW.event_type NOT IN ('assigned','finding','decided')
       OR NOT EXISTS (
         SELECT 1 FROM public.staff_principals sp
         WHERE sp.id = NEW.actor_staff_principal_id AND sp.status = 'active'
       ) THEN
      RAISE EXCEPTION 'Staff Review Worker may only append events for its active server-resolved staff principal'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_listing_appeal_events_actor_guard
  BEFORE INSERT ON marketplace.app_listing_appeal_events
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_appeal_event_actor();

CREATE OR REPLACE FUNCTION marketplace.reject_listing_appeal_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'listing appeal events are append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER app_listing_appeal_events_append_only
  BEFORE UPDATE OR DELETE ON marketplace.app_listing_appeal_events
  FOR EACH ROW EXECUTE FUNCTION marketplace.reject_listing_appeal_event_mutation();

-- Developer role: may open an appeal and read only its public-facing outcome.
-- It cannot read staff notes/evidence, decide, withdraw staff events or mutate
-- appeal state after submission.
GRANT SELECT (
  id, submission_id, app_id, developer_id, appellant_canonical_user_id,
  idempotency_key, reason, evidence, status, decision_code, decision_note, decided_at, created_at, updated_at
) ON TABLE marketplace.app_listing_appeals TO brightglobe_play_developer_app;
GRANT INSERT (
  id, submission_id, app_id, developer_id, appellant_canonical_user_id,
  idempotency_key, reason, evidence, status, created_at, updated_at
) ON TABLE marketplace.app_listing_appeals TO brightglobe_play_developer_app;
GRANT INSERT (
  id, appeal_id, actor_type, actor_canonical_user_id, actor_staff_principal_id,
  event_type, reason_code, note, evidence, idempotency_key, created_at
) ON TABLE marketplace.app_listing_appeal_events TO brightglobe_play_developer_app;

-- Staff review role: full private case evidence read, narrow outcome updates,
-- and append-only staff events. No delete or event mutation.
GRANT SELECT ON TABLE marketplace.app_listing_appeals, marketplace.app_listing_appeal_events
  TO brightglobe_play_staff_review_app;
GRANT INSERT (
  id, appeal_id, actor_type, actor_canonical_user_id, actor_staff_principal_id,
  event_type, reason_code, note, evidence, idempotency_key, created_at
) ON TABLE marketplace.app_listing_appeal_events TO brightglobe_play_staff_review_app;
GRANT UPDATE (
  assigned_to_staff_principal_id, assigned_at, status, decision_code, decision_note, decided_by_staff_principal_id, decided_at, updated_at
) ON TABLE marketplace.app_listing_appeals TO brightglobe_play_staff_review_app;
GRANT UPDATE (reviewed_by_staff_principal_id, reviewed_at, decision_code, decision_note, updated_at)
  ON TABLE marketplace.app_listing_submissions TO brightglobe_play_staff_review_app;
GRANT UPDATE (reviewed_by_staff_principal_id, reviewed_at, decision_code, decision_note, updated_at)
  ON TABLE marketplace.app_listing_revisions TO brightglobe_play_staff_review_app;
