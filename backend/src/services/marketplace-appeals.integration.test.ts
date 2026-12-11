import assert from "node:assert/strict";
import test from "node:test";
import { Pool as PgPool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { schema } from "../db/schema.js";
import {
  appListingAppeals, appListingAppealEvents, appListingRevisions,
  appListingReviewEvents, appListingSubmissions, marketplaceNotifications, marketplaceSchema
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { parseStaffAuditKeyring } from "../staff-audit-chain.js";
import { createDeveloperOrganization } from "./marketplace-developers.js";
import {
  claimMarketplaceListingAppeal as claimMarketplaceListingAppealRaw,
  decideMarketplaceListingAppeal as decideMarketplaceListingAppealRaw,
  MarketplaceAppealError,
  recordMarketplaceListingAppealFinding as recordMarketplaceListingAppealFindingRaw,
  submitMarketplaceListingAppeal
} from "./marketplace-appeals.js";

const connectionString = process.env.LOCAL_DATABASE_URL;

const claimMarketplaceListingAppeal = (db: Database, input: Omit<Parameters<typeof claimMarketplaceListingAppealRaw>[1], "auditKeyring">) =>
  claimMarketplaceListingAppealRaw(db, { ...input, auditKeyring: testAuditKeyring });
const recordMarketplaceListingAppealFinding = (db: Database, input: Omit<Parameters<typeof recordMarketplaceListingAppealFindingRaw>[1], "auditKeyring">) =>
  recordMarketplaceListingAppealFindingRaw(db, { ...input, auditKeyring: testAuditKeyring });
const decideMarketplaceListingAppeal = (db: Database, input: Omit<Parameters<typeof decideMarketplaceListingAppealRaw>[1], "auditKeyring">) =>
  decideMarketplaceListingAppealRaw(db, { ...input, auditKeyring: testAuditKeyring });

const testAuditKeyring = parseStaffAuditKeyring(
  JSON.stringify({ "integration-test": btoa("01234567890123456789012345678901") }),
  "integration-test"
)!;

test("listing appeals are tenant-authorized, idempotent, append-only and four-eyes", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new PgPool({ connectionString });
  const db = drizzle(pool, { schema: { ...schema, ...marketplaceSchema } }) as unknown as Database;
  async function addStaffPrincipal(label: string) {
    const id = createUuidV7();
    const authUserId = "appeal-test-" + id;
    await pool.query(
      'INSERT INTO public."user" (id, name, email, email_verified, two_factor_enabled) VALUES ($1, $2, $3, true, true)',
      [authUserId, label, authUserId + "@example.invalid"]
    );
    await pool.query(
      "INSERT INTO public.staff_principals (id, auth_user_id, status, display_label) VALUES ($1, $2, 'active', $3)",
      [id, authUserId, label]
    );
    return id;
  }

  try {
    const ownerId = createUuidV7();
    const outsiderId = createUuidV7();
    await pool.query("INSERT INTO public.canonical_users (id) VALUES ($1), ($2)", [ownerId, outsiderId]);
    const organization = await createDeveloperOrganization(db, {
      actorCanonicalUserId: ownerId,
      slug: "appeal-publisher-" + ownerId.slice(-8),
      displayName: "Appeal Publisher"
    });
    await pool.query("UPDATE marketplace.developers SET status = 'active', verification_status = 'verified' WHERE id = $1", [organization.id]);
    const appId = createUuidV7();
    const revisionId = createUuidV7();
    const submissionId = createUuidV7();
    const now = new Date();
    const checksum = "c".repeat(64);
    const reviewerId = await addStaffPrincipal("Original Reviewer");
    const approverId = await addStaffPrincipal("Original Approver");
    const appealReviewerId = await addStaffPrincipal("Independent Appeal Reviewer");
    const appealApproverId = await addStaffPrincipal("Independent Appeal Approver");

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO marketplace.apps (id, developer_id, slug, app_type, status, created_by_canonical_user_id) VALUES ($1, $2, $3, 'app', 'draft', $4)",
        [appId, organization.id, "appeal-app-" + appId.slice(-8), ownerId]
      );
      await client.query(
        "INSERT INTO marketplace.app_listing_revisions (id, app_id, revision_number, content_locale, name, description, metadata_checksum) VALUES ($1, $2, 1, 'en-US', 'Appeal App', 'A listing prepared for appeal testing.', $3)",
        [revisionId, appId, checksum]
      );
      await client.query(
        "INSERT INTO marketplace.app_listing_submissions (id, app_id, submission_number, idempotency_key, submitted_by_canonical_user_id, status, snapshot, snapshot_checksum, revision_count, submitted_at) VALUES ($1, $2, 1, $3, $4, 'submitted', $5::jsonb, $6, 1, $7)",
        [submissionId, appId, "appeal-submission-" + submissionId.slice(-8), ownerId,
          JSON.stringify({ schemaVersion: 1, app: { id: appId }, revisions: [{ revisionId, locale: "en-US", revisionNumber: 1, metadataChecksum: checksum }] }),
          "d".repeat(64), now]
      );
      await client.query(
        "INSERT INTO marketplace.app_listing_submission_revisions (submission_id, revision_id, content_locale, revision_number, metadata_checksum) VALUES ($1, $2, 'en-US', 1, $3)",
        [submissionId, revisionId, checksum]
      );
      await client.query(
        "UPDATE marketplace.app_listing_revisions SET status = 'submitted', submitted_by_canonical_user_id = $2, submitted_at = $3 WHERE id = $1",
        [revisionId, ownerId, now]
      );
      await client.query(
        "UPDATE marketplace.app_listing_submissions SET status = 'in_review', updated_at = $2 WHERE id = $1",
        [submissionId, now]
      );
      await client.query(
        "INSERT INTO marketplace.app_listing_review_assignments (id, submission_id, reviewer_staff_principal_id, assigned_by_staff_principal_id, status, assigned_at, completed_at, reason) VALUES ($1, $2, $3, $3, 'completed', $4, $4, 'Original review assignment for appeal test')",
        [createUuidV7(), submissionId, reviewerId, now]
      );
      await client.query(
        "INSERT INTO marketplace.app_listing_review_events (id, submission_id, actor_staff_principal_id, event_type, reason_code, note, evidence, created_at) VALUES ($1, $2, $3, 'finding', 'policy.review', 'The listing requires a second look.', '{}'::jsonb, $4)",
        [createUuidV7(), submissionId, reviewerId, now]
      );
      await client.query(
        "INSERT INTO marketplace.app_listing_review_events (id, submission_id, actor_staff_principal_id, event_type, reason_code, note, evidence, created_at) VALUES ($1, $2, $3, 'rejected', 'policy.reject', 'The original decision rejected the listing.', '{}'::jsonb, $4)",
        [createUuidV7(), submissionId, approverId, now]
      );
      await client.query(
        "UPDATE marketplace.app_listing_submissions SET status = 'rejected', reviewed_by_staff_principal_id = $2, reviewed_at = $3, decision_code = 'policy.reject', decision_note = 'The original decision rejected the listing.', updated_at = $3 WHERE id = $1",
        [submissionId, approverId, now]
      );
      await client.query(
        "UPDATE marketplace.app_listing_revisions SET status = 'rejected', reviewed_by_staff_principal_id = $2, reviewed_at = $3, decision_code = 'policy.reject', decision_note = 'The original decision rejected the listing.', updated_at = $3 WHERE id = $1",
        [revisionId, approverId, now]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    await assert.rejects(
      () => submitMarketplaceListingAppeal(db, {
        developerId: organization.id, appId, submissionId,
        appellantCanonicalUserId: outsiderId,
        idempotencyKey: "appeal-outsider-key-0001",
        reason: "The rejection did not address the evidence."
      }),
      (error: unknown) => error instanceof MarketplaceAppealError && error.code === "FORBIDDEN"
    );

    const opened = await submitMarketplaceListingAppeal(db, {
      developerId: organization.id, appId, submissionId,
      appellantCanonicalUserId: ownerId,
      idempotencyKey: "appeal-owner-key-000001",
      reason: "The rejection did not address the evidence supplied in the submission.",
      evidence: { evidenceRef: "private://appeal/owner-evidence" }
    });
    assert.equal(opened.status, "open");
    assert.equal(opened.replayed, false);

    const replay = await submitMarketplaceListingAppeal(db, {
      developerId: organization.id, appId, submissionId,
      appellantCanonicalUserId: ownerId,
      idempotencyKey: "appeal-owner-key-000001",
      reason: "The rejection did not address the evidence supplied in the submission.",
      evidence: { evidenceRef: "private://appeal/owner-evidence" }
    });
    assert.equal(replay.appealId, opened.appealId);
    assert.equal(replay.replayed, true);

    await assert.rejects(
      () => claimMarketplaceListingAppeal(db, {
        appealId: opened.appealId,
        staffPrincipalId: reviewerId,
        idempotencyKey: "appeal-original-reviewer-0001",
        reason: "The original reviewer must not review this appeal."
      }),
      (error: unknown) => error instanceof MarketplaceAppealError && error.code === "FOUR_EYES_REQUIRED"
    );

    const claimed = await claimMarketplaceListingAppeal(db, {
      appealId: opened.appealId,
      staffPrincipalId: appealReviewerId,
      idempotencyKey: "appeal-claim-reviewer-0001",
      reason: "Claiming this appeal for an independent evidence review."
    });
    assert.equal(claimed.assignedToStaffPrincipalId, appealReviewerId);
    assert.equal(claimed.replayed, false);
    const claimReplay = await claimMarketplaceListingAppeal(db, {
      appealId: opened.appealId,
      staffPrincipalId: appealReviewerId,
      idempotencyKey: "appeal-claim-reviewer-0001",
      reason: "Claiming this appeal for an independent evidence review."
    });
    assert.equal(claimReplay.replayed, true);

    const finding = await recordMarketplaceListingAppealFinding(db, {
      appealId: opened.appealId,
      staffPrincipalId: appealReviewerId,
      idempotencyKey: "appeal-finding-reviewer-0001",
      reasonCode: "appeal.evidence_review",
      note: "The submitted evidence materially addresses the original rejection reason.",
      evidence: { evidenceRef: "private://appeal/reviewed-evidence" }
    });
    assert.equal(finding.replayed, false);
    const findingReplay = await recordMarketplaceListingAppealFinding(db, {
      appealId: opened.appealId,
      staffPrincipalId: appealReviewerId,
      idempotencyKey: "appeal-finding-reviewer-0001",
      reasonCode: "appeal.evidence_review",
      note: "The submitted evidence materially addresses the original rejection reason.",
      evidence: { evidenceRef: "private://appeal/reviewed-evidence" }
    });
    assert.equal(findingReplay.eventId, finding.eventId);
    assert.equal(findingReplay.replayed, true);

    await assert.rejects(
      () => decideMarketplaceListingAppeal(db, {
        appealId: opened.appealId, staffPrincipalId: reviewerId,
        idempotencyKey: "appeal-reviewer-key-0001",
        outcome: "overturned", reasonCode: "appeal.reopened",
        note: "The original rejection must be independently reviewed again."
      }),
      (error: unknown) => error instanceof MarketplaceAppealError && error.code === "FOUR_EYES_REQUIRED"
    );

    await assert.rejects(
      () => decideMarketplaceListingAppeal(db, {
        appealId: opened.appealId, staffPrincipalId: approverId,
        idempotencyKey: "appeal-original-approver-0001",
        outcome: "overturned", reasonCode: "appeal.reopened",
        note: "The original listing approver must not decide this appeal."
      }),
      (error: unknown) => error instanceof MarketplaceAppealError && error.code === "FOUR_EYES_REQUIRED"
    );

    await assert.rejects(
      () => decideMarketplaceListingAppeal(db, {
        appealId: opened.appealId, staffPrincipalId: appealReviewerId,
        idempotencyKey: "appeal-reviewer-key-0002",
        outcome: "overturned", reasonCode: "appeal.reopened",
        note: "The assigned appeal reviewer cannot approve their own recommendation."
      }),
      (error: unknown) => error instanceof MarketplaceAppealError && error.code === "FOUR_EYES_REQUIRED"
    );

    const decision = await decideMarketplaceListingAppeal(db, {
      appealId: opened.appealId, staffPrincipalId: appealApproverId,
      idempotencyKey: "appeal-approver-key-0001",
      outcome: "overturned", reasonCode: "appeal.reopened",
      note: "The original rejection did not address the evidence; submit a fresh revision."
    });
    assert.equal(decision.status, "overturned");
    assert.equal(decision.draftRevisionIds.length, 1);
    assert.equal(decision.replayed, false);

    const decisionReplay = await decideMarketplaceListingAppeal(db, {
      appealId: opened.appealId, staffPrincipalId: appealApproverId,
      idempotencyKey: "appeal-approver-key-0001",
      outcome: "overturned", reasonCode: "appeal.reopened",
      note: "The original rejection did not address the evidence; submit a fresh revision."
    });
    assert.equal(decisionReplay.replayed, true);
    assert.deepEqual(decisionReplay.draftRevisionIds, decision.draftRevisionIds);
    const appealNotifications = await db.select().from(marketplaceNotifications)
      .where(eq(marketplaceNotifications.recipientCanonicalUserId, ownerId));
    assert.equal(appealNotifications.filter((item) => item.eventType === "listing.appeal.decided").length, 1);
    assert.equal(appealNotifications[0]?.classification, "optional");
    assert.equal(appealNotifications[0]?.category, "review");

    const [submission] = await db.select().from(appListingSubmissions).where(eq(appListingSubmissions.id, submissionId));
    assert.equal(submission?.status, "changes_requested");
    assert.equal(submission?.snapshotChecksum, "d".repeat(64));
    const [appeal] = await db.select().from(appListingAppeals).where(eq(appListingAppeals.id, opened.appealId));
    assert.equal(appeal?.status, "overturned");
    const [draft] = await db.select().from(appListingRevisions).where(eq(appListingRevisions.id, decision.draftRevisionIds[0]!));
    assert.equal(draft?.status, "draft");
    const events = await db.select().from(appListingAppealEvents).where(eq(appListingAppealEvents.appealId, opened.appealId));
    assert.equal(events.length, 4);
    assert.ok(events.some((event) => event.eventType === "assigned" && event.actorStaffPrincipalId === appealReviewerId));
    assert.ok(events.some((event) => event.eventType === "finding" && event.actorStaffPrincipalId === appealReviewerId));
    const timeline = await db.select().from(appListingReviewEvents).where(eq(appListingReviewEvents.submissionId, submissionId));
    assert.ok(timeline.some((event) => event.eventType === "appeal_decided" && event.actorStaffPrincipalId === appealApproverId));
  } finally {
    await pool.end();
  }
});
