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
  try {
    await pool.query("SELECT 1 FROM marketplace.apps LIMIT 0");
    const ownerId = await addUser();
    const outsiderId = await addUser();
    const organization = await createDeveloperOrganization(db, {
      actorCanonicalUserId: ownerId,
      slug: "app-draft-" + ownerId.slice(-8),
      displayName: "App Draft Publisher"
    });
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

    const submission = await submitMarketplaceListing(db, {
      developerId: organization.id,
      appId: created.id,
      actorCanonicalUserId: ownerId,
      idempotencyKey: "integration-submission-key-0001",
      now: new Date("2026-11-29T12:00:00.000Z")
    });
    assert.equal(submission.status, "submitted");
    assert.equal(submission.revisionCount, 2);
    assert.equal(submission.idempotentReplay, false);
    const replay = await submitMarketplaceListing(db, {
      developerId: organization.id,
      appId: created.id,
      actorCanonicalUserId: ownerId,
      idempotencyKey: "integration-submission-key-0001",
      now: new Date("2026-11-29T12:01:00.000Z")
    });
    assert.equal(replay.id, submission.id);
    assert.equal(replay.idempotentReplay, true);

    const [storedSubmission] = await db.select().from(appListingSubmissions)
      .where(eq(appListingSubmissions.id, submission.id));
    assert.equal(storedSubmission?.snapshotChecksum, submission.snapshotChecksum);
    const storedSnapshot = storedSubmission?.snapshot as { revisions?: unknown[] } | undefined;
    assert.equal(storedSnapshot?.revisions?.length, 2);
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

    await pool.query("UPDATE marketplace.app_listing_revisions SET status = 'approved', reviewed_by_canonical_user_id = $2, reviewed_at = now() WHERE id = $1", [enRevision.id, outsiderId]);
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
