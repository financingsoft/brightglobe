import assert from "node:assert/strict";
import test from "node:test";
import { Pool as PgPool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { schema, staffAuditEvents } from "../db/schema.js";
import {
  appListingReportEvents, appListingReports, apps, domainOutbox, marketplaceAnalyticsEvents, marketplaceSchema
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { createDeveloperOrganization } from "./marketplace-developers.js";
import {
  claimMarketplaceListingReport as claimMarketplaceListingReportRaw,
  executeMarketplaceListingTakedown as executeMarketplaceListingTakedownRaw,
  getMarketplaceListingReportForReporter, isMarketplaceListingReportAssignedToStaff, MarketplaceReportError,
  recordMarketplaceListingReportFinding as recordMarketplaceListingReportFindingRaw,
  submitMarketplaceListingReport
} from "./marketplace-reports.js";
import { parseStaffAuditKeyring } from "../staff-audit-chain.js";

const testAuditKeyring = parseStaffAuditKeyring(
  JSON.stringify({ "integration-test": btoa("01234567890123456789012345678901") }),
  "integration-test"
)!;

const claimMarketplaceListingReport = (db: Database, input: Omit<Parameters<typeof claimMarketplaceListingReportRaw>[1], "auditKeyring">) =>
  claimMarketplaceListingReportRaw(db, { ...input, auditKeyring: testAuditKeyring });
const recordMarketplaceListingReportFinding = (db: Database, input: Omit<Parameters<typeof recordMarketplaceListingReportFindingRaw>[1], "auditKeyring">) =>
  recordMarketplaceListingReportFindingRaw(db, { ...input, auditKeyring: testAuditKeyring });
const executeMarketplaceListingTakedown = (db: Database, input: Omit<Parameters<typeof executeMarketplaceListingTakedownRaw>[1], "auditKeyring">) =>
  executeMarketplaceListingTakedownRaw(db, { ...input, auditKeyring: testAuditKeyring });

const connectionString = process.env.LOCAL_DATABASE_URL;

test("listing reports enforce copyright notice evidence, reporter privacy and four-eyes takedown", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new PgPool({ connectionString });
  const db = drizzle(pool, { schema: { ...schema, ...marketplaceSchema } }) as unknown as Database;
  async function addStaffPrincipal(label: string) {
    const id = createUuidV7();
    const authUserId = "marketplace-report-staff-" + id;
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
    const reporterId = createUuidV7();
    const outsiderId = createUuidV7();
    await pool.query("INSERT INTO public.canonical_users (id) VALUES ($1), ($2)", [reporterId, outsiderId]);
    const organization = await createDeveloperOrganization(db, {
      actorCanonicalUserId: reporterId,
      slug: "report-publisher-" + reporterId.slice(-8),
      displayName: "Report Publisher"
    });
    await pool.query("UPDATE marketplace.developers SET status = 'active', verification_status = 'verified' WHERE id = $1", [organization.id]);

    const appId = createUuidV7();
    const revisionId = createUuidV7();
    const now = new Date();
    await pool.query(
      "INSERT INTO marketplace.apps (id, developer_id, slug, app_type, status, aggregate_version, created_by_canonical_user_id, created_at, updated_at) VALUES ($1, $2, $3, 'app', 'draft', 1, $4, $5, $5)",
      [appId, organization.id, "report-app-" + appId.slice(-8), reporterId, now]
    );
    const reviewerId = await addStaffPrincipal("Report Reviewer");
    const takedownApproverId = await addStaffPrincipal("Takedown Approver");
    await pool.query(
      "INSERT INTO marketplace.app_listing_revisions (id, app_id, revision_number, content_locale, name, description, metadata_checksum, status, created_at, updated_at) VALUES ($1, $2, 1, 'en-US', 'Reported App', 'A published listing used to exercise the report and takedown workflow.', $3, 'draft', $4, $4)",
      [revisionId, appId, "f".repeat(64), now]
    );
    const categoryId = createUuidV7();
    await pool.query("INSERT INTO marketplace.categories (id, slug, status) VALUES ($1, $2, 'active')", [categoryId, "report-category-" + categoryId.slice(-8)]);
    await pool.query("INSERT INTO marketplace.category_localizations (category_id, locale, name) VALUES ($1, 'en-US', 'Report Test Category')", [categoryId]);
    await pool.query("INSERT INTO marketplace.app_listing_revision_categories (revision_id, category_id) VALUES ($1, $2)", [revisionId, categoryId]);
    await pool.query("INSERT INTO marketplace.app_listing_platform_targets (id, revision_id, platform) VALUES ($1, $2, 'android')", [createUuidV7(), revisionId]);
    await pool.query(
      "UPDATE marketplace.app_listing_revisions SET status = 'approved', reviewed_by_staff_principal_id = $2, reviewed_at = $3, decision_code = 'listing.approved', decision_note = 'Approved for the report lifecycle integration fixture.' WHERE id = $1",
      [revisionId, reviewerId, now]
    );
    await pool.query("UPDATE marketplace.app_listing_revisions SET status = 'published', published_at = $2 WHERE id = $1", [revisionId, now]);
    await pool.query("UPDATE marketplace.apps SET status = 'published' WHERE id = $1", [appId]);
    const restoreApproverId = await addStaffPrincipal("Restoration Approver");
    const notice = {
      claimantName: "Rights Holder",
      claimantEmail: "rights@example.invalid",
      claimantPhone: "+1 555 010 0100",
      claimantAddress: "100 Example Street, Phoenix, AZ",
      copyrightedWork: "Original artwork and written description created by the claimant.",
      infringingMaterial: "The app icon and listing description at the published app URL.",
      goodFaithStatement: true,
      accuracyStatement: true,
      authorityStatement: true,
      electronicSignature: "Rights Holder"
    };
    await assert.rejects(
      () => submitMarketplaceListingReport(db, {
        appId, reporterCanonicalUserId: reporterId, reportType: "copyright",
        reasonCode: "copyright.infringement", details: "The published listing uses my copyrighted work without permission.",
        copyrightNotice: { ...notice, goodFaithStatement: false }, idempotencyKey: "copyright-report-invalid-0001"
      }),
      (error: unknown) => error instanceof MarketplaceReportError && error.code === "INVALID_INPUT"
    );

    const opened = await submitMarketplaceListingReport(db, {
      appId, revisionId, reporterCanonicalUserId: reporterId, reportType: "copyright",
      reasonCode: "copyright.infringement", details: "The published listing uses my copyrighted work without permission.",
      copyrightNotice: notice, evidence: { workReference: "private://copyright/evidence/1" },
      idempotencyKey: "copyright-report-valid-0001"
    });
    assert.equal(opened.status, "open");
    assert.equal(opened.replayed, false);
    const reportAnalytics = await db.select().from(marketplaceAnalyticsEvents)
      .where(eq(marketplaceAnalyticsEvents.canonicalUserId, reporterId));
    const submittedReportEvents = reportAnalytics.filter((event) => event.eventName === "report_submitted" && event.appId === appId);
    assert.equal(submittedReportEvents.length, 1);
    assert.equal(submittedReportEvents[0]?.platform, "unknown");
    assert.equal(submittedReportEvents[0]?.locale, "und");
    const replay = await submitMarketplaceListingReport(db, {
      appId, revisionId, reporterCanonicalUserId: reporterId, reportType: "copyright",
      reasonCode: "copyright.infringement", details: "The published listing uses my copyrighted work without permission.",
      copyrightNotice: notice, evidence: { workReference: "private://copyright/evidence/1" },
      idempotencyKey: "copyright-report-valid-0001"
    });
    assert.equal(replay.reportId, opened.reportId);
    assert.equal(replay.replayed, true);
    const reportAnalyticsAfterReplay = await db.select().from(marketplaceAnalyticsEvents)
      .where(eq(marketplaceAnalyticsEvents.canonicalUserId, reporterId));
    assert.equal(reportAnalyticsAfterReplay.filter((event) => event.eventName === "report_submitted" && event.appId === appId).length, 1);
    await assert.rejects(
      () => getMarketplaceListingReportForReporter(db, { reportId: opened.reportId, reporterCanonicalUserId: outsiderId }),
      (error: unknown) => error instanceof MarketplaceReportError && error.code === "NOT_FOUND"
    );

    assert.equal(await isMarketplaceListingReportAssignedToStaff(db, opened.reportId, reviewerId), false);
    const claim = await claimMarketplaceListingReport(db, {
      reportId: opened.reportId, staffPrincipalId: reviewerId,
      idempotencyKey: "report-claim-idempotency-001"
    });
    assert.equal(claim.replayed, false);
    assert.equal(await isMarketplaceListingReportAssignedToStaff(db, opened.reportId, reviewerId), true);
    assert.equal(await isMarketplaceListingReportAssignedToStaff(db, opened.reportId, takedownApproverId), false);
    const claimReplay = await claimMarketplaceListingReport(db, {
      reportId: opened.reportId, staffPrincipalId: reviewerId,
      idempotencyKey: "report-claim-idempotency-001"
    });
    assert.equal(claimReplay.replayed, true);
    await recordMarketplaceListingReportFinding(db, {
      reportId: opened.reportId, staffPrincipalId: reviewerId,
      idempotencyKey: "report-finding-idempotency-001",
      reasonCode: "copyright.evidence.received",
      note: "The claimant supplied an identifiable original work and a specific allegedly infringing listing location.",
      evidence: { reviewRef: "private://copyright/review/1" }
    });
    await assert.rejects(
      () => executeMarketplaceListingTakedown(db, {
        reportId: opened.reportId, staffPrincipalId: reviewerId,
        idempotencyKey: "report-takedown-same-reviewer-001",
        reasonCode: "copyright.confirmed", note: "The report is substantiated and requires immediate listing suspension."
      }),
      (error: unknown) => error instanceof MarketplaceReportError && error.code === "FOUR_EYES_REQUIRED"
    );

    const takedown = await executeMarketplaceListingTakedown(db, {
      reportId: opened.reportId, staffPrincipalId: takedownApproverId,
      idempotencyKey: "report-takedown-independent-001",
      reasonCode: "copyright.confirmed", note: "The report is substantiated and requires immediate listing suspension."
    });
    assert.equal(takedown.status, "actioned");
    assert.equal(takedown.aggregateVersion, 2);
    const [suspended] = await db.select().from(apps).where(eq(apps.id, appId));
    assert.equal(suspended?.status, "suspended");
    assert.equal(suspended?.takedownReportId, opened.reportId);
    const deleteEvents = await db.select().from(domainOutbox).where(eq(domainOutbox.aggregateId, appId));
    const deleteEvent = deleteEvents.find((event) => event.eventType === "app.projection.delete.v1");
    assert.ok(deleteEvent);
    assert.deepEqual(deleteEvent?.payload, { slug: "report-app-" + appId.slice(-8), locale: "en-US" });
    assert.ok(deleteEvent?.invalidationTags.includes("app:report-app-" + appId.slice(-8) + ":reviews"));
    assert.ok(deleteEvent?.invalidationTags.includes("app:report-app-" + appId.slice(-8) + ":rating"));
    assert.ok(deleteEvent?.invalidationTags.includes("locale:en-us"));
    assert.ok(deleteEvent?.invalidationTags.includes("developer:" + "report-publisher-" + reporterId.slice(-8)));

    const events = await db.select().from(appListingReportEvents).where(eq(appListingReportEvents.reportId, opened.reportId));
    assert.ok(events.some((event) => event.eventType === "takedown"));
    const audit = await db.select().from(staffAuditEvents);
    assert.ok(audit.some((event) => event.action === "globe.play.listing.takedown"));
    await assert.rejects(
      () => pool.query("UPDATE marketplace.app_listing_report_events SET note = 'tampered' WHERE report_id = $1", [opened.reportId]),
      /append-only/
    );
    const [report] = await db.select().from(appListingReports).where(eq(appListingReports.id, opened.reportId));
    assert.equal(report?.status, "actioned");
  } finally {
    await pool.end();
  }
});
