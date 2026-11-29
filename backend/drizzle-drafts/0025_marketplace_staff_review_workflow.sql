-- DRAFT ONLY — Globe Play staff review workflow.
-- Apply only to disposable PostgreSQL after 0024. Do not apply to Neon
-- without explicit Staging approval and a reviewed credential/role plan.

CREATE TABLE marketplace.app_listing_review_assignments (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES marketplace.app_listing_submissions(id) ON DELETE RESTRICT,
  assigned_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  assigned_by_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL DEFAULT 'assigned',
  assigned_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  released_at timestamptz,
  CONSTRAINT app_listing_review_assignments_status_check CHECK (status IN ('assigned','claimed','released','completed')),
  CONSTRAINT app_listing_review_assignments_claim_shape_check CHECK (
    (status IN ('assigned','released') AND claimed_at IS NULL) OR
    (status IN ('claimed','completed') AND claimed_at IS NOT NULL)
  ),
  CONSTRAINT app_listing_review_assignments_release_shape_check CHECK (
    (status = 'released' AND released_at IS NOT NULL) OR
    (status <> 'released' AND released_at IS NULL)
  )
);
CREATE UNIQUE INDEX app_listing_review_assignments_one_active_reviewer_uidx
  ON marketplace.app_listing_review_assignments(submission_id)
  WHERE status IN ('assigned','claimed');
CREATE INDEX app_listing_review_assignments_staff_queue_idx
  ON marketplace.app_listing_review_assignments(assigned_staff_principal_id,status,assigned_at DESC);
CREATE INDEX app_listing_review_assignments_submission_idx
  ON marketplace.app_listing_review_assignments(submission_id,assigned_at DESC);

CREATE TABLE marketplace.app_listing_review_findings (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES marketplace.app_listing_submissions(id) ON DELETE RESTRICT,
  reviewer_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  code varchar(64) NOT NULL,
  severity varchar(16) NOT NULL,
  locale varchar(35),
  field_path varchar(240),
  message text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_listing_review_findings_severity_check CHECK (severity IN ('info','warning','blocking')),
  CONSTRAINT app_listing_review_findings_code_check CHECK (code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT app_listing_review_findings_message_check CHECK (length(btrim(message)) BETWEEN 1 AND 4000),
  CONSTRAINT app_listing_review_findings_evidence_check CHECK (jsonb_typeof(evidence) = 'object')
);
CREATE INDEX app_listing_review_findings_submission_idx
  ON marketplace.app_listing_review_findings(submission_id,created_at);

CREATE TABLE marketplace.app_listing_review_decisions (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES marketplace.app_listing_submissions(id) ON DELETE RESTRICT,
  reviewer_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  decision varchar(24) NOT NULL,
  reason_code varchar(64) NOT NULL,
  note text NOT NULL,
  step_up_grant_id uuid REFERENCES public.staff_step_up_grants(id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_listing_review_decisions_decision_check CHECK (decision IN ('changes_requested','approved','rejected')),
  CONSTRAINT app_listing_review_decisions_reason_check CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  CONSTRAINT app_listing_review_decisions_note_check CHECK (length(btrim(note)) BETWEEN 1 AND 8000),
  CONSTRAINT app_listing_review_decisions_step_up_check CHECK (
    (decision = 'changes_requested' AND step_up_grant_id IS NULL) OR
    (decision IN ('approved','rejected') AND step_up_grant_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX app_listing_review_decisions_submission_uidx
  ON marketplace.app_listing_review_decisions(submission_id);
CREATE INDEX app_listing_review_decisions_reviewer_idx
  ON marketplace.app_listing_review_decisions(reviewer_staff_principal_id,decided_at DESC);

CREATE TABLE marketplace.app_listing_review_audit_events (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES marketplace.app_listing_submissions(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(64) NOT NULL,
  reason_code varchar(64),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  request_id varchar(128),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_listing_review_audit_event_type_check CHECK (
    event_type IN ('review.assigned','review.claimed','review.released','review.finding.added',
      'review.changes_requested','review.approved','review.rejected')
  ),
  CONSTRAINT app_listing_review_audit_metadata_check CHECK (jsonb_typeof(metadata) = 'object')
);
CREATE INDEX app_listing_review_audit_submission_idx
  ON marketplace.app_listing_review_audit_events(submission_id,created_at);
CREATE INDEX app_listing_review_audit_actor_idx
  ON marketplace.app_listing_review_audit_events(actor_staff_principal_id,created_at);

CREATE OR REPLACE FUNCTION marketplace.reject_listing_review_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Globe Play review history is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER app_listing_review_findings_append_only
  BEFORE UPDATE OR DELETE ON marketplace.app_listing_review_findings
  FOR EACH ROW EXECUTE FUNCTION marketplace.reject_listing_review_history_mutation();
CREATE TRIGGER app_listing_review_decisions_append_only
  BEFORE UPDATE OR DELETE ON marketplace.app_listing_review_decisions
  FOR EACH ROW EXECUTE FUNCTION marketplace.reject_listing_review_history_mutation();
CREATE TRIGGER app_listing_review_audit_append_only
  BEFORE UPDATE OR DELETE ON marketplace.app_listing_review_audit_events
  FOR EACH ROW EXECUTE FUNCTION marketplace.reject_listing_review_history_mutation();

-- A review decision is valid only for the currently assigned reviewer.
CREATE OR REPLACE FUNCTION marketplace.guard_listing_review_decision()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_submission_status varchar(24);
  v_submitter uuid;
  v_assigned uuid;
  v_blocking integer;
  v_stepup record;
BEGIN
  SELECT status, submitted_by_canonical_user_id
    INTO v_submission_status, v_submitter
    FROM marketplace.app_listing_submissions WHERE id = NEW.submission_id FOR UPDATE;
  IF NOT FOUND OR v_submission_status NOT IN ('submitted','in_review') THEN
    RAISE EXCEPTION 'submission is not in a reviewable state' USING ERRCODE = '23514';
  END IF;
  SELECT assigned_staff_principal_id INTO v_assigned
    FROM marketplace.app_listing_review_assignments
    WHERE submission_id = NEW.submission_id AND status = 'claimed'
    FOR UPDATE;
  IF v_assigned IS DISTINCT FROM NEW.reviewer_staff_principal_id THEN
    RAISE EXCEPTION 'decision actor must own the claimed review assignment' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.staff_principals sp
    JOIN public.provider_identities pi
      ON pi.provider = 'better_auth_email'
     AND pi.provider_subject = sp.auth_user_id
     AND pi.canonical_user_id = v_submitter
    WHERE sp.id = NEW.reviewer_staff_principal_id
  ) THEN
    RAISE EXCEPTION 'submitter cannot review their own submission' USING ERRCODE = '23514';
  END IF;
  IF NEW.decision IN ('approved','rejected') THEN
    SELECT staff_principal_id, operation, consumed_at, expires_at
      INTO v_stepup FROM public.staff_step_up_grants WHERE id = NEW.step_up_grant_id;
    IF NEW.step_up_grant_id IS NULL OR NOT FOUND
       OR v_stepup.staff_principal_id IS DISTINCT FROM NEW.reviewer_staff_principal_id
       OR v_stepup.operation <> 'globe.play.listing.approve'
       OR v_stepup.consumed_at IS NULL OR v_stepup.expires_at <= NEW.decided_at THEN
      RAISE EXCEPTION 'final decisions require a consumed, matching action-bound step-up grant' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.decision = 'approved' THEN
    SELECT count(*) INTO v_blocking FROM marketplace.app_listing_review_findings
      WHERE submission_id = NEW.submission_id AND severity = 'blocking';
    IF v_blocking > 0 THEN
      RAISE EXCEPTION 'blocking findings must be resolved before approval' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_listing_review_decision_guard
  BEFORE INSERT ON marketplace.app_listing_review_decisions
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_review_decision();

-- The staff review DB group is distinct from the developer DB role.
-- A login role/secret is provisioned separately and must not be shared with the
-- developer Worker. No membership is granted here.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'brightglobe_play_staff_review') THEN
    CREATE ROLE brightglobe_play_staff_review NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA marketplace TO brightglobe_play_staff_review;
GRANT SELECT ON marketplace.apps, marketplace.app_listing_revisions,
  marketplace.app_listing_submission_revisions, marketplace.app_listing_submissions,
  marketplace.app_listing_review_assignments, marketplace.app_listing_review_findings,
  marketplace.app_listing_review_decisions, marketplace.app_listing_review_audit_events
  TO brightglobe_play_staff_review;
GRANT SELECT ON public.staff_principals, public.staff_role_assignments,
  public.staff_roles, public.staff_role_permissions, public.staff_permissions,
  public.staff_step_up_grants TO brightglobe_play_staff_review;
GRANT INSERT, UPDATE ON marketplace.app_listing_review_assignments TO brightglobe_play_staff_review;
GRANT INSERT ON marketplace.app_listing_review_findings,
  marketplace.app_listing_review_decisions,
  marketplace.app_listing_review_audit_events TO brightglobe_play_staff_review;
GRANT UPDATE (status,reviewed_by_canonical_user_id,reviewed_at,decision_code,decision_note,updated_at)
  ON marketplace.app_listing_submissions TO brightglobe_play_staff_review;
GRANT UPDATE (status,reviewed_by_canonical_user_id,reviewed_at,decision_code,decision_note,updated_at)
  ON marketplace.app_listing_revisions TO brightglobe_play_staff_review;

-- Intentionally absent: app draft writes, organization/member writes, revision
-- snapshot mutation, artifact upload, release approval, and distribution writes.
