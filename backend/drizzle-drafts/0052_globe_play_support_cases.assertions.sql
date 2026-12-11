DO $$
DECLARE
  missing_count integer;
BEGIN
  SELECT count(*) INTO missing_count
  FROM (VALUES
    ('support_cases'),
    ('support_case_messages'),
    ('support_case_events')
  ) required(table_name)
  LEFT JOIN information_schema.tables t
    ON t.table_schema = 'marketplace' AND t.table_name = required.table_name
  WHERE t.table_name IS NULL;
  IF missing_count <> 0 THEN
    RAISE EXCEPTION 'Round 10 support schema missing % tables', missing_count;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'support_case_messages_immutable_trigger' AND NOT tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'support_case_events_immutable_trigger' AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Support messages and events must be append-only';
  END IF;

  IF NOT (
    SELECT c.relrowsecurity FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'marketplace' AND c.relname = 'support_cases'
  ) OR NOT (
    SELECT c.relrowsecurity FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'marketplace' AND c.relname = 'support_case_messages'
  ) OR NOT (
    SELECT c.relrowsecurity FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'marketplace' AND c.relname = 'support_case_events'
  ) THEN
    RAISE EXCEPTION 'Requester support tables must enforce row-level security';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'marketplace' AND tablename = 'support_case_messages' AND policyname = 'support_case_messages_requester_select')
     OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'marketplace' AND tablename = 'support_cases' AND policyname = 'support_cases_staff_all') THEN
    RAISE EXCEPTION 'Requester and staff support RLS policies are incomplete';
  END IF;

  IF NOT has_column_privilege('brightglobe_play_developer_app', 'marketplace.support_cases', 'sla_due_at', 'INSERT') THEN
    RAISE EXCEPTION 'Requester Worker must insert only the server-computed SLA due date';
  END IF;

  IF NOT has_table_privilege('brightglobe_play_developer_app', 'marketplace.support_cases', 'SELECT')
     OR NOT has_any_column_privilege('brightglobe_play_developer_app', 'marketplace.support_case_messages', 'INSERT')
     OR NOT has_any_column_privilege('brightglobe_play_developer_app', 'marketplace.support_case_events', 'INSERT')
     OR has_table_privilege('brightglobe_play_developer_app', 'marketplace.support_cases', 'UPDATE')
     OR has_table_privilege('brightglobe_play_developer_app', 'marketplace.support_case_events', 'DELETE') THEN
    RAISE EXCEPTION 'Requester Worker must have only bounded support-case create/read access';
  END IF;

  IF NOT has_table_privilege('brightglobe_play_staff_review_app', 'marketplace.support_cases', 'UPDATE') THEN
    RAISE EXCEPTION 'Staff review role must update support case state';
  END IF;
  IF has_table_privilege('brightglobe_play_staff_review_app', 'marketplace.support_case_messages', 'UPDATE')
     OR has_table_privilege('brightglobe_play_staff_review_app', 'marketplace.support_case_events', 'DELETE') THEN
    RAISE EXCEPTION 'Staff review role must not mutate support history';
  END IF;
END $$;
