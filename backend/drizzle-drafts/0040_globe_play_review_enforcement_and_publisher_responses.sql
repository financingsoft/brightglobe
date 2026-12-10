-- Draft only. Depends on the Marketplace source schema and review moderation draft 0039.
--> statement-breakpoint
CREATE TABLE marketplace.review_enforcement_requests (
  id uuid PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES marketplace.reviews(id) ON DELETE RESTRICT,
  action_type varchar(16) NOT NULL,
  requested_by_staff_principal_id uuid NOT NULL REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  approved_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL DEFAULT 'pending',
  reason_code varchar(48) NOT NULL,
  note text NOT NULL,
  idempotency_key varchar(128) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  CONSTRAINT review_enforcement_requests_action_check CHECK (action_type IN ('hide','remove','restore')),
  CONSTRAINT review_enforcement_requests_status_check CHECK (status IN ('pending','approved','rejected')),
  CONSTRAINT review_enforcement_requests_reason_check CHECK (reason_code IN ('spam_or_advertising','off_topic_or_not_firsthand','abusive_or_hateful','threat_or_violence','personal_or_sensitive_data','impersonation_or_fraud','illegal_or_dangerous_content','sexual_or_exploitative_content','copyright_or_ip','undisclosed_publisher_affiliation','coordinated_rating_manipulation','other_policy_violation')),
  CONSTRAINT review_enforcement_requests_note_check CHECK (length(btrim(note)) BETWEEN 8 AND 10000),
  CONSTRAINT review_enforcement_requests_idempotency_check CHECK (length(btrim(idempotency_key)) BETWEEN 16 AND 128),
  CONSTRAINT review_enforcement_requests_decision_check CHECK (
    (status = 'pending' AND approved_by_staff_principal_id IS NULL AND decided_at IS NULL)
    OR
    (status IN ('approved','rejected') AND approved_by_staff_principal_id IS NOT NULL
      AND approved_by_staff_principal_id <> requested_by_staff_principal_id AND decided_at IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX review_enforcement_requests_idempotency_uidx
  ON marketplace.review_enforcement_requests(review_id, requested_by_staff_principal_id, idempotency_key);
--> statement-breakpoint
CREATE INDEX review_enforcement_requests_status_created_idx
  ON marketplace.review_enforcement_requests(status, created_at);
--> statement-breakpoint
CREATE TABLE marketplace.publisher_responses (
  id uuid PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES marketplace.reviews(id) ON DELETE RESTRICT,
  developer_id uuid NOT NULL REFERENCES marketplace.developers(id) ON DELETE RESTRICT,
  author_canonical_user_id uuid NOT NULL REFERENCES public.canonical_users(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL DEFAULT 'pending',
  published_revision_id uuid,
  pending_revision_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT publisher_responses_status_check CHECK (status IN ('pending','published','rejected','hidden','removed')),
  CONSTRAINT publisher_responses_published_pointer_check CHECK (status <> 'published' OR published_revision_id IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX publisher_responses_review_uidx
  ON marketplace.publisher_responses(review_id);
--> statement-breakpoint
CREATE INDEX publisher_responses_developer_status_idx
  ON marketplace.publisher_responses(developer_id,status,created_at);
--> statement-breakpoint
CREATE TABLE marketplace.publisher_response_revisions (
  id uuid PRIMARY KEY,
  response_id uuid NOT NULL REFERENCES marketplace.publisher_responses(id) ON DELETE RESTRICT,
  revision_number integer NOT NULL,
  body text NOT NULL,
  moderation_status varchar(16) NOT NULL DEFAULT 'pending',
  reviewed_by_staff_principal_id uuid REFERENCES public.staff_principals(id) ON DELETE RESTRICT,
  decision_code varchar(48),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  CONSTRAINT publisher_response_revisions_number_check CHECK (revision_number > 0),
  CONSTRAINT publisher_response_revisions_body_check CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
  CONSTRAINT publisher_response_revisions_status_check CHECK (moderation_status IN ('pending','approved','rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX publisher_response_revisions_number_uidx
  ON marketplace.publisher_response_revisions(response_id,revision_number);
--> statement-breakpoint
CREATE UNIQUE INDEX publisher_response_revisions_response_id_id_uidx
  ON marketplace.publisher_response_revisions(response_id,id);
--> statement-breakpoint
ALTER TABLE marketplace.publisher_responses
  ADD CONSTRAINT publisher_responses_published_revision_fk
    FOREIGN KEY (id,published_revision_id)
    REFERENCES marketplace.publisher_response_revisions(response_id,id) ON DELETE RESTRICT,
  ADD CONSTRAINT publisher_responses_pending_revision_fk
    FOREIGN KEY (id,pending_revision_id)
    REFERENCES marketplace.publisher_response_revisions(response_id,id) ON DELETE RESTRICT;

--> statement-breakpoint
-- Publisher response authoring is isolated to the private developer Worker.
-- It may read published review state, create immutable response revisions and
-- move only the response's pending pointer. It cannot edit user reviews.
GRANT SELECT ON TABLE marketplace.reviews,
  marketplace.publisher_responses,
  marketplace.publisher_response_revisions
  TO brightglobe_play_developer_app;
GRANT INSERT (
  id, review_id, developer_id, author_canonical_user_id, status,
  published_revision_id, pending_revision_id, created_at, updated_at
) ON TABLE marketplace.publisher_responses TO brightglobe_play_developer_app;
GRANT UPDATE (status, pending_revision_id, updated_at)
  ON TABLE marketplace.publisher_responses TO brightglobe_play_developer_app;
GRANT INSERT (
  id, response_id, revision_number, body, moderation_status, created_at
) ON TABLE marketplace.publisher_response_revisions TO brightglobe_play_developer_app;

--> statement-breakpoint
-- The dedicated staff Worker can read the queue and decide response revisions.
-- It receives no developer authoring privileges or public projection write access.
GRANT SELECT ON TABLE marketplace.reviews,
  marketplace.apps,
  marketplace.publisher_responses,
  marketplace.publisher_response_revisions
  TO brightglobe_play_staff_review_app;
-- The review row is locked while checking response eligibility so moderation
-- cannot approve a response concurrently with a review state transition.
GRANT UPDATE (updated_at) ON TABLE marketplace.reviews TO brightglobe_play_staff_review_app;
GRANT UPDATE (status, published_revision_id, pending_revision_id, updated_at)
  ON TABLE marketplace.publisher_responses TO brightglobe_play_staff_review_app;
GRANT UPDATE (moderation_status, reviewed_by_staff_principal_id, decision_code, reviewed_at)
  ON TABLE marketplace.publisher_response_revisions TO brightglobe_play_staff_review_app;
