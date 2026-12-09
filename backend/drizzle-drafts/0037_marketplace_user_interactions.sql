-- Round 8 user interactions: private app bookmarks and developer follows.
-- Draft only: do not apply to shared Neon/Staging without separate approval.
CREATE TABLE IF NOT EXISTS marketplace.app_bookmarks (
  app_id uuid NOT NULL REFERENCES marketplace.apps(id) ON DELETE RESTRICT,
  canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_bookmarks_pk PRIMARY KEY (app_id, canonical_user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS app_bookmarks_user_created_idx
  ON marketplace.app_bookmarks (canonical_user_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS app_bookmarks_app_created_idx
  ON marketplace.app_bookmarks (app_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS marketplace.developer_follows (
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT developer_follows_pk PRIMARY KEY (developer_id, canonical_user_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS developer_follows_user_created_idx
  ON marketplace.developer_follows (canonical_user_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS developer_follows_developer_created_idx
  ON marketplace.developer_follows (developer_id, created_at DESC);
