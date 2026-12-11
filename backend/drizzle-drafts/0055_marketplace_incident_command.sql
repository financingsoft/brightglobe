-- DRAFT ONLY. Staff incident command records and RBAC permission catalog entries.
-- Do not apply to shared Neon until a separately authorized migration rehearsal.

INSERT INTO public.staff_permissions (id, permission_key, description)
VALUES
  ('00000000-0000-7000-8000-000000000055', 'globe.play.incident.read', 'Read Globe Play incident records and operational health signals.'),
  ('00000000-0000-7000-8000-000000000056', 'globe.play.incident.manage', 'Create and manage Globe Play incidents; requires fresh staff step-up.')
ON CONFLICT (permission_key) DO NOTHING;

CREATE TABLE marketplace.incidents (
  id uuid PRIMARY KEY,
  title varchar(180) NOT NULL,
  summary text NOT NULL,
  incident_type varchar(24) NOT NULL,
  severity varchar(8) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'investigating',
  impact_summary varchar(1000),
  commander_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  created_by_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  idempotency_key varchar(128) NOT NULL UNIQUE,
  detected_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  closed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT marketplace_incidents_type_check
    CHECK (incident_type IN ('availability','security','data_integrity','provider','abuse','release','other')),
  CONSTRAINT marketplace_incidents_severity_check CHECK (severity IN ('sev1','sev2','sev3','sev4')),
  CONSTRAINT marketplace_incidents_status_check
    CHECK (status IN ('investigating','identified','monitoring','resolved','closed')),
  CONSTRAINT marketplace_incidents_title_summary_check
    CHECK (length(btrim(title)) BETWEEN 1 AND 180 AND length(btrim(summary)) BETWEEN 8 AND 4000),
  CONSTRAINT marketplace_incidents_impact_summary_check
    CHECK (impact_summary IS NULL OR length(impact_summary) <= 1000),
  CONSTRAINT marketplace_incidents_version_check CHECK (version >= 1),
  CONSTRAINT marketplace_incidents_resolved_check
    CHECK ((status IN ('resolved','closed') AND resolved_at IS NOT NULL)
      OR (status NOT IN ('resolved','closed') AND resolved_at IS NULL)),
  CONSTRAINT marketplace_incidents_closed_check
    CHECK ((status = 'closed' AND closed_at IS NOT NULL) OR (status <> 'closed' AND closed_at IS NULL))
);

CREATE INDEX marketplace_incidents_status_severity_created_idx
  ON marketplace.incidents(status, severity, created_at);

CREATE TABLE marketplace.incident_events (
  id uuid PRIMARY KEY,
  incident_id uuid NOT NULL REFERENCES marketplace.incidents(id) ON DELETE RESTRICT,
  actor_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  event_type varchar(24) NOT NULL,
  reason_code varchar(48) NOT NULL,
  note varchar(2000),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key varchar(128) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT marketplace_incident_events_idempotency_uidx
    UNIQUE (incident_id, actor_staff_principal_id, idempotency_key),
  CONSTRAINT marketplace_incident_events_type_check
    CHECK (event_type IN ('created','updated','note_added','resolved','closed')),
  CONSTRAINT marketplace_incident_events_reason_check
    CHECK (reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'),
  CONSTRAINT marketplace_incident_events_note_check
    CHECK (note IS NULL OR length(note) <= 2000),
  CONSTRAINT marketplace_incident_events_metadata_check
    CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE INDEX marketplace_incident_events_incident_created_idx
  ON marketplace.incident_events(incident_id, created_at);

CREATE OR REPLACE FUNCTION marketplace.prevent_incident_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'marketplace incident events are append-only';
END;
$$;

CREATE TRIGGER marketplace_incident_events_append_only
BEFORE UPDATE OR DELETE ON marketplace.incident_events
FOR EACH ROW EXECUTE FUNCTION marketplace.prevent_incident_event_mutation();
