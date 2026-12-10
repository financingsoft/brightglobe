DO $review_rating_required$
BEGIN
  IF EXISTS (
    SELECT 1 FROM marketplace.review_revisions WHERE rating IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot enforce required review ratings: legacy review_revisions rows contain NULL ratings. Reconcile those records before applying this draft migration.'
      USING ERRCODE = '23514';
  END IF;
END;
$review_rating_required$;
--> statement-breakpoint
ALTER TABLE marketplace.review_revisions
  ALTER COLUMN rating SET NOT NULL;
--> statement-breakpoint
ALTER TABLE marketplace.review_revisions
  DROP CONSTRAINT review_revisions_rating_check;
--> statement-breakpoint
ALTER TABLE marketplace.review_revisions
  ADD CONSTRAINT review_revisions_rating_check CHECK (rating BETWEEN 1 AND 5);
--> statement-breakpoint
--> statement-breakpoint
ALTER TABLE marketplace.reviews
  DROP CONSTRAINT reviews_status_check;
--> statement-breakpoint
ALTER TABLE marketplace.reviews
  ADD CONSTRAINT reviews_status_check
  CHECK (status IN ('pending','published','rejected','hidden','removed','withdrawn'));
--> statement-breakpoint
ALTER TABLE marketplace.review_revisions
  ADD COLUMN reviewed_by_staff_principal_id uuid
  REFERENCES public.staff_principals(id) ON DELETE RESTRICT;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION marketplace.guard_review_revision_immutable()
RETURNS trigger LANGUAGE plpgsql AS $review_revision_immutable$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'review revision history cannot be deleted by application roles' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['moderation_status','reviewed_by_canonical_user_id','reviewed_by_staff_principal_id','decision_code','reviewed_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['moderation_status','reviewed_by_canonical_user_id','reviewed_by_staff_principal_id','decision_code','reviewed_at']) THEN
    RAISE EXCEPTION 'review revision content is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.moderation_status <> 'approved' AND EXISTS (
    SELECT 1 FROM marketplace.reviews r WHERE r.published_revision_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'a published review revision cannot lose approval while it is current' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$review_revision_immutable$;
--> statement-breakpoint
CREATE UNIQUE INDEX review_revisions_review_id_id_uidx
  ON marketplace.review_revisions(review_id, id);
--> statement-breakpoint
ALTER TABLE marketplace.app_rating_aggregates
  ADD COLUMN rating_1_count bigint NOT NULL DEFAULT 0,
  ADD COLUMN rating_2_count bigint NOT NULL DEFAULT 0,
  ADD COLUMN rating_3_count bigint NOT NULL DEFAULT 0,
  ADD COLUMN rating_4_count bigint NOT NULL DEFAULT 0,
  ADD COLUMN rating_5_count bigint NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE marketplace.app_rating_aggregates
SET rating_count = 0, rating_sum = 0,
    rating_1_count = 0, rating_2_count = 0, rating_3_count = 0,
    rating_4_count = 0, rating_5_count = 0;
--> statement-breakpoint
INSERT INTO marketplace.app_rating_aggregates (
  app_id, rating_count, rating_sum,
  rating_1_count, rating_2_count, rating_3_count, rating_4_count, rating_5_count
)
SELECT r.app_id,
       count(*)::bigint,
       sum(rr.rating)::bigint,
       count(*) FILTER (WHERE rr.rating = 1)::bigint,
       count(*) FILTER (WHERE rr.rating = 2)::bigint,
       count(*) FILTER (WHERE rr.rating = 3)::bigint,
       count(*) FILTER (WHERE rr.rating = 4)::bigint,
       count(*) FILTER (WHERE rr.rating = 5)::bigint
FROM marketplace.reviews r
JOIN marketplace.review_revisions rr
  ON rr.id = r.published_revision_id AND rr.review_id = r.id
WHERE r.status = 'published'
  AND r.publisher_affiliation = 'none'
  AND rr.moderation_status = 'approved'
  AND rr.rating BETWEEN 1 AND 5
GROUP BY r.app_id
ON CONFLICT (app_id) DO UPDATE SET
  rating_count = EXCLUDED.rating_count,
  rating_sum = EXCLUDED.rating_sum,
  rating_1_count = EXCLUDED.rating_1_count,
  rating_2_count = EXCLUDED.rating_2_count,
  rating_3_count = EXCLUDED.rating_3_count,
  rating_4_count = EXCLUDED.rating_4_count,
  rating_5_count = EXCLUDED.rating_5_count,
  updated_at = now();
--> statement-breakpoint
ALTER TABLE marketplace.app_rating_aggregates
  ADD CONSTRAINT app_rating_aggregates_distribution_check CHECK (
    rating_1_count >= 0 AND rating_2_count >= 0 AND rating_3_count >= 0
    AND rating_4_count >= 0 AND rating_5_count >= 0
    AND rating_count = rating_1_count + rating_2_count + rating_3_count + rating_4_count + rating_5_count
  );
--> statement-breakpoint
CREATE TABLE marketplace.review_moderation_assignments (
  id uuid PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES marketplace.reviews(id) ON DELETE RESTRICT,
  revision_id uuid NOT NULL REFERENCES marketplace.review_revisions(id) ON DELETE RESTRICT,
  reviewer_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  assigned_by_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL DEFAULT 'active',
  assigned_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  reason text NOT NULL,
  CONSTRAINT review_moderation_assignments_review_revision_fk
    FOREIGN KEY (review_id, revision_id)
    REFERENCES marketplace.review_revisions(review_id, id) ON DELETE RESTRICT,
  CONSTRAINT review_moderation_assignments_status_check CHECK (status IN ('active','completed','cancelled')),
  CONSTRAINT review_moderation_assignments_completion_check CHECK ((status = 'active' AND completed_at IS NULL) OR (status <> 'active' AND completed_at IS NOT NULL)),
  CONSTRAINT review_moderation_assignments_reason_check CHECK (length(btrim(reason)) BETWEEN 8 AND 1000),
  CONSTRAINT review_moderation_assignments_self_claim_check CHECK (reviewer_staff_principal_id = assigned_by_staff_principal_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX review_moderation_assignments_one_active_uidx
  ON marketplace.review_moderation_assignments(revision_id) WHERE status = 'active';
CREATE INDEX review_moderation_assignments_reviewer_status_idx
  ON marketplace.review_moderation_assignments(reviewer_staff_principal_id, status, assigned_at);
--> statement-breakpoint
CREATE TABLE marketplace.review_moderation_events (
  id uuid PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES marketplace.reviews(id) ON DELETE RESTRICT,
  revision_id uuid NOT NULL REFERENCES marketplace.review_revisions(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(32) NOT NULL,
  reason_code varchar(48),
  note text,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key varchar(128),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_moderation_events_review_revision_fk
    FOREIGN KEY (review_id, revision_id)
    REFERENCES marketplace.review_revisions(review_id, id) ON DELETE RESTRICT,
  CONSTRAINT review_moderation_events_type_check CHECK (event_type IN ('assigned','finding','approved','rejected','hidden','removed','restored')),
  CONSTRAINT review_moderation_events_reason_check CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'),
  CONSTRAINT review_moderation_events_note_check CHECK (note IS NULL OR length(note) <= 10000),
  CONSTRAINT review_moderation_events_evidence_check CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT review_moderation_events_idempotency_check CHECK (idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128)
);
--> statement-breakpoint
CREATE INDEX review_moderation_events_review_created_idx
  ON marketplace.review_moderation_events(review_id, created_at);
CREATE UNIQUE INDEX review_moderation_events_idempotency_uidx
  ON marketplace.review_moderation_events(review_id, actor_staff_principal_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
--> statement-breakpoint
CREATE TABLE marketplace.review_appeals (
  id uuid PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES marketplace.reviews(id) ON DELETE RESTRICT,
  revision_id uuid NOT NULL REFERENCES marketplace.review_revisions(id) ON DELETE RESTRICT,
  appellant_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL,
  reason text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  status varchar(16) NOT NULL DEFAULT 'open',
  original_decided_by_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  assigned_to_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  assigned_at timestamptz,
  decision_code varchar(48),
  decision_note text,
  decided_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_appeals_review_revision_fk
    FOREIGN KEY (review_id, revision_id)
    REFERENCES marketplace.review_revisions(review_id, id) ON DELETE RESTRICT,
  CONSTRAINT review_appeals_status_check CHECK (status IN ('open','upheld','overturned','withdrawn')),
  CONSTRAINT review_appeals_reason_check CHECK (length(btrim(reason)) BETWEEN 8 AND 5000),
  CONSTRAINT review_appeals_idempotency_check CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT review_appeals_evidence_check CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT review_appeals_assignment_check CHECK ((assigned_to_staff_principal_id IS NULL AND assigned_at IS NULL) OR (assigned_to_staff_principal_id IS NOT NULL AND assigned_at IS NOT NULL)),
  CONSTRAINT review_appeals_decision_check CHECK (
    (status IN ('open','withdrawn') AND decision_code IS NULL AND decision_note IS NULL AND decided_by_staff_principal_id IS NULL AND decided_at IS NULL)
    OR
    (status IN ('upheld','overturned') AND decision_code IS NOT NULL AND decision_note IS NOT NULL
     AND length(btrim(decision_note)) BETWEEN 8 AND 10000
     AND decided_by_staff_principal_id IS NOT NULL AND decided_at IS NOT NULL
     AND decided_by_staff_principal_id <> original_decided_by_staff_principal_id)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX review_appeals_revision_uidx ON marketplace.review_appeals(revision_id);
CREATE UNIQUE INDEX review_appeals_idempotency_uidx ON marketplace.review_appeals(review_id, appellant_canonical_user_id, idempotency_key);
CREATE INDEX review_appeals_status_created_idx ON marketplace.review_appeals(status, created_at);
CREATE INDEX review_appeals_assignee_status_idx ON marketplace.review_appeals(assigned_to_staff_principal_id, status, created_at);
--> statement-breakpoint
CREATE TABLE marketplace.review_appeal_events (
  id uuid PRIMARY KEY,
  appeal_id uuid NOT NULL REFERENCES marketplace.review_appeals(id) ON DELETE RESTRICT,
  actor_type varchar(16) NOT NULL,
  actor_canonical_user_id uuid REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(24) NOT NULL,
  reason_code varchar(48),
  note text,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key varchar(128),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT review_appeal_events_actor_check CHECK (
    (actor_type = 'user' AND actor_canonical_user_id IS NOT NULL AND actor_staff_principal_id IS NULL AND event_type IN ('opened','withdrawn'))
    OR
    (actor_type = 'staff' AND actor_canonical_user_id IS NULL AND actor_staff_principal_id IS NOT NULL AND event_type IN ('assigned','finding','decided'))
  ),
  CONSTRAINT review_appeal_events_type_check CHECK (event_type IN ('opened','assigned','finding','decided','withdrawn')),
  CONSTRAINT review_appeal_events_reason_check CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'),
  CONSTRAINT review_appeal_events_note_check CHECK (note IS NULL OR length(note) <= 10000),
  CONSTRAINT review_appeal_events_evidence_check CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT review_appeal_events_idempotency_check CHECK (idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128)
);
--> statement-breakpoint
CREATE INDEX review_appeal_events_appeal_created_idx ON marketplace.review_appeal_events(appeal_id, created_at);
CREATE UNIQUE INDEX review_appeal_events_user_idempotency_uidx
  ON marketplace.review_appeal_events(appeal_id, actor_canonical_user_id, idempotency_key)
  WHERE actor_type = 'user' AND idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX review_appeal_events_staff_idempotency_uidx
  ON marketplace.review_appeal_events(appeal_id, actor_staff_principal_id, idempotency_key)
  WHERE actor_type = 'staff' AND idempotency_key IS NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION marketplace.reject_review_moderation_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'review moderation and appeal events are append-only' USING ERRCODE = '55000';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER review_moderation_events_append_only
BEFORE UPDATE OR DELETE ON marketplace.review_moderation_events
FOR EACH ROW EXECUTE FUNCTION marketplace.reject_review_moderation_event_mutation();
--> statement-breakpoint
CREATE TRIGGER review_appeal_events_append_only
BEFORE UPDATE OR DELETE ON marketplace.review_appeal_events
FOR EACH ROW EXECUTE FUNCTION marketplace.reject_review_moderation_event_mutation();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION marketplace.guard_review_revision_staff_decision()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.moderation_status IN ('approved','rejected')
     AND (TG_OP = 'INSERT' OR NEW.moderation_status IS DISTINCT FROM OLD.moderation_status) THEN
    IF NEW.reviewed_by_staff_principal_id IS NULL
       OR NEW.reviewed_by_canonical_user_id IS NOT NULL
       OR NEW.reviewed_at IS NULL
       OR NEW.decision_code IS NULL
       OR btrim(NEW.decision_code) = ''
       OR NOT EXISTS (
         SELECT 1 FROM public.staff_principals sp
         WHERE sp.id = NEW.reviewed_by_staff_principal_id AND sp.status = 'active'
       ) THEN
      RAISE EXCEPTION 'review revision decision requires an active Staff Principal and no canonical-user reviewer identity'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER review_revision_staff_decision_guard
BEFORE INSERT OR UPDATE ON marketplace.review_revisions
FOR EACH ROW EXECUTE FUNCTION marketplace.guard_review_revision_staff_decision();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION marketplace.guard_review_appeal_intake()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_author_id uuid;
  v_review_status varchar(20);
  v_revision_status varchar(16);
  v_revision_reviewer uuid;
BEGIN
  SELECT r.canonical_user_id, r.status, rr.moderation_status, rr.reviewed_by_staff_principal_id
    INTO v_author_id, v_review_status, v_revision_status, v_revision_reviewer
  FROM marketplace.reviews r
  JOIN marketplace.review_revisions rr
    ON rr.id = NEW.revision_id AND rr.review_id = r.id
  WHERE r.id = NEW.review_id;
  IF NOT FOUND OR v_author_id <> NEW.appellant_canonical_user_id THEN
    RAISE EXCEPTION 'review appeal must be opened by the review author'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.status <> 'open' OR NEW.decision_code IS NOT NULL OR NEW.decision_note IS NOT NULL
     OR NEW.decided_by_staff_principal_id IS NOT NULL OR NEW.decided_at IS NOT NULL THEN
    RAISE EXCEPTION 'review appeal intake must start open without a staff decision'
      USING ERRCODE = '23514';
  END IF;
  IF v_revision_status = 'rejected' THEN
    IF v_revision_reviewer IS NULL OR NEW.original_decided_by_staff_principal_id <> v_revision_reviewer THEN
      RAISE EXCEPTION 'review appeal original decision-maker must match the rejected revision Staff Principal'
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_review_status IN ('hidden','removed') THEN
    IF NOT EXISTS (
      SELECT 1 FROM marketplace.review_moderation_events e
      WHERE e.review_id = NEW.review_id
        AND e.revision_id = NEW.revision_id
        AND e.actor_staff_principal_id = NEW.original_decided_by_staff_principal_id
        AND e.event_type IN ('hidden','removed')
    ) THEN
      RAISE EXCEPTION 'review appeal original decision-maker must match the enforcement event'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'only rejected, hidden or removed review decisions may be appealed'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER review_appeals_intake_guard
BEFORE INSERT ON marketplace.review_appeals
FOR EACH ROW EXECUTE FUNCTION marketplace.guard_review_appeal_intake();

--> statement-breakpoint
CREATE OR REPLACE FUNCTION marketplace.guard_review_moderation_event_actor()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.staff_principals sp
    WHERE sp.id = NEW.actor_staff_principal_id AND sp.status = 'active'
  ) THEN
    RAISE EXCEPTION 'review moderation events require an active Staff Principal'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER review_moderation_events_actor_guard
BEFORE INSERT ON marketplace.review_moderation_events
FOR EACH ROW EXECUTE FUNCTION marketplace.guard_review_moderation_event_actor();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION marketplace.guard_review_appeal_event_actor()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_appellant_id uuid;
BEGIN
  SELECT appellant_canonical_user_id INTO v_appellant_id
  FROM marketplace.review_appeals WHERE id = NEW.appeal_id;
  IF NEW.actor_type = 'user' THEN
    IF NEW.actor_canonical_user_id IS DISTINCT FROM v_appellant_id
       OR NEW.event_type NOT IN ('opened','withdrawn') THEN
      RAISE EXCEPTION 'review appeal user events are restricted to the appellant'
        USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.actor_type = 'staff' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.staff_principals sp
      WHERE sp.id = NEW.actor_staff_principal_id AND sp.status = 'active'
    ) THEN
      RAISE EXCEPTION 'review appeal staff events require an active Staff Principal'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER review_appeal_events_actor_guard
BEFORE INSERT ON marketplace.review_appeal_events
FOR EACH ROW EXECUTE FUNCTION marketplace.guard_review_appeal_event_actor();
