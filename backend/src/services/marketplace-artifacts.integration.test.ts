import assert from "node:assert/strict";
import test from "node:test";
import { Pool as PgPool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { schema } from "../db/schema.js";
import {
  appArtifactUploadSessions, appArtifacts, developers, domainOutbox, marketplaceSchema
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { createDeveloperOrganization } from "./marketplace-developers.js";
import { createMarketplaceApp } from "./marketplace-apps.js";
import {
  abortMarketplaceArtifactUpload, completeMarketplaceArtifactUpload,
  createMarketplaceAppVersion, createMarketplaceArtifactUploadSession,
  listMarketplaceAppVersions, listMarketplaceArtifactUploadSessions, recordMarketplaceArtifactUploadPart,
  getMarketplaceArtifactUploadSession, MarketplaceArtifactError
} from "./marketplace-artifacts.js";

const connectionString = process.env.LOCAL_DATABASE_URL;

test("artifact upload session is tenant-scoped, immutable and remains quarantined after completion", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new PgPool({ connectionString });
  const db = drizzle(pool, { schema: { ...schema, ...marketplaceSchema } }) as unknown as Database;
  const now = new Date();
  const ownerId = createUuidV7(now.getTime());
  const outsiderId = createUuidV7(now.getTime());
  try {
    await pool.query("SELECT 1 FROM marketplace.app_artifact_upload_sessions LIMIT 0");
    await pool.query("INSERT INTO public.canonical_users(id) VALUES ($1), ($2)", [ownerId, outsiderId]);
    const organization = await createDeveloperOrganization(db, {
      actorCanonicalUserId: ownerId,
      slug: "artifact-publisher-" + ownerId.slice(-8),
      displayName: "Artifact Publisher"
    });
    await db.update(developers).set({ status: "active", verificationStatus: "verified" })
      .where(eq(developers.id, organization.id));
    const app = await createMarketplaceApp(db, {
      developerId: organization.id, actorCanonicalUserId: ownerId,
      slug: "artifact-app-" + ownerId.slice(-8), appType: "app",
      platforms: ["android"],
      localizations: [{ locale: "en", name: "Artifact App", description: "Private artifact intake integration fixture." }]
    });
    const version = await createMarketplaceAppVersion(db, {
      developerId: organization.id, appId: app.id, actorCanonicalUserId: ownerId,
      versionName: "1.0.0", packageIdentifier: "com.example.artifacttest", versionCode: "1", now
    });
    assert.ok(version);
    assert.equal(version.platform, "android");
    assert.equal(version.status, "draft");
    assert.equal(version.packageIdentifier, "com.example.artifacttest");
    const listedVersions = await listMarketplaceAppVersions(db, {
      developerId: organization.id, appId: app.id, actorCanonicalUserId: ownerId
    });
    assert.equal(listedVersions.some((item) => item.id === version.id && item.packageIdentifier === "com.example.artifacttest"), true);

    const uploadId = createUuidV7(now.getTime());
    const objectVersionId = createUuidV7(now.getTime());
    const session = await createMarketplaceArtifactUploadSession(db, {
      id: uploadId, appId: app.id, appVersionId: version.id,
      developerId: organization.id, actorCanonicalUserId: ownerId, idempotencyKey: "artifact-upload-key-0001", bucketName: "globe-play-artifacts-quarantine-test",
      objectKey: "quarantine/" + organization.id + "/" + app.id + "/" + uploadId + ".apk",
      r2UploadId: "integration-r2-upload-" + uploadId,
      storageObjectVersionId: objectVersionId,
      originalFileName: "release.apk",
      declaredMime: "application/vnd.android.package-archive",
      expectedSizeBytes: 1, claimedSha256: "a".repeat(64),
      partSizeBytes: 8 * 1024 * 1024, expectedPartCount: 1,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000), now
    });
    assert.equal(session.status, "uploading");
    assert.equal(session.expectedPartCount, 1);
    assert.equal(session.idempotentReplay, false);
    const replaySession = await createMarketplaceArtifactUploadSession(db, {
      id: createUuidV7(now.getTime()), appId: app.id, appVersionId: version.id,
      developerId: organization.id, actorCanonicalUserId: ownerId, idempotencyKey: "artifact-upload-key-0001",
      bucketName: "globe-play-artifacts-quarantine-test",
      objectKey: "quarantine/" + organization.id + "/" + app.id + "/duplicate.apk",
      r2UploadId: "integration-r2-upload-duplicate",
      storageObjectVersionId: createUuidV7(now.getTime()),
      originalFileName: "release.apk",
      declaredMime: "application/vnd.android.package-archive",
      expectedSizeBytes: 1, claimedSha256: "a".repeat(64),
      partSizeBytes: 8 * 1024 * 1024, expectedPartCount: 1,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000), now
    });
    assert.equal(replaySession.id, uploadId);
    assert.equal(replaySession.idempotentReplay, true);
    const uploadHistory = await listMarketplaceArtifactUploadSessions(db, {
      developerId: organization.id, appId: app.id, appVersionId: version.id, actorCanonicalUserId: ownerId
    });
    assert.equal(uploadHistory.length, 1);
    assert.equal(uploadHistory[0]?.id, uploadId);
    const receipt = await recordMarketplaceArtifactUploadPart(db, {
      uploadId, actorCanonicalUserId: ownerId, partNumber: 1, etag: "part-etag", sizeBytes: 1, now
    });
    assert.ok(receipt);
    assert.equal(receipt.etag, "part-etag");
    const resumable = await getMarketplaceArtifactUploadSession(db, {
      developerId: organization.id, appId: app.id, appVersionId: version.id,
      uploadId, actorCanonicalUserId: ownerId, uploaderOnly: true, now
    });
    assert.deepEqual(resumable.uploadedParts.map((part) => part.partNumber), [1]);

    await assert.rejects(
      () => getMarketplaceArtifactUploadSession(db, {
        developerId: organization.id, appId: app.id, appVersionId: version.id,
        uploadId, actorCanonicalUserId: outsiderId, uploaderOnly: true, now
      }),
      (error: unknown) => error instanceof MarketplaceArtifactError && error.code === "NOT_FOUND"
    );

    const completed = await completeMarketplaceArtifactUpload(db, {
      uploadId, actorCanonicalUserId: ownerId, objectEtag: "r2-etag", uploadedSizeBytes: 1, now
    });
    assert.equal(completed.status, "uploaded_quarantined");
    assert.equal(completed.idempotentReplay, false);
    const replay = await completeMarketplaceArtifactUpload(db, {
      uploadId, actorCanonicalUserId: ownerId, objectEtag: "r2-etag", uploadedSizeBytes: 1,
      now: new Date(now.getTime() + 1000)
    });
    assert.equal(replay.idempotentReplay, true);

    const [stored] = await db.select().from(appArtifactUploadSessions)
      .where(eq(appArtifactUploadSessions.id, uploadId));
    assert.equal(stored?.status, "uploaded_quarantined");
    assert.equal(stored?.uploadedSizeBytes, 1);
    assert.ok(stored?.completedAt instanceof Date);

    const [event] = await db.select().from(domainOutbox)
      .where(eq(domainOutbox.aggregateId, uploadId));
    assert.equal(event?.eventType, "artifact.upload.quarantined.v1");
    const artifactRows = await db.select().from(appArtifacts)
      .where(eq(appArtifacts.storageObjectVersionId, objectVersionId));
    assert.equal(artifactRows.length, 0, "upload completion must not create a trusted artifact row before scanning");
    await assert.rejects(
      () => abortMarketplaceArtifactUpload(db, { uploadId, developerId: organization.id, actorCanonicalUserId: ownerId, now }),
      (error: unknown) => error instanceof MarketplaceArtifactError && error.code === "CONFLICT"
    );
  } finally {
    await pool.end();
  }
});
