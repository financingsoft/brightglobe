-- DRAFT ONLY — Globe Play user reports, copyright notices and listing takedown.
-- Apply only to disposable PostgreSQL until Staging migration approval.
-- Staff decisions run only through globe-play-staff-review and the existing Staff RBAC/TOTP system.

CREATE TABLE marketplace.app_listing_reports (
  id uuid PRIMARY KEY,
  app_id uuid NOT NULL REFERENCES marketplace.apps(id) ON DELETE RESTRICT,
  revision_id uuid REFERENCES marketplace.app_listing_revisions(id) ON DELETE RESTRICT,
  reporter_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  report_type varchar(24) NOT NULL,
  reason_code varchar(48) NOT NULL,
  details text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  copyright_notice jsonb,
  idempotency_key varchar(128) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'open',
  assigned_to_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  decision_code varchar(48),
  decision_note text,
  resolved_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  resolved_at timestamptz,
  takedown_at timestamptz,
  takedown_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  restored_at timestamptz,
  restored_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_listing_reports_type_check CHECK (report_type IN ('copyright','trademark','impersonation','privacy','security','policy','other')),
  CONSTRAINT app_listing_reports_reason_check CHECK (reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'),
  CONSTRAINT app_listing_reports_details_check CHECK (length(btrim(details)) BETWEEN 20 AND 10000),
  CONSTRAINT app_listing_reports_evidence_check CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT app_listing_reports_idempotency_check CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT app_listing_reports_copyright_check CHECK (
    report_type <> 'copyright' OR (
      copyright_notice IS NOT NULL AND jsonb_typeof(copyright_notice) = 'object'
      AND copyright_notice ?& ARRAY['claimantName','claimantEmail','claimantPhone','claimantAddress','copyrightedWork','infringingMaterial','goodFaithStatement','accuracyStatement','authorityStatement','electronicSignature']
      AND COALESCE(length(btrim(copyright_notice->>'claimantName')) BETWEEN 2 AND 200, false)
      AND COALESCE(length(btrim(copyright_notice->>'claimantEmail')) BETWEEN 5 AND 320, false)
      AND COALESCE(length(btrim(copyright_notice->>'claimantPhone')) BETWEEN 5 AND 40, false)
      AND COALESCE(length(btrim(copyright_notice->>'claimantAddress')) BETWEEN 5 AND 2000, false)
      AND COALESCE(length(btrim(copyright_notice->>'copyrightedWork')) BETWEEN 10 AND 4000, false)
      AND COALESCE(length(btrim(copyright_notice->>'infringingMaterial')) BETWEEN 10 AND 4000, false)
      AND COALESCE(copyright_notice->>'goodFaithStatement' = 'true', false)
      AND COALESCE(copyright_notice->>'accuracyStatement' = 'true', false)
      AND COALESCE(copyright_notice->>'authorityStatement' = 'true', false)
      AND COALESCE(length(btrim(copyright_notice->>'electronicSignature')) BETWEEN 2 AND 200, false)
    )
  ),
  CONSTRAINT app_listing_reports_status_check CHECK (status IN ('open','in_review','actioned','dismissed','withdrawn','restored','closed')),
  CONSTRAINT app_listing_reports_resolution_check CHECK (
    (status IN ('open','in_review','withdrawn') AND resolved_by_staff_principal_id IS NULL AND resolved_at IS NULL AND decision_code IS NULL AND decision_note IS NULL)
    OR
    (status IN ('actioned','dismissed','restored','closed') AND resolved_by_staff_principal_id IS NOT NULL AND resolved_at IS NOT NULL AND decision_code IS NOT NULL AND decision_note IS NOT NULL AND length(btrim(decision_note)) BETWEEN 8 AND 10000)
  ),
  CONSTRAINT app_listing_reports_takedown_check CHECK (
    (takedown_at IS NULL AND takedown_by_staff_principal_id IS NULL AND restored_at IS NULL AND restored_by_staff_principal_id IS NULL)
    OR
    (takedown_at IS NOT NULL AND takedown_by_staff_principal_id IS NOT NULL AND
      ((restored_at IS NULL AND restored_by_staff_principal_id IS NULL) OR
       (restored_at >= takedown_at AND restored_by_staff_principal_id IS NOT NULL)))
  )
);
CREATE UNIQUE INDEX app_listing_reports_reporter_idempotency_uidx
  ON marketplace.app_listing_reports(reporter_canonical_user_id, idempotency_key);
CREATE UNIQUE INDEX app_listing_reports_one_active_type_uidx
  ON marketplace.app_listing_reports(app_id, reporter_canonical_user_id, report_type)
  WHERE status IN ('open','in_review');
CREATE INDEX app_listing_reports_status_created_idx
  ON marketplace.app_listing_reports(status, created_at DESC);
CREATE INDEX app_listing_reports_app_created_idx
  ON marketplace.app_listing_reports(app_id, created_at DESC);
CREATE INDEX app_listing_reports_reporter_created_idx
  ON marketplace.app_listing_reports(reporter_canonical_user_id, created_at DESC);

ALTER TABLE marketplace.apps
  ADD COLUMN takedown_report_id uuid;

CREATE TABLE marketplace.app_listing_report_events (
  id uuid PRIMARY KEY,
  report_id uuid NOT NULL REFERENCES marketplace.app_listing_reports(id) ON DELETE RESTRICT,
  actor_type varchar(16) NOT NULL,
  actor_canonical_user_id uuid REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(24) NOT NULL,
  reason_code varchar(48),
  note text,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key varchar(128),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_listing_report_events_actor_check CHECK (
    (actor_type = 'reporter' AND actor_canonical_user_id IS NOT NULL AND actor_staff_principal_id IS NULL AND event_type IN ('opened','withdrawn'))
    OR
    (actor_type = 'staff' AND actor_canonical_user_id IS NULL AND actor_staff_principal_id IS NOT NULL AND event_type IN ('assigned','finding','dismissed','takedown','restored'))
  ),
  CONSTRAINT app_listing_report_events_type_check CHECK (event_type IN ('opened','assigned','finding','dismissed','takedown','restored','withdrawn')),
  CONSTRAINT app_listing_report_events_reason_check CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'),
  CONSTRAINT app_listing_report_events_note_check CHECK (note IS NULL OR length(note) <= 10000),
  CONSTRAINT app_listing_report_events_evidence_check CHECK (jsonb_typeof(evidence) = 'object'),
  CONSTRAINT app_listing_report_events_idempotency_check CHECK (idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128)
);
CREATE INDEX app_listing_report_events_report_created_idx
  ON marketplace.app_listing_report_events(report_id, created_at);
CREATE UNIQUE INDEX app_listing_report_events_reporter_idempotency_uidx
  ON marketplace.app_listing_report_events(report_id, actor_canonical_user_id, idempotency_key)
  WHERE actor_type = 'reporter' AND idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX app_listing_report_events_staff_idempotency_uidx
  ON marketplace.app_listing_report_events(report_id, actor_staff_principal_id, idempotency_key)
  WHERE actor_type = 'staff' AND idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION marketplace.guard_listing_report_intake()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'open' OR NEW.assigned_to_staff_principal_id IS NOT NULL
     OR NEW.decision_code IS NOT NULL OR NEW.decision_note IS NOT NULL
     OR NEW.resolved_by_staff_principal_id IS NOT NULL OR NEW.resolved_at IS NOT NULL
     OR NEW.takedown_at IS NOT NULL OR NEW.restored_at IS NOT NULL THEN
    RAISE EXCEPTION 'report intake must start open without staff decision fields' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM marketplace.apps a
    WHERE a.id = NEW.app_id AND a.status = 'published'
      AND (NEW.revision_id IS NULL OR EXISTS (
        SELECT 1 FROM marketplace.app_listing_revisions r
        WHERE r.id = NEW.revision_id AND r.app_id = a.id AND r.status = 'published'
      ))
  ) THEN
    RAISE EXCEPTION 'reports must target a published app and an optional published revision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_listing_reports_intake_guard
  BEFORE INSERT ON marketplace.app_listing_reports
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_report_intake();

CREATE OR REPLACE FUNCTION marketplace.guard_listing_report_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'listing report history cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','assigned_to_staff_principal_id','decision_code','decision_note','resolved_by_staff_principal_id','resolved_at','takedown_at','takedown_by_staff_principal_id','restored_at','restored_by_staff_principal_id','updated_at'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','assigned_to_staff_principal_id','decision_code','decision_note','resolved_by_staff_principal_id','resolved_at','takedown_at','takedown_by_staff_principal_id','restored_at','restored_by_staff_principal_id','updated_at']) THEN
    RAISE EXCEPTION 'listing report identity and submitted evidence are immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'open' AND NEW.status IN ('in_review','dismissed','withdrawn')) OR
    (OLD.status = 'in_review' AND NEW.status IN ('actioned','dismissed')) OR
    (OLD.status = 'actioned' AND NEW.status = 'restored')
  ) THEN
    RAISE EXCEPTION 'invalid listing report state transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.assigned_to_staff_principal_id IS DISTINCT FROM OLD.assigned_to_staff_principal_id
     AND NOT (OLD.status = 'open' AND NEW.status = 'in_review' AND NEW.assigned_to_staff_principal_id IS NOT NULL) THEN
    RAISE EXCEPTION 'report assignment can only be set during the initial claim transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'in_review' AND (
       NEW.assigned_to_staff_principal_id IS NULL OR NOT EXISTS (
         SELECT 1 FROM public.staff_principals sp
         WHERE sp.id = NEW.assigned_to_staff_principal_id AND sp.status = 'active'
       )
     ) THEN
    RAISE EXCEPTION 'a report in review must have an active assigned staff principal' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'actioned' AND
     (NEW.takedown_at IS NULL OR NEW.takedown_by_staff_principal_id IS NULL OR NEW.resolved_by_staff_principal_id IS NULL
      OR NEW.assigned_to_staff_principal_id IS NULL
      OR NEW.takedown_by_staff_principal_id = NEW.assigned_to_staff_principal_id) THEN
    RAISE EXCEPTION 'a report can be actioned only by a distinct attributable takedown approver' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'dismissed' AND NEW.assigned_to_staff_principal_id IS DISTINCT FROM NEW.resolved_by_staff_principal_id THEN
    RAISE EXCEPTION 'a report may be dismissed only by its assigned reviewer' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'restored' AND
     (NEW.takedown_at IS NULL OR NEW.restored_at IS NULL OR NEW.restored_by_staff_principal_id IS NULL) THEN
    RAISE EXCEPTION 'restoration requires an attributable prior takedown' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_listing_reports_transition_guard
  BEFORE UPDATE OR DELETE ON marketplace.app_listing_reports
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_report_transition();

CREATE OR REPLACE FUNCTION marketplace.guard_listing_report_event_actor()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'brightglobe_play_staff_review_app' THEN
    IF NEW.actor_type <> 'staff' OR NEW.actor_canonical_user_id IS NOT NULL
       OR NEW.actor_staff_principal_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.staff_principals sp WHERE sp.id = NEW.actor_staff_principal_id AND sp.status = 'active') THEN
      RAISE EXCEPTION 'staff Worker may append report events only for its active server-resolved staff principal' USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'brightglobe_play_developer_app' AND
        (NEW.actor_type <> 'reporter' OR NEW.actor_staff_principal_id IS NOT NULL OR NEW.actor_canonical_user_id IS NULL
         OR NOT EXISTS (
           SELECT 1 FROM marketplace.app_listing_reports r
           WHERE r.id = NEW.report_id AND r.reporter_canonical_user_id = NEW.actor_canonical_user_id
         )) THEN
    RAISE EXCEPTION 'developer Worker may append reporter events only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER app_listing_report_events_actor_guard
  BEFORE INSERT ON marketplace.app_listing_report_events
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_listing_report_event_actor();

CREATE OR REPLACE FUNCTION marketplace.reject_listing_report_event_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'listing report events are append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER app_listing_report_events_append_only
  BEFORE UPDATE OR DELETE ON marketplace.app_listing_report_events
  FOR EACH ROW EXECUTE FUNCTION marketplace.reject_listing_report_event_mutation();

CREATE OR REPLACE FUNCTION marketplace.guard_app_listing_takedown_pointer()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.takedown_report_id IS DISTINCT FROM OLD.takedown_report_id THEN
    IF current_user NOT IN ('brightglobe_play_staff_review_app', 'postgres') THEN
      RAISE EXCEPTION 'only the dedicated Staff Review Worker may change the listing takedown pointer' USING ERRCODE = '42501';
    END IF;
    IF NEW.takedown_report_id IS NOT NULL THEN
      IF NEW.status <> 'suspended' OR NOT EXISTS (
        SELECT 1 FROM marketplace.app_listing_reports r
        WHERE r.id = NEW.takedown_report_id AND r.app_id = NEW.id
          AND r.status = 'actioned' AND r.takedown_at IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'listing suspension requires a matching actioned report' USING ERRCODE = '23514';
      END IF;
    ELSE
      IF NEW.status <> 'published' OR NOT EXISTS (
        SELECT 1 FROM marketplace.app_listing_reports r
        WHERE r.id = OLD.takedown_report_id AND r.app_id = NEW.id
          AND r.status = 'restored' AND r.restored_at IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'listing restoration requires the matching restored report' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER apps_takedown_pointer_guard
  BEFORE UPDATE ON marketplace.apps
  FOR EACH ROW EXECUTE FUNCTION marketplace.guard_app_listing_takedown_pointer();

-- Dedicated Staff Review Worker only: reporter identity and legal notice details
-- are never granted to the developer Worker or public projection reader.
GRANT SELECT ON TABLE marketplace.app_listing_reports, marketplace.app_listing_report_events
  TO brightglobe_play_staff_review_app;
GRANT INSERT (
  id, report_id, actor_type, actor_canonical_user_id, actor_staff_principal_id,
  event_type, reason_code, note, evidence, idempotency_key, created_at
) ON TABLE marketplace.app_listing_report_events TO brightglobe_play_staff_review_app;
GRANT UPDATE (
  status, assigned_to_staff_principal_id, decision_code, decision_note,
  resolved_by_staff_principal_id, resolved_at, takedown_at, takedown_by_staff_principal_id,
  restored_at, restored_by_staff_principal_id, updated_at
) ON TABLE marketplace.app_listing_reports TO brightglobe_play_staff_review_app;
GRANT SELECT (id, slug, status, aggregate_version, takedown_report_id)
  ON TABLE marketplace.apps TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, aggregate_version, takedown_report_id, updated_at)
  ON TABLE marketplace.apps TO brightglobe_play_staff_review_app;
GRANT INSERT (
  event_id, event_type, schema_version, aggregate_type, aggregate_id,
  aggregate_version, payload, invalidation_tags, occurred_at, available_at, created_at
) ON TABLE marketplace.domain_outbox TO brightglobe_play_staff_review_app;
