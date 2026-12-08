import assert from "node:assert/strict";
import test from "node:test";
import { Pool as PgPool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { schema } from "../db/schema.js";
import {
  appListingRevisions, developers, domainOutbox, listingMediaObjectVersions,
  listingMediaUploadSessions, marketplaceSchema
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { createDeveloperOrganization } from "./marketplace-developers.js";
import { createMarketplaceApp } from "./marketplace-apps.js";
import {
  abortMarketplaceListingMediaUpload, attachMarketplaceListingMedia,
  completeMarketplaceListingMediaUpload, createMarketplaceListingMediaUploadSession,
  getMarketplaceListingMediaUploadSession, listMarketplaceListingMediaUploadSessions,
  recordMarketplaceListingMediaUploadPart, MarketplaceListingMediaError
} from "./marketplace-listing-media.js";

const connectionString = process.env.LOCAL_DATABASE_URL;

test("Listing media intake is tenant-scoped, idempotent and remains quarantined until trusted evidence exists", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new PgPool({ connectionString });
  const db = drizzle(pool, { schema: { ...schema, ...marketplaceSchema } }) as unknown as Database;
  const now = new Date();
  const ownerId = createUuidV7(now.getTime());
  const outsiderId = createUuidV7(now.getTime());
  try {
    await pool.query("SELECT 1 FROM marketplace.listing_media_upload_sessions LIMIT 0");
    await pool.query("INSERT INTO public.canonical_users(id) VALUES ($1), ($2)", [ownerId, outsiderId]);
    const organization = await createDeveloperOrganization(db, {
      actorCanonicalUserId: ownerId,
      slug: "listing-media-publisher-" + ownerId.slice(-8),
      displayName: "Listing Media Publisher"
    });
    await db.update(developers).set({ status: "active", verificationStatus: "verified" })
      .where(eq(developers.id, organization.id));
    const app = await createMarketplaceApp(db, {
      developerId: organization.id, actorCanonicalUserId: ownerId,
      slug: "listing-media-app-" + ownerId.slice(-8), appType: "app",
      platforms: ["android"],
      localizations: [{ locale: "en", name: "Listing Media App", description: "Listing media intake integration fixture." }],
      now
    });
    const [revision] = await db.select({ id: appListingRevisions.id }).from(appListingRevisions)
      .where(eq(appListingRevisions.appId, app.id)).limit(1);
    assert.ok(revision);

    const uploadId = createUuidV7(now.getTime());
    const objectVersionId = createUuidV7(now.getTime());
    const uploadInput = {
      id: uploadId, objectVersionId, developerId: organization.id, appId: app.id,
      actorCanonicalUserId: ownerId, idempotencyKey: "listing-media-upload-key-0001",
      bucketName: "globe-play-listing-media-quarantine-test",
      objectKey: "quarantine/listing-media/" + organization.id + "/" + app.id + "/" + objectVersionId,
      r2UploadId: "integration-r2-listing-media-" + uploadId,
      declaredMime: "image/png", expectedSizeBytes: 1, expectedPartCount: 1,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000), now
    };
    const session = await createMarketplaceListingMediaUploadSession(db, uploadInput);
    assert.equal(session.status, "uploading");
    assert.equal(session.idempotentReplay, false);

    const replay = await createMarketplaceListingMediaUploadSession(db, {
      ...uploadInput,
      id: createUuidV7(now.getTime()),
      objectVersionId: createUuidV7(now.getTime()),
      objectKey: "quarantine/listing-media/" + organization.id + "/" + app.id + "/duplicate",
      r2UploadId: "integration-r2-listing-media-duplicate"
    });
    assert.equal(replay.id, uploadId);
    assert.equal(replay.idempotentReplay, true);

    const part = await recordMarketplaceListingMediaUploadPart(db, {
      uploadId, actorCanonicalUserId: ownerId, partNumber: 1, etag: "listing-media-part-etag", sizeBytes: 1, now
    });
    assert.equal(part.idempotentReplay, false);
    const partReplay = await recordMarketplaceListingMediaUploadPart(db, {
      uploadId, actorCanonicalUserId: ownerId, partNumber: 1, etag: "listing-media-part-etag", sizeBytes: 1, now
    });
    assert.equal(partReplay.idempotentReplay, true);

    const resumable = await getMarketplaceListingMediaUploadSession(db, {
      developerId: organization.id, appId: app.id, uploadId, actorCanonicalUserId: ownerId
    });
    assert.deepEqual(resumable.uploadedParts.map((item) => item.partNumber), [1]);
    await assert.rejects(
      () => getMarketplaceListingMediaUploadSession(db, {
        developerId: organization.id, appId: app.id, uploadId, actorCanonicalUserId: outsiderId
      }),
      (error: unknown) => error instanceof MarketplaceListingMediaError && error.code === "NOT_FOUND"
    );

    const completed = await completeMarketplaceListingMediaUpload(db, {
      uploadId, actorCanonicalUserId: ownerId, objectEtag: "listing-media-object-etag", uploadedSizeBytes: 1, now
    });
    assert.equal(completed.status, "uploaded_quarantined");
    assert.equal(completed.idempotentReplay, false);
    const completedReplay = await completeMarketplaceListingMediaUpload(db, {
      uploadId, actorCanonicalUserId: ownerId, objectEtag: "listing-media-object-etag", uploadedSizeBytes: 1,
      now: new Date(now.getTime() + 1000)
    });
    assert.equal(completedReplay.idempotentReplay, true);

    const uploads = await listMarketplaceListingMediaUploadSessions(db, {
      developerId: organization.id, appId: app.id, actorCanonicalUserId: ownerId
    });
    const listed = uploads.find((item) => item.objectVersionId === objectVersionId);
    assert.equal(listed?.status, "uploaded_quarantined");
    assert.equal(listed?.scanStatus, "pending");
    assert.equal(listed?.attachable, false);

    const [storedObject] = await db.select().from(listingMediaObjectVersions)
      .where(eq(listingMediaObjectVersions.id, objectVersionId));
    assert.equal(storedObject?.status, "quarantined");
    assert.equal(storedObject?.sha256, null);
    const [storedSession] = await db.select().from(listingMediaUploadSessions)
      .where(eq(listingMediaUploadSessions.id, uploadId));
    assert.equal(storedSession?.status, "uploaded_quarantined");

    await assert.rejects(
      () => attachMarketplaceListingMedia(db, {
        developerId: organization.id, appId: app.id, revisionId: revision.id,
        objectVersionId, actorCanonicalUserId: ownerId, mediaType: "screenshot", altText: "Screenshot", now
      }),
      (error: unknown) => error instanceof MarketplaceListingMediaError && error.code === "MEDIA_NOT_READY"
    );

    const [event] = await db.select().from(domainOutbox)
      .where(eq(domainOutbox.aggregateId, uploadId));
    assert.equal(event?.eventType, "listing_media.upload.quarantined.v1");

    const abortId = createUuidV7(now.getTime());
    const abortObjectVersionId = createUuidV7(now.getTime());
    const abortSession = await createMarketplaceListingMediaUploadSession(db, {
      ...uploadInput,
      id: abortId, objectVersionId: abortObjectVersionId,
      idempotencyKey: "listing-media-upload-key-0002",
      objectKey: "quarantine/listing-media/" + organization.id + "/" + app.id + "/" + abortObjectVersionId,
      r2UploadId: "integration-r2-listing-media-abort-" + abortId
    });
    assert.equal(abortSession.status, "uploading");
    const aborted = await abortMarketplaceListingMediaUpload(db, {
      uploadId: abortId, developerId: organization.id, actorCanonicalUserId: ownerId, now
    });
    assert.equal(aborted.status, "aborted");
    const [abortedObject] = await db.select().from(listingMediaObjectVersions)
      .where(eq(listingMediaObjectVersions.id, abortObjectVersionId));
    assert.equal(abortedObject?.status, "aborted");
  } finally {
    await pool.end();
  }
});
