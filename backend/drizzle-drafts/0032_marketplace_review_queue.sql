CREATE TABLE marketplace.app_listing_review_assignments (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES marketplace.app_listing_submissions(id) ON DELETE RESTRICT,
  reviewer_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  assigned_by_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL DEFAULT 'active',
  assigned_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  reason text NOT NULL,
  CONSTRAINT app_listing_review_assignments_status_check CHECK (status IN ('active','completed','cancelled')),
  CONSTRAINT app_listing_review_assignments_completion_check CHECK ((status = 'active' AND completed_at IS NULL) OR (status <> 'active' AND completed_at IS NOT NULL)),
  CONSTRAINT app_listing_review_assignments_reason_check CHECK (length(btrim(reason)) BETWEEN 8 AND 1000),
  CONSTRAINT app_listing_review_assignments_self_claim_check CHECK (reviewer_staff_principal_id = assigned_by_staff_principal_id)
);
CREATE UNIQUE INDEX app_listing_review_assignments_one_active_reviewer_uidx
  ON marketplace.app_listing_review_assignments(submission_id, reviewer_staff_principal_id)
  WHERE status = 'active';
CREATE INDEX app_listing_review_assignments_reviewer_status_idx
  ON marketplace.app_listing_review_assignments(reviewer_staff_principal_id, status, assigned_at);
CREATE TABLE marketplace.app_listing_review_events (
  id uuid PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES marketplace.app_listing_submissions(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(32) NOT NULL,
  reason_code varchar(48),
  note text,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key varchar(128),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_listing_review_events_type_check CHECK (event_type IN ('assigned','finding','changes_requested','approved','rejected','withdrawn','appeal_opened','appeal_decided')),
  CONSTRAINT app_listing_review_events_reason_check CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'),
  CONSTRAINT app_listing_review_events_note_check CHECK (note IS NULL OR length(note) <= 10000),
  CONSTRAINT app_listing_review_events_evidence_check CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT app_listing_review_events_idempotency_check CHECK (idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128)
);
CREATE INDEX app_listing_review_events_submission_created_idx
  ON marketplace.app_listing_review_events(submission_id, created_at);
CREATE UNIQUE INDEX app_listing_review_events_idempotency_uidx
  ON marketplace.app_listing_review_events(submission_id, actor_staff_principal_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE OR REPLACE FUNCTION marketplace.reject_listing_review_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'listing review events are append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER app_listing_review_events_append_only
BEFORE UPDATE OR DELETE ON marketplace.app_listing_review_events
FOR EACH ROW EXECUTE FUNCTION marketplace.reject_listing_review_event_mutation();
