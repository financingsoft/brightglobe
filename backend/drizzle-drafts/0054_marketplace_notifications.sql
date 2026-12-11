-- DRAFT ONLY. User notification inbox, opt-in preferences and durable email delivery.
-- This migration is additive and must be rehearsed on isolated PostgreSQL before
-- any separately authorized shared Neon migration. No new queue or Worker is created.

CREATE TABLE marketplace.notification_preferences (
  canonical_user_id uuid PRIMARY KEY REFERENCES public.canonical_users(id) ON DELETE CASCADE,
  email_optional_enabled boolean NOT NULL DEFAULT false,
  email_frequency varchar(16) NOT NULL DEFAULT 'immediate',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_preferences_frequency_check
    CHECK (email_frequency IN ('immediate','daily','weekly'))
);

CREATE TABLE marketplace.notifications (
  id uuid PRIMARY KEY,
  recipient_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE CASCADE,
  event_type varchar(64) NOT NULL,
  category varchar(24) NOT NULL,
  classification varchar(16) NOT NULL,
  title varchar(180) NOT NULL,
  body varchar(1000) NOT NULL,
  target_path varchar(500),
  idempotency_key varchar(160) NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  CONSTRAINT marketplace_notifications_idempotency_uidx UNIQUE (idempotency_key),
  CONSTRAINT marketplace_notifications_event_type_check
    CHECK (event_type ~ '^[a-z][a-z0-9_.-]{1,63}$'),
  CONSTRAINT marketplace_notifications_category_check
    CHECK (category IN ('security','account','app_update','review','policy','support')),
  CONSTRAINT marketplace_notifications_classification_check
    CHECK (classification IN ('mandatory','optional')),
  CONSTRAINT marketplace_notifications_content_check
    CHECK (length(btrim(title)) BETWEEN 1 AND 180 AND length(btrim(body)) BETWEEN 1 AND 1000),
  CONSTRAINT marketplace_notifications_target_path_check
    CHECK (target_path IS NULL OR (left(target_path, 1) = '/' AND left(target_path, 2) <> '//'
      AND position('..' in target_path) = 0 AND position('#' in target_path) = 0))
);

CREATE INDEX marketplace_notifications_recipient_created_idx
  ON marketplace.notifications(recipient_canonical_user_id, created_at, id);
CREATE INDEX marketplace_notifications_recipient_unread_idx
  ON marketplace.notifications(recipient_canonical_user_id, created_at)
  WHERE read_at IS NULL;

CREATE TABLE marketplace.notification_deliveries (
  id uuid PRIMARY KEY,
  notification_id uuid NOT NULL REFERENCES marketplace.notifications(id) ON DELETE CASCADE,
  channel varchar(16) NOT NULL,
  frequency varchar(16) NOT NULL DEFAULT 'immediate',
  status varchar(16) NOT NULL DEFAULT 'pending',
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_owner varchar(120),
  lease_expires_at timestamptz,
  idempotency_key varchar(180) NOT NULL,
  provider_message_id varchar(120),
  last_error_code varchar(80),
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_deliveries_notification_channel_uidx UNIQUE (notification_id, channel),
  CONSTRAINT notification_deliveries_idempotency_uidx UNIQUE (idempotency_key),
  CONSTRAINT notification_deliveries_channel_check CHECK (channel IN ('email')),
  CONSTRAINT notification_deliveries_frequency_check CHECK (frequency IN ('immediate','daily','weekly')),
  CONSTRAINT notification_deliveries_status_check CHECK (status IN ('pending','processing','submitted','skipped','dead_letter')),
  CONSTRAINT notification_deliveries_attempt_count_check CHECK (attempt_count >= 0),
  CONSTRAINT notification_deliveries_lease_check
    CHECK ((status = 'processing' AND lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)
      OR (status <> 'processing' AND lease_owner IS NULL AND lease_expires_at IS NULL))
);

CREATE INDEX notification_deliveries_pending_idx
  ON marketplace.notification_deliveries(next_attempt_at, created_at)
  WHERE status IN ('pending','processing');
