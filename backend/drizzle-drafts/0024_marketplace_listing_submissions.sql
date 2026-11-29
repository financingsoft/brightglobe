-- DRAFT ONLY — Globe Play developer listing submission workflow.
-- Apply only to disposable PostgreSQL for migration/behavioral validation.
-- Do not promote to backend/drizzle or execute against Neon without a separate
-- reviewed migration plan and explicit Staging approval.
-- Prerequisite: 0022_marketplace_source_schema.sql and 0023 role grants.

CREATE TABLE marketplace.app_listing_submissions (
  id uuid PRIMARY KEY,
  app_id uuid NOT NULL REFERENCES marketplace.apps(id) ON DELETE RESTRICT,
  submission_number integer NOT NULL,
  idempotency_key varchar(128) NOT NULL,
  submitted_by_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  status varchar(24) NOT NULL DEFAULT 'submitted',
  snapshot jsonb NOT NULL,
  snapshot_checksum varchar(64) NOT NULL,
  revision_count smallint NOT NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by_canonical_user_id uuid REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  decision_code varchar(40),
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_listing_submissions_number_check CHECK (submission_number > 0),
  CONSTRAINT app_listing_submissions_status_check CHECK (status IN ('submitted','in_review','changes_requested','approved','rejected','withdrawn')),
  CONSTRAINT app_listing_submissions_checksum_check CHECK (snapshot_checksum ~ '^[a-f0-9]{64}$'),
  CONSTRAINT app_listing_submissions_revision_count_check CHECK (revision_count BETWEEN 1 AND 8),
  CONSTRAINT app_listing_submissions_snapshot_shape_check CHECK (jsonb_typeof(snapshot) = 'object' AND snapshot ? 'revisions' AND jsonb_typeof(snapshot->'revisions') = 'array' AND jsonb_array_length(snapshot->'revisions') = revision_count),
  CONSTRAINT app_listing_submissions_idempotency_check CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT app_listing_submissions_app_number_uidx UNIQUE (app_id, submission_number),
  CONSTRAINT app_listing_submissions_app_idempotency_uidx UNIQUE (app_id, idempotency_key)
);
CREATE INDEX app_listing_submissions_app_status_created_idx
  ON marketplace.app_listing_submissions(app_id, status, created_at DESC);
CREATE UNIQUE INDEX app_listing_submissions_one_open_uidx
  ON marketplace.app_listing_submissions(app_id)
  WHERE status IN ('submitted','in_review');
CREATE UNIQUE INDEX app_listing_revisions_one_draft_locale_uidx
  ON marketplace.app_listing_revisions(app_id, content_locale)
  WHERE status = 'draft';

CREATE OR REPLACE FUNCTION marketplace.guard_listing_submission_initial_state()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.status <> 'submitted' OR NEW.reviewed_by_canonical_user_id IS NOT NULL
     OR NEW.reviewed_at IS NOT NULL OR NEW.decision_code IS NOT NULL OR NEW.decision_note IS NOT NULL THEN
    RAISE EXCEPTION 'new listing submissions must start in submitted state without reviewer fields' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    JOIN marketplace.developer_memberships m ON m.developer_id = a.developer_id
    WHERE a.id = NEW.app_id AND a.status = 'draft'
      AND m.canonical_user_id = NEW.submitted_by_canonical_user_id
      AND m.status = 'active' AND m.role IN ('owner','admin','release_manager')
  ) THEN
    RAISE EXCEPTION 'listing submitter must be an active authorized member of the owning developer organization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_listing_submissions_initial_state_guard
  BEFORE INSERT ON marketplace.app_listing_submissions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_submission_initial_state();



CREATE TABLE marketplace.app_listing_submission_revisions (
  submission_id uuid NOT NULL REFERENCES marketplace.app_listing_submissions(id) ON DELETE RESTRICT,
  revision_id uuid NOT NULL REFERENCES marketplace.app_listing_revisions(id) ON DELETE RESTRICT,
  content_locale varchar(35) NOT NULL,
  revision_number integer NOT NULL,
  metadata_checksum varchar(64) NOT NULL,
  CONSTRAINT app_listing_submission_revisions_pk PRIMARY KEY (submission_id, revision_id),
  CONSTRAINT app_listing_submission_revisions_locale_uidx UNIQUE (submission_id, content_locale),
  CONSTRAINT app_listing_submission_revisions_revision_uidx UNIQUE (revision_id),
  CONSTRAINT app_listing_submission_revisions_number_check CHECK (revision_number > 0),
  CONSTRAINT app_listing_submission_revisions_checksum_check CHECK (metadata_checksum ~ '^[a-f0-9]{64}$')
);
CREATE INDEX app_listing_submission_revisions_revision_idx
  ON marketplace.app_listing_submission_revisions(revision_id);

CREATE OR REPLACE FUNCTION marketplace.assert_listing_submission_revision_count()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_submission_id uuid;
  v_expected integer;
  v_actual integer;
BEGIN
  IF TG_TABLE_NAME = 'app_listing_submissions' THEN
    v_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSE
    v_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  END IF;
  SELECT revision_count INTO v_expected
    FROM marketplace.app_listing_submissions WHERE id = v_submission_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT count(*) INTO v_actual
    FROM marketplace.app_listing_submission_revisions WHERE submission_id = v_submission_id;
  IF v_actual <> v_expected THEN
    RAISE EXCEPTION 'listing submission must contain exactly its declared immutable revision membership' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$function$;
CREATE CONSTRAINT TRIGGER app_listing_submission_revision_count_guard
  AFTER INSERT OR UPDATE ON marketplace.app_listing_submissions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION marketplace.assert_listing_submission_revision_count();
CREATE CONSTRAINT TRIGGER app_listing_submission_revision_membership_count_guard
  AFTER INSERT OR UPDATE OR DELETE ON marketplace.app_listing_submission_revisions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION marketplace.assert_listing_submission_revision_count();


CREATE OR REPLACE FUNCTION marketplace.guard_listing_submission_revision_membership()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
  v_app_id uuid;
  v_locale varchar(35);
  v_revision_number integer;
  v_checksum varchar(64);
  v_status varchar(20);
BEGIN
  SELECT app_id, content_locale, revision_number, metadata_checksum, status
    INTO v_app_id, v_locale, v_revision_number, v_checksum, v_status
    FROM marketplace.app_listing_revisions
    WHERE id = NEW.revision_id;
  IF NOT FOUND OR v_app_id IS DISTINCT FROM (
    SELECT app_id FROM marketplace.app_listing_submissions WHERE id = NEW.submission_id
  ) OR NEW.content_locale IS DISTINCT FROM v_locale
    OR NEW.revision_number IS DISTINCT FROM v_revision_number
    OR NEW.metadata_checksum IS DISTINCT FROM v_checksum
    OR v_status IS DISTINCT FROM 'draft'
    OR NOT EXISTS (
      SELECT 1 FROM marketplace.app_listing_submissions submission,
        LATERAL jsonb_array_elements(submission.snapshot->'revisions') AS revisions(item)
      WHERE submission.id = NEW.submission_id
        AND item->>'revisionId' = NEW.revision_id::text
        AND item->>'locale' = NEW.content_locale
        AND item->>'revisionNumber' = NEW.revision_number::text
        AND item->>'metadataChecksum' = NEW.metadata_checksum
    ) THEN
    RAISE EXCEPTION 'submission revision membership must match the exact immutable listing revision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER app_listing_submission_revision_match_guard
  BEFORE INSERT ON marketplace.app_listing_submission_revisions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_submission_revision_membership();

-- A submission is an immutable envelope. Only its review lifecycle fields may
-- advance; the snapshot, checksum, submitter and revision membership never move.
CREATE OR REPLACE FUNCTION marketplace.guard_listing_submission_immutable()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'listing submission history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','reviewed_by_canonical_user_id','reviewed_at','decision_code','decision_note','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','reviewed_by_canonical_user_id','reviewed_at','decision_code','decision_note','updated_at']) THEN
    RAISE EXCEPTION 'listing submission snapshot is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'submitted' AND NEW.status IN ('in_review','changes_requested','approved','rejected','withdrawn')) OR
    (OLD.status = 'in_review' AND NEW.status IN ('changes_requested','approved','rejected','withdrawn'))
  ) THEN
    RAISE EXCEPTION 'invalid listing submission state transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IN ('changes_requested','approved','rejected') AND
     (NEW.reviewed_by_canonical_user_id IS NULL OR NEW.reviewed_at IS NULL OR
      NEW.decision_code IS NULL OR btrim(NEW.decision_code) = '') THEN
    RAISE EXCEPTION 'review decision requires reviewer, timestamp and reason code' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_listing_submissions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_listing_submissions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_submission_immutable();

CREATE OR REPLACE FUNCTION marketplace.reject_listing_submission_revision_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'listing submission revision membership is immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER app_listing_submission_revisions_immutable_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_listing_submission_revisions
  FOR EACH ROW EXECUTE FUNCTION marketplace.reject_listing_submission_revision_mutation();

-- Strengthen the source-schema insert guard so application roles cannot
-- create a draft carrying forged submitter or reviewer provenance.
CREATE OR REPLACE FUNCTION marketplace.guard_initial_listing_revision()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF NEW.status <> 'draft' OR NEW.submitted_by_canonical_user_id IS NOT NULL
     OR NEW.reviewed_by_canonical_user_id IS NOT NULL OR NEW.decision_code IS NOT NULL
     OR NEW.decision_note IS NOT NULL OR NEW.submitted_at IS NOT NULL
     OR NEW.reviewed_at IS NOT NULL OR NEW.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'new listing revisions must start as clean drafts' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

-- The developer DB role may transition a draft revision to submitted only.
-- Staff review transitions are intentionally reserved for a separately scoped
-- reviewer DB role/Worker in the next workflow stage.
CREATE OR REPLACE FUNCTION marketplace.guard_developer_listing_submission_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'brightglobe_play_developer_app' THEN
    IF OLD.status IS DISTINCT FROM NEW.status AND NOT (OLD.status = 'draft' AND NEW.status = 'submitted') THEN
      RAISE EXCEPTION 'developer role may only submit a draft listing revision' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'submitted' AND NOT EXISTS (
      SELECT 1
      FROM marketplace.app_listing_submission_revisions sr
      JOIN marketplace.app_listing_submissions s ON s.id = sr.submission_id
      WHERE sr.revision_id = NEW.id
        AND s.status = 'submitted'
        AND s.submitted_by_canonical_user_id = NEW.submitted_by_canonical_user_id
    ) THEN
      RAISE EXCEPTION 'listing revision submission requires an immutable submission envelope' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'draft' AND (
      NEW.submitted_by_canonical_user_id IS DISTINCT FROM OLD.submitted_by_canonical_user_id
      OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
    ) THEN
      RAISE EXCEPTION 'submitted revision provenance is immutable to developer role' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_listing_revision_developer_transition_guard
  BEFORE UPDATE ON marketplace.app_listing_revisions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_developer_listing_submission_transition();

ALTER TABLE marketplace.domain_outbox
  DROP CONSTRAINT domain_outbox_event_type_check;
ALTER TABLE marketplace.domain_outbox
  ADD CONSTRAINT domain_outbox_event_type_check
  CHECK (event_type IN (
    'app.projection.upsert.v1','app.projection.delete.v1',
    'review.projection.upsert.v1','review.projection.delete.v1',
    'listing.submitted.v1'
  ));

-- Extend the dedicated private developer Worker role only for app drafts and
-- submission. No staff decision, moderation, artifact or release privileges.
GRANT INSERT (id, developer_id, slug, app_type, status, created_by_canonical_user_id, created_at, updated_at)
  ON TABLE marketplace.apps TO brightglobe_play_developer_app;
GRANT SELECT ON TABLE marketplace.categories, marketplace.category_localizations,
  marketplace.apps,
  marketplace.app_listing_revisions,
  marketplace.app_listing_revision_categories,
  marketplace.app_listing_revision_media,
  marketplace.app_listing_platform_targets,
  marketplace.app_listing_submissions,
  marketplace.app_listing_submission_revisions
  TO brightglobe_play_developer_app;
GRANT INSERT ON TABLE marketplace.app_listing_revisions TO brightglobe_play_developer_app;
GRANT UPDATE (slug, aggregate_version, updated_at)
  ON TABLE marketplace.apps TO brightglobe_play_developer_app;
GRANT UPDATE (
  name, tagline, description, website_url, privacy_policy_url, support_url,
  metadata_checksum, updated_at
) ON TABLE marketplace.app_listing_revisions TO brightglobe_play_developer_app;
GRANT UPDATE (status, submitted_by_canonical_user_id, submitted_at, updated_at)
  ON TABLE marketplace.app_listing_revisions TO brightglobe_play_developer_app;
GRANT INSERT (
  id, app_id, submission_number, idempotency_key, submitted_by_canonical_user_id,
  status, snapshot, snapshot_checksum, revision_count, submitted_at, created_at, updated_at
) ON TABLE marketplace.app_listing_submissions TO brightglobe_play_developer_app;
GRANT INSERT ON TABLE marketplace.app_listing_submission_revisions TO brightglobe_play_developer_app;
GRANT INSERT ON TABLE marketplace.app_listing_revision_categories,
  marketplace.app_listing_revision_media,
  marketplace.app_listing_platform_targets
  TO brightglobe_play_developer_app;
GRANT UPDATE ON TABLE marketplace.app_listing_revision_categories,
  marketplace.app_listing_revision_media,
  marketplace.app_listing_platform_targets
  TO brightglobe_play_developer_app;
GRANT DELETE ON TABLE marketplace.app_listing_revision_categories,
  marketplace.app_listing_revision_media,
  marketplace.app_listing_platform_targets
  TO brightglobe_play_developer_app;
GRANT INSERT ON TABLE marketplace.domain_outbox TO brightglobe_play_developer_app;

-- The role cannot decide or alter a submitted snapshot. In particular it has
-- no UPDATE on app_listing_submissions or app_listing_submission_revisions.
