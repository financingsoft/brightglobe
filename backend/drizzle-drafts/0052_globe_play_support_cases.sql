-- Round 10 support case foundation. Draft-only: validated in ephemeral PostgreSQL CI.
BEGIN;

CREATE TABLE IF NOT EXISTS marketplace.support_cases (
  id uuid PRIMARY KEY,
  requester_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  developer_id uuid REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  app_id uuid REFERENCES marketplace.apps(id) ON DELETE RESTRICT,
  category varchar(40) NOT NULL,
  priority varchar(16) NOT NULL DEFAULT 'normal',
  status varchar(20) NOT NULL DEFAULT 'open',
  privacy_classification varchar(16) NOT NULL DEFAULT 'standard',
  assigned_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  sla_due_at timestamptz,
  aggregate_version bigint NOT NULL DEFAULT 1,
  subject varchar(180) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CONSTRAINT support_cases_category_check CHECK (category IN ('account_access','listing_correction','download_issue','safety_report','privacy_request','copyright_complaint','developer_dispute','other')),
  CONSTRAINT support_cases_priority_check CHECK (priority IN ('low','normal','high','urgent')),
  CONSTRAINT support_cases_status_check CHECK (status IN ('open','in_progress','waiting_requester','waiting_internal','escalated','resolved','closed')),
  CONSTRAINT support_cases_privacy_check CHECK (privacy_classification IN ('standard','restricted')),
  CONSTRAINT support_cases_version_check CHECK (aggregate_version > 0),
  CONSTRAINT support_cases_subject_check CHECK (length(trim(subject)) BETWEEN 1 AND 180),
  CONSTRAINT support_cases_app_developer_scope_check CHECK (app_id IS NULL OR developer_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS support_cases_queue_idx
  ON marketplace.support_cases (status, priority, sla_due_at, created_at);
CREATE INDEX IF NOT EXISTS support_cases_assignee_idx
  ON marketplace.support_cases (assigned_staff_principal_id, status, updated_at);
CREATE INDEX IF NOT EXISTS support_cases_requester_idx
  ON marketplace.support_cases (requester_canonical_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS support_cases_developer_idx
  ON marketplace.support_cases (developer_id, status, updated_at);

CREATE TABLE IF NOT EXISTS marketplace.support_case_messages (
  id uuid PRIMARY KEY,
  case_id uuid NOT NULL REFERENCES marketplace.support_cases(id) ON DELETE RESTRICT,
  author_kind varchar(12) NOT NULL,
  author_canonical_user_id uuid REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  author_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  visibility varchar(12) NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_case_messages_author_kind_check CHECK (author_kind IN ('requester','staff','system')),
  CONSTRAINT support_case_messages_visibility_check CHECK (visibility IN ('requester','internal')),
  CONSTRAINT support_case_messages_author_check CHECK (
    (author_kind = 'requester' AND author_canonical_user_id IS NOT NULL AND author_staff_principal_id IS NULL AND visibility = 'requester')
    OR (author_kind = 'staff' AND author_staff_principal_id IS NOT NULL AND author_canonical_user_id IS NULL)
    OR (author_kind = 'system' AND author_canonical_user_id IS NULL AND author_staff_principal_id IS NULL)
  ),
  CONSTRAINT support_case_messages_body_check CHECK (length(trim(body)) BETWEEN 1 AND 8000)
);
CREATE INDEX IF NOT EXISTS support_case_messages_case_created_idx
  ON marketplace.support_case_messages (case_id, created_at, id);

CREATE TABLE IF NOT EXISTS marketplace.support_case_events (
  id uuid PRIMARY KEY,
  case_id uuid NOT NULL REFERENCES marketplace.support_cases(id) ON DELETE RESTRICT,
  actor_kind varchar(12) NOT NULL,
  actor_canonical_user_id uuid REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(40) NOT NULL,
  reason_code varchar(48),
  request_id varchar(128),
  idempotency_key varchar(128),
  from_version bigint,
  to_version bigint NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_case_events_actor_check CHECK (
    (actor_kind = 'requester' AND actor_canonical_user_id IS NOT NULL AND actor_staff_principal_id IS NULL)
    OR (actor_kind = 'staff' AND actor_staff_principal_id IS NOT NULL AND actor_canonical_user_id IS NULL)
    OR (actor_kind = 'system' AND actor_canonical_user_id IS NULL AND actor_staff_principal_id IS NULL)
  ),
  CONSTRAINT support_case_events_version_check CHECK (to_version > 0 AND (from_version IS NULL OR to_version > from_version))
);
CREATE UNIQUE INDEX IF NOT EXISTS support_case_events_idempotency_uidx
  ON marketplace.support_case_events (case_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS support_case_events_requester_create_idempotency_uidx
  ON marketplace.support_case_events (actor_canonical_user_id, idempotency_key)
  WHERE actor_kind = 'requester' AND event_type = 'case_created' AND idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS support_case_events_case_created_idx
  ON marketplace.support_case_events (case_id, created_at, id);

CREATE OR REPLACE FUNCTION marketplace.reject_support_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'support history is append-only' USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS support_case_messages_immutable_trigger ON marketplace.support_case_messages;
CREATE TRIGGER support_case_messages_immutable_trigger
  BEFORE UPDATE OR DELETE ON marketplace.support_case_messages
  FOR EACH ROW EXECUTE FUNCTION marketplace.reject_support_history_mutation();

DROP TRIGGER IF EXISTS support_case_events_immutable_trigger ON marketplace.support_case_events;
CREATE TRIGGER support_case_events_immutable_trigger
  BEFORE UPDATE OR DELETE ON marketplace.support_case_events
  FOR EACH ROW EXECUTE FUNCTION marketplace.reject_support_history_mutation();

-- Requester-facing private Worker: only create and read own cases/messages/events.
GRANT SELECT (id, developer_id) ON TABLE marketplace.apps TO brightglobe_play_developer_app;
GRANT SELECT ON TABLE marketplace.support_cases, marketplace.support_case_messages, marketplace.support_case_events TO brightglobe_play_developer_app;
GRANT INSERT (
  id, requester_canonical_user_id, developer_id, app_id, category, sla_due_at, subject, created_at, updated_at
) ON TABLE marketplace.support_cases TO brightglobe_play_developer_app;
GRANT INSERT (
  id, case_id, author_kind, author_canonical_user_id, visibility, body, created_at
) ON TABLE marketplace.support_case_messages TO brightglobe_play_developer_app;
GRANT INSERT (
  id, case_id, actor_kind, actor_canonical_user_id, event_type, reason_code,
  request_id, idempotency_key, from_version, to_version, metadata, created_at
) ON TABLE marketplace.support_case_events TO brightglobe_play_developer_app;

-- Row-level isolation for the requester Worker. The service sets this
-- transaction-local value only after resolving the Better Auth session to the
-- canonical user. Staff access remains capability-checked in the Staff Review Worker.
ALTER TABLE marketplace.support_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace.support_case_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace.support_case_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS support_cases_requester_select ON marketplace.support_cases;
CREATE POLICY support_cases_requester_select ON marketplace.support_cases
  FOR SELECT TO brightglobe_play_developer_app
  USING (requester_canonical_user_id = nullif(current_setting('app.canonical_user_id', true), '')::uuid);
DROP POLICY IF EXISTS support_cases_requester_insert ON marketplace.support_cases;
CREATE POLICY support_cases_requester_insert ON marketplace.support_cases
  FOR INSERT TO brightglobe_play_developer_app
  WITH CHECK (requester_canonical_user_id = nullif(current_setting('app.canonical_user_id', true), '')::uuid);

DROP POLICY IF EXISTS support_case_messages_requester_select ON marketplace.support_case_messages;
CREATE POLICY support_case_messages_requester_select ON marketplace.support_case_messages
  FOR SELECT TO brightglobe_play_developer_app
  USING (visibility = 'requester' AND EXISTS (
    SELECT 1 FROM marketplace.support_cases c
    WHERE c.id = case_id
      AND c.requester_canonical_user_id = nullif(current_setting('app.canonical_user_id', true), '')::uuid
  ));
DROP POLICY IF EXISTS support_case_messages_requester_insert ON marketplace.support_case_messages;
CREATE POLICY support_case_messages_requester_insert ON marketplace.support_case_messages
  FOR INSERT TO brightglobe_play_developer_app
  WITH CHECK (author_kind = 'requester' AND visibility = 'requester'
    AND author_canonical_user_id = nullif(current_setting('app.canonical_user_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM marketplace.support_cases c
      WHERE c.id = case_id
        AND c.requester_canonical_user_id = nullif(current_setting('app.canonical_user_id', true), '')::uuid
    ));

DROP POLICY IF EXISTS support_case_events_requester_select ON marketplace.support_case_events;
CREATE POLICY support_case_events_requester_select ON marketplace.support_case_events
  FOR SELECT TO brightglobe_play_developer_app
  USING (actor_kind = 'requester'
    AND actor_canonical_user_id = nullif(current_setting('app.canonical_user_id', true), '')::uuid
    AND event_type IN ('case_created', 'message_added'));
DROP POLICY IF EXISTS support_case_events_requester_insert ON marketplace.support_case_events;
CREATE POLICY support_case_events_requester_insert ON marketplace.support_case_events
  FOR INSERT TO brightglobe_play_developer_app
  WITH CHECK (actor_kind = 'requester'
    AND actor_canonical_user_id = nullif(current_setting('app.canonical_user_id', true), '')::uuid
    AND event_type IN ('case_created', 'message_added')
    AND EXISTS (
      SELECT 1 FROM marketplace.support_cases c
      WHERE c.id = case_id
        AND c.requester_canonical_user_id = nullif(current_setting('app.canonical_user_id', true), '')::uuid
    ));

DROP POLICY IF EXISTS support_cases_staff_all ON marketplace.support_cases;
CREATE POLICY support_cases_staff_all ON marketplace.support_cases
  FOR ALL TO brightglobe_play_staff_review_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS support_case_messages_staff_all ON marketplace.support_case_messages;
CREATE POLICY support_case_messages_staff_all ON marketplace.support_case_messages
  FOR ALL TO brightglobe_play_staff_review_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS support_case_events_staff_all ON marketplace.support_case_events;
CREATE POLICY support_case_events_staff_all ON marketplace.support_case_events
  FOR ALL TO brightglobe_play_staff_review_app USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON marketplace.support_cases TO brightglobe_play_staff_review_app;
GRANT SELECT, INSERT ON marketplace.support_case_messages TO brightglobe_play_staff_review_app;
GRANT SELECT, INSERT ON marketplace.support_case_events TO brightglobe_play_staff_review_app;
GRANT USAGE ON SCHEMA marketplace TO brightglobe_play_staff_review_app;

COMMIT;
