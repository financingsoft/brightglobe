import assert from "node:assert/strict";
import test from "node:test";
import { Pool as PgPool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { schema } from "../db/schema.js";
import {
  apps, appListingRevisions, appListingSubmissions, appListingSubmissionRevisions, auditEvents, domainOutbox, marketplaceSchema
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { attachMarketplaceListingMedia, listMarketplaceListingRevisionMedia, removeMarketplaceListingMedia, reorderMarketplaceListingMedia, replaceMarketplaceListingMedia } from "./marketplace-listing-media.js";
import { createDeveloperOrganization } from "./marketplace-developers.js";
import {
  createMarketplaceApp, getMarketplaceApp, listMarketplaceApps, listMarketplaceCategories, submitMarketplaceListing, updateMarketplaceAppDraft,
  MarketplaceAppError
} from "./marketplace-apps.js";

const connectionString = process.env.LOCAL_DATABASE_URL;

test("Marketplace app draft transactions enforce tenant access, localization and draft-only edits", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new PgPool({ connectionString });
  const db = drizzle(pool, { schema: { ...schema, ...marketplaceSchema } }) as unknown as Database;
  async function addUser() {
    const id = createUuidV7();
    await pool.query("INSERT INTO public.canonical_users (id) VALUES ($1)", [id]);
    return id;
  }
  async function addStaffReviewer() {
    const id = createUuidV7();
    const authUserId = "marketplace-app-reviewer-" + id;
    await pool.query(
      'INSERT INTO public."user" (id, name, email, email_verified, two_factor_enabled) VALUES ($1, $2, $3, true, true)',
      [authUserId, "Marketplace App Reviewer", authUserId + "@example.invalid"]
    );
    await pool.query(
      "INSERT INTO public.staff_principals (id, auth_user_id, status, display_label) VALUES ($1, $2, 'active', 'Marketplace App Reviewer')",
      [id, authUserId]
    );
    return id;
  }
  try {
    await pool.query("SELECT 1 FROM marketplace.apps LIMIT 0");
    const ownerId = await addUser();
    const outsiderId = await addUser();
    const reviewerStaffPrincipalId = await addStaffReviewer();
    const organization = await createDeveloperOrganization(db, {
      actorCanonicalUserId: ownerId,
      slug: "app-draft-" + ownerId.slice(-8),
      displayName: "App Draft Publisher"
    });
    await pool.query("UPDATE marketplace.developers SET status = 'active', verification_status = 'verified' WHERE id = $1", [organization.id]);
    const created = await createMarketplaceApp(db, {
      developerId: organization.id,
      actorCanonicalUserId: ownerId,
      slug: "sample-game-" + ownerId.slice(-8),
      appType: "game",
      platforms: ["android", "ios"],
      platformTargets: [
        { platform: "android", architecture: "arm64", minimumOsVersion: "10", maximumOsVersion: null, deviceFamilies: ["phone", "tablet"], availabilityStatus: "available", regionAllowlist: [] },
        { platform: "ios", architecture: "arm64", minimumOsVersion: "15", maximumOsVersion: null, deviceFamilies: ["phone", "tablet"], availabilityStatus: "available", regionAllowlist: [] }
      ],
      localizations: [
        { locale: "en", name: "Sample Game", description: "English description.", contentRating: "teen", privacyDisclosure: { schemaVersion: 1, dataCollected: [{ category: "account", purposes: ["app_functionality"], linkedToUser: true, sharedWithThirdParties: false, retentionDays: 30, optional: false }], dataNotCollectedDeclaration: false, securityPractices: { encryptedInTransit: true, deletionRequestAvailable: true } }, rightsConfirmed: true },
        { locale: "zh-CN", name: "示例游戏", description: "简体中文介绍。", contentRating: "teen", privacyDisclosure: { schemaVersion: 1, dataCollected: [{ category: "account", purposes: ["app_functionality"], linkedToUser: true, sharedWithThirdParties: false, retentionDays: 30, optional: false }], dataNotCollectedDeclaration: false, securityPractices: { encryptedInTransit: true, deletionRequestAvailable: true } }, rightsConfirmed: true }
      ]
    });
    assert.equal(created.status, "draft");
    await assert.rejects(
      () => createMarketplaceApp(db, {
        developerId: organization.id, actorCanonicalUserId: ownerId,
        slug: created.slug, appType: "app", platforms: ["web"],
        platformTargets: [{ platform: "web", architecture: "universal", minimumOsVersion: null, maximumOsVersion: null, deviceFamilies: ["desktop"], availabilityStatus: "available", regionAllowlist: [] }],
        localizations: [{ locale: "en", name: "Duplicate", description: "Duplicate slug should fail." }]
      }),
      (error: unknown) => error instanceof MarketplaceAppError && error.code === "CONFLICT"
    );

    const detail = await getMarketplaceApp(db, {
      developerId: organization.id, appId: created.id, actorCanonicalUserId: ownerId
    });
    assert.equal(detail.localizations.length, 2);
    assert.deepEqual(detail.localizations.map((item) => item.locale), ["en", "zh-CN"]);

    const list = await listMarketplaceApps(db, {
      developerId: organization.id, actorCanonicalUserId: ownerId
    });
    assert.equal(list.length, 1);
    assert.equal(list[0]?.id, created.id);

    await assert.rejects(
      () => getMarketplaceApp(db, { developerId: organization.id, appId: created.id, actorCanonicalUserId: outsiderId }),
      (error: unknown) => error instanceof MarketplaceAppError && error.code === "NOT_FOUND"
    );

    const updated = await updateMarketplaceAppDraft(db, {
      developerId: organization.id, appId: created.id, actorCanonicalUserId: ownerId,
      locale: "zh-CN",
      listing: { name: "示例游戏 2", description: "更新后的中文介绍。" }
    });
    assert.equal(updated.locale, "zh-CN");
    const [zhRevision] = await db.select().from(appListingRevisions).where(and(
      eq(appListingRevisions.appId, created.id), eq(appListingRevisions.contentLocale, "zh-CN")
    ));
    assert.equal(zhRevision?.name, "示例游戏 2");

    const categoryId = createUuidV7();
    await pool.query("INSERT INTO marketplace.categories (id, slug, status) VALUES ($1, $2, 'active')", [categoryId, "test-category-" + categoryId.slice(-8)]);
    await pool.query("INSERT INTO marketplace.category_localizations (category_id, locale, name) VALUES ($1, 'en', 'Utilities'), ($1, 'zh-CN', '工具')", [categoryId]);
    const categoriesEn = await listMarketplaceCategories(db, { developerId: organization.id, actorCanonicalUserId: ownerId, locale: "en" });
    const categoriesZh = await listMarketplaceCategories(db, { developerId: organization.id, actorCanonicalUserId: ownerId, locale: "zh-CN" });
    assert.equal(categoriesEn.find((item) => item.id === categoryId)?.name, "Utilities");
    assert.equal(categoriesZh.find((item) => item.id === categoryId)?.name, "工具");
    await assert.rejects(
      () => listMarketplaceCategories(db, { developerId: organization.id, actorCanonicalUserId: outsiderId, locale: "en" }),
      (error: unknown) => error instanceof MarketplaceAppError && error.code === "NOT_FOUND"
    );
    const [enRevision] = await db.select().from(appListingRevisions).where(and(
      eq(appListingRevisions.appId, created.id), eq(appListingRevisions.contentLocale, "en")
    ));
    assert.ok(enRevision);
    await pool.query("INSERT INTO marketplace.app_listing_revision_categories (revision_id, category_id) VALUES ($1, $2)", [enRevision.id, categoryId]);

    const mediaObjectVersionId = createUuidV7();
    const mediaEvidenceId = createUuidV7();

    const mediaObjectSha256 = "b".repeat(64);
    const mediaEvidenceSha256 = "c".repeat(64);
    const mediaClient = await pool.connect();
    try {
      await mediaClient.query(
        "INSERT INTO marketplace.listing_media_object_versions (id, developer_id, uploaded_by_canonical_user_id, bucket_name, object_key, declared_mime, expected_size_bytes) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [mediaObjectVersionId, organization.id, ownerId, "listing-media-test", "quarantine/listing-media/" + organization.id + "/" + created.id + "/" + mediaObjectVersionId, "image/png", 1]
      );
      await mediaClient.query(
        "UPDATE marketplace.listing_media_object_versions SET status = 'quarantined', size_bytes = 1, object_etag = 'listing-media-etag', updated_at = now() WHERE id = $1",
        [mediaObjectVersionId]
      );
      await mediaClient.query(
        "UPDATE marketplace.listing_media_object_versions SET status = 'clean', detected_mime = 'image/png', sha256 = $2, verified_at = now(), updated_at = now() WHERE id = $1",
        [mediaObjectVersionId, mediaObjectSha256]
      );
      await mediaClient.query(
        "INSERT INTO marketplace.listing_media_scan_evidence (id, object_version_id, scanner_principal, scanner_version, policy_version, scan_status, detected_mime, object_sha256, evidence_sha256, scanned_at, valid_until) VALUES ($1, $2, 'brightglobe_play_scanner', 'integration-scanner-1', 'listing-media-policy-1', 'clean', 'image/png', $3, $4, now(), now() + interval '1 hour')",
        [mediaEvidenceId, mediaObjectVersionId, mediaObjectSha256, mediaEvidenceSha256]
      );
    } finally {
      await mediaClient.query("RESET ROLE").catch(() => undefined);
      mediaClient.release();
    }


    const attachedIcon = await attachMarketplaceListingMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id,
      objectVersionId: mediaObjectVersionId, actorCanonicalUserId: ownerId,
      mediaType: "icon", altText: "Sample game icon"
    });
    assert.equal(attachedIcon.sortOrder, 0);
    const attachReplay = await attachMarketplaceListingMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id,
      objectVersionId: mediaObjectVersionId, actorCanonicalUserId: ownerId,
      mediaType: "icon", altText: "Sample game icon"
    });
    assert.equal(attachReplay.id, attachedIcon.id);
    assert.equal(attachReplay.idempotentReplay, true);
    const initialMedia = await listMarketplaceListingRevisionMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id, actorCanonicalUserId: ownerId
    });
    assert.equal(initialMedia.length, 1);
    assert.equal(initialMedia[0]?.attachable, true);

    const replacementObjectId = createUuidV7();
    const replacementEvidenceId = createUuidV7();
    const replacementSha256 = "d".repeat(64);
    await pool.query(
      "INSERT INTO marketplace.listing_media_object_versions (id, developer_id, uploaded_by_canonical_user_id, bucket_name, object_key, declared_mime, expected_size_bytes) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [replacementObjectId, organization.id, ownerId, "listing-media-test", "quarantine/listing-media/" + organization.id + "/" + created.id + "/" + replacementObjectId, "image/png", 1]
    );
    await pool.query(
      "UPDATE marketplace.listing_media_object_versions SET status = 'quarantined', size_bytes = 1, object_etag = 'replacement-etag', updated_at = now() WHERE id = $1",
      [replacementObjectId]
    );
    await pool.query(
      "UPDATE marketplace.listing_media_object_versions SET status = 'clean', detected_mime = 'image/png', sha256 = $2, verified_at = now(), updated_at = now() WHERE id = $1",
      [replacementObjectId, replacementSha256]
    );
    await pool.query(
      "INSERT INTO marketplace.listing_media_scan_evidence (id, object_version_id, scanner_principal, scanner_version, policy_version, scan_status, detected_mime, object_sha256, evidence_sha256, scanned_at, valid_until) VALUES ($1, $2, 'brightglobe_play_scanner', 'integration-scanner-1', 'listing-media-policy-1', 'clean', 'image/png', $3, $4, now(), now() + interval '1 hour')",
      [replacementEvidenceId, replacementObjectId, replacementSha256, "e".repeat(64)]
    );
    const attachedScreenshot = await attachMarketplaceListingMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id,
      objectVersionId: replacementObjectId, actorCanonicalUserId: ownerId,
      mediaType: "screenshot", altText: "Sample game screenshot"
    });
    const beforeReorder = await listMarketplaceListingRevisionMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id, actorCanonicalUserId: ownerId
    });
    assert.equal(beforeReorder.length, 2);
    await reorderMarketplaceListingMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id,
      mediaIds: [attachedScreenshot.id, attachedIcon.id], actorCanonicalUserId: ownerId
    });
    const reordered = await listMarketplaceListingRevisionMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id, actorCanonicalUserId: ownerId
    });
    assert.equal(reordered[0]?.id, attachedScreenshot.id);
    const reorderReplay = await reorderMarketplaceListingMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id,
      mediaIds: [attachedScreenshot.id, attachedIcon.id], actorCanonicalUserId: ownerId
    });
    assert.equal(reorderReplay.idempotentReplay, true);
    await removeMarketplaceListingMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id,
      mediaId: attachedScreenshot.id, actorCanonicalUserId: ownerId
    });
    const removeReplay = await removeMarketplaceListingMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id,
      mediaId: attachedScreenshot.id, actorCanonicalUserId: ownerId
    });
    assert.equal(removeReplay.idempotentReplay, true);
    await replaceMarketplaceListingMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id,
      mediaId: attachedIcon.id, objectVersionId: replacementObjectId,
      actorCanonicalUserId: ownerId, altText: "Replacement icon"
    });
    const replaceReplay = await replaceMarketplaceListingMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id,
      mediaId: attachedIcon.id, objectVersionId: replacementObjectId,
      actorCanonicalUserId: ownerId, altText: "Replacement icon"
    });
    assert.equal(replaceReplay.idempotentReplay, true);
    const finalMedia = await listMarketplaceListingRevisionMedia(db, {
      developerId: organization.id, appId: created.id, revisionId: enRevision.id, actorCanonicalUserId: ownerId
    });
    assert.equal(finalMedia.length, 1);
    assert.equal(finalMedia[0]?.objectVersionId, replacementObjectId);

    await assert.rejects(
      () => submitMarketplaceListing(db, {
        developerId: organization.id,
        appId: created.id,
        actorCanonicalUserId: ownerId,
        idempotencyKey: "integration-expired-media-evidence-0001",
        now: new Date(Date.now() + 2 * 60 * 60 * 1000)
      }),
      (error: unknown) => error instanceof MarketplaceAppError && error.code === "INVALID_INPUT"
    );

    const submission = await submitMarketplaceListing(db, {
      developerId: organization.id,
      appId: created.id,
      actorCanonicalUserId: ownerId,
      idempotencyKey: "integration-submission-key-0001",
      now: new Date()
    });
    assert.equal(submission.status, "submitted");
    assert.equal(submission.revisionCount, 2);
    assert.equal(submission.idempotentReplay, false);
    const replay = await submitMarketplaceListing(db, {
      developerId: organization.id,
      appId: created.id,
      actorCanonicalUserId: ownerId,
      idempotencyKey: "integration-submission-key-0001",
      now: new Date(Date.now() + 60_000)
    });
    assert.equal(replay.id, submission.id);
    assert.equal(replay.idempotentReplay, true);

    const [storedSubmission] = await db.select().from(appListingSubmissions)
      .where(eq(appListingSubmissions.id, submission.id));
    assert.equal(storedSubmission?.snapshotChecksum, submission.snapshotChecksum);
    const storedSnapshot = storedSubmission?.snapshot as { revisions?: Array<{ locale?: string; media?: Array<{ objectVersionId?: string; objectSha256?: string; scanEvidence?: { id?: string; evidenceSha256?: string; policyVersion?: string } }> }> } | undefined;
    assert.equal(storedSnapshot?.revisions?.length, 2);
    const englishSnapshot = storedSnapshot?.revisions?.find((item) => item.locale === "en");
    assert.equal(englishSnapshot?.media?.length, 1);
    assert.equal(englishSnapshot?.media?.[0]?.objectVersionId, replacementObjectId);
    assert.equal(englishSnapshot?.media?.[0]?.objectSha256, replacementSha256);
    assert.equal(englishSnapshot?.media?.[0]?.scanEvidence?.id, replacementEvidenceId);
    assert.equal(englishSnapshot?.media?.[0]?.scanEvidence?.evidenceSha256, "e".repeat(64));
    assert.equal(englishSnapshot?.media?.[0]?.scanEvidence?.policyVersion, "listing-media-policy-1");
    const submissionRevisionRows = await db.select().from(appListingSubmissionRevisions)
      .where(eq(appListingSubmissionRevisions.submissionId, submission.id));
    assert.equal(submissionRevisionRows.length, 2);
    const submittedRevisions = await db.select().from(appListingRevisions)
      .where(eq(appListingRevisions.appId, created.id));
    assert.ok(submittedRevisions.every((revision) => revision.status === "submitted"));

    await assert.rejects(
      () => updateMarketplaceAppDraft(db, {
        developerId: organization.id, appId: created.id, actorCanonicalUserId: ownerId,
        locale: "zh-CN", listing: { name: "Tampered after submit", description: "Must be immutable." }
      }),
      (error: unknown) => error instanceof MarketplaceAppError && error.code === "CONFLICT"
    );

    await pool.query("UPDATE marketplace.app_listing_revisions SET status = 'approved', reviewed_by_staff_principal_id = $2, reviewed_by_canonical_user_id = NULL, reviewed_at = now() WHERE id = $1", [enRevision.id, reviewerStaffPrincipalId]);
    await pool.query("UPDATE marketplace.app_listing_revisions SET status = 'published', published_at = now() WHERE id = $1", [enRevision.id]);
    await pool.query("UPDATE marketplace.apps SET status = 'published', slug_locked_at = now(), published_at = now() WHERE id = $1", [created.id]);
    await assert.rejects(
      () => updateMarketplaceAppDraft(db, {
        developerId: organization.id, appId: created.id, actorCanonicalUserId: ownerId,
        locale: "zh-CN", slug: "changed-after-publish",
        listing: { name: "Not allowed", description: "Cannot edit a published app using draft endpoint." }
      }),
      (error: unknown) => error instanceof MarketplaceAppError && error.code === "CONFLICT"
    );
    const events = await db.select().from(auditEvents).where(and(
      eq(auditEvents.targetType, "app"), eq(auditEvents.targetId, created.id)
    ));
    assert.equal(events.length, 2);
    assert.deepEqual(events.map((event) => event.action).sort(), ["app.draft.created", "app.draft.updated"]);
    const submissionAudit = await db.select().from(auditEvents).where(and(
      eq(auditEvents.targetType, "listing_submission"), eq(auditEvents.targetId, submission.id)
    ));
    assert.equal(submissionAudit.length, 1);
    assert.equal(submissionAudit[0]?.action, "app.listing.submitted");
    const outbox = await db.select().from(domainOutbox).where(eq(domainOutbox.aggregateId, submission.id));
    assert.equal(outbox.length, 1);
    assert.equal(outbox[0]?.eventType, "listing.submitted.v1");
    const [storedApp] = await db.select().from(apps).where(eq(apps.id, created.id));
    assert.equal(storedApp?.slugLockedAt instanceof Date, true);
  } finally {
    await pool.end();
  }
});
