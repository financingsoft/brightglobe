# Marketplace SQL drafts

Files in this directory are non-executable design candidates. They are not part of Drizzle's normal migration journal and must not be applied to Neon.

The current candidate expects public.canonical_users(id UUID) from the existing BrightGlobe identity foundation. It creates only the isolated marketplace schema and does not create roles or grants.

The matching .assertions.sql file checks catalog-level structure. The .behavior.sql file exercises key state transitions and rejection paths against disposable PostgreSQL, including published slug immutability, locale publication uniqueness, review uniqueness/edit pointers, category limits, Android-only APK eligibility, distribution revocation safety, append-only audit and outbox tag validation.

The candidate is named 0022 because PR #9 independently reserves 0021 for the BG reward foundation. Before promoting this file into backend/drizzle:
1. Integrate and review the migration ordering with the BG reward branch.
2. Regenerate the Drizzle journal on the final integration branch.
3. Run the SQL against a disposable PostgreSQL database with the canonical identity prerequisite.
4. Run the SQL assertions and concurrency/state-transition tests.
5. Review all constraints, triggers, grants and rollback/forward-recovery behavior.

Never use this folder as a migration target in a deployment workflow.


## First-party review moderation data draft (0039)

`0039_globe_play_review_moderation_data.sql` is an unpromoted Marketplace SQL candidate. It depends on the Marketplace source schema and Staff Principal/RBAC foundation. Keep it out of the Drizzle production migration journal until the Marketplace base schema itself is formally promoted, its legacy-data preflight is resolved, and the review-specific assertions and behavior tests run against a disposable PostgreSQL database. Never apply it to shared Neon, Staging or Production as part of this PR.


## Review enforcement and publisher response draft (0040)

`0040_globe_play_review_enforcement_and_publisher_responses.sql` depends on the review moderation data candidate `0039_globe_play_review_moderation_data.sql`. It adds only the two-person published-review enforcement request model and the one-response-per-review publisher response/revision model. The backend CI applies both drafts to disposable PostgreSQL, then runs the 0040 catalog and behavior assertions. These remain unpromoted drafts; no shared database is modified.
