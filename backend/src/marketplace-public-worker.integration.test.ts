import assert from "node:assert/strict";
import test from "node:test";
import { Pool as PgPool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { schema } from "./db/schema.js";
import { marketplaceSchema, appArtifacts, appReleaseTracks, appReleases, developers, storageObjectVersions } from "./db/marketplace-schema.js";
import { createUuidV7 } from "./identity/ids.js";
import { createDeveloperOrganization } from "./services/marketplace-developers.js";
import { createMarketplaceApp } from "./services/marketplace-apps.js";
import { createMarketplaceAppVersion } from "./services/marketplace-artifacts.js";
import publicWorker from "./marketplace-public-worker.js";

const connectionString = process.env.LOCAL_DATABASE_URL;

test("public APK downloads are signed, integrity checked and synchronously revoked", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new PgPool({ connectionString });
  const db = drizzle(pool, { schema: { ...schema, ...marketplaceSchema } });
  const now = new Date();
  const ownerId = createUuidV7(now.getTime());
  const staffUserId = "play-release-approver-" + createUuidV7(now.getTime());
  const staffPrincipalId = createUuidV7(now.getTime());
  const objectVersionId = createUuidV7(now.getTime());
  const artifactId = createUuidV7(now.getTime());
  const trackId = createUuidV7(now.getTime());
  const releaseId = createUuidV7(now.getTime());
  const sha256 = "a".repeat(64);
  const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
  const bucketName = "globe-play-artifacts-approved-test";
  try {
    await pool.query("INSERT INTO public.canonical_users(id) VALUES ($1)", [ownerId]);
    await pool.query(
      'INSERT INTO public."user"(id,name,email,email_verified,two_factor_enabled) VALUES ($1,$2,$3,true,true)',
      [staffUserId, "Release Approver", staffUserId + "@example.test"]
    );
    await pool.query(
      "INSERT INTO public.staff_principals(id,auth_user_id,status,display_label) VALUES ($1,$2,'active','Release Approver')",
      [staffPrincipalId, staffUserId]
    );
    const organization = await createDeveloperOrganization(db as never, {
      actorCanonicalUserId: ownerId, slug: "public-download-org-" + ownerId.slice(-8),
      displayName: "Public Download Org"
    });
    await db.update(developers).set({ status: "active", verificationStatus: "verified" })
      .where(eq(developers.id, organization.id));
    const app = await createMarketplaceApp(db as never, {
      developerId: organization.id, actorCanonicalUserId: ownerId,
      slug: "public-download-app-" + ownerId.slice(-8), appType: "app", platforms: ["android"],
      localizations: [{ locale: "en", name: "Public Download App", description: "Signed download integration fixture." }]
    });
    const version = await createMarketplaceAppVersion(db as never, {
      developerId: organization.id, appId: app.id, actorCanonicalUserId: ownerId,
      versionName: "1.0.0", packageIdentifier: "com.example.publicdownload", versionCode: "1", now
    });
    await db.update((marketplaceSchema as typeof marketplaceSchema).appVersions).set({ status: "approved", updatedAt: now })
      .where(eq((marketplaceSchema as typeof marketplaceSchema).appVersions.id, version.id));
    await db.insert(storageObjectVersions).values({
      id: objectVersionId, storageProvider: "r2", bucketName,
      objectKey: "approved/" + version.id + "/" + artifactId + ".apk",
      expectedSizeBytes: bytes.length, sizeBytes: bytes.length,
      contentType: "application/vnd.android.package-archive",
      objectEtag: "approved-object-etag", sha256, status: "approved",
      createdAt: now, updatedAt: now, verifiedAt: now
    });
    await db.insert(appArtifacts).values({
      id: artifactId, appVersionId: version.id, artifactFormat: "apk",
      storageObjectVersionId: objectVersionId, sha256, sizeBytes: bytes.length,
      detectedMime: "application/vnd.android.package-archive",
      packageIdentifier: "com.example.publicdownload", signerFingerprint: "b".repeat(64),
      provenance: { securityReview: { verificationMethod: "manual_security_review" } },
      scanStatus: "clean", approvalStatus: "approved", createdAt: now
    });
    await db.insert(appReleaseTracks).values({
      id: trackId, appId: app.id, trackType: "production", status: "active",
      publicAccess: true, rolloutPercent: 100, regionPolicy: {}, createdAt: now, updatedAt: now
    });
    await db.insert(appReleases).values({
      id: releaseId, appVersionId: version.id, artifactId, trackId,
      status: "active", rolloutPercent: 100, idempotencyKey: "public-download-release-" + releaseId,
      approvedByStaffPrincipalId: staffPrincipalId, approvedAt: now, activatedAt: now,
      createdAt: now, updatedAt: now
    });

    const bucket = {
      async get(key: string) {
        if (key !== "approved/" + version.id + "/" + artifactId + ".apk") return null;
        return {
          body: new Blob([bytes]).stream(), size: bytes.length, etag: "approved-object-etag",
          httpMetadata: { contentType: "application/vnd.android.package-archive" },
          customMetadata: { artifactId, sha256 }
        };
      },
      async put() { throw new Error("Public worker must never write to approved storage."); }
    };
    const bindings = {
      DATABASE_URL: connectionString,
      APPROVED_ARTIFACTS: bucket,
      APPROVED_ARTIFACT_BUCKET_NAME: bucketName,
      APK_DOWNLOAD_SIGNING_SECRET: "test-download-signing-secret-which-is-long-enough",
      PLAY_WEB_ORIGINS: "https://play.example.test",
      PLAY_PUBLIC_API_PATH_PREFIX: "/play-public"
    };
    const latest = await publicWorker.fetch(new Request(
      "https://api.example.test/play-public/api/v1/play/apps/" + app.slug + "/latest-release",
      { headers: { Origin: "https://play.example.test" } }
    ), bindings);
    assert.equal(latest.status, 200);
    const latestBody = await latest.json() as { data: { releaseId: string } };
    assert.equal(latestBody.data.releaseId, releaseId);

    const issue = await publicWorker.fetch(new Request(
      "https://api.example.test/play-public/api/v1/play/releases/" + releaseId + "/download-url",
      { headers: { Origin: "https://play.example.test", "CF-Connecting-IP": "192.0.2.10" } }
    ), bindings);
    assert.equal(issue.status, 200);
    assert.equal(issue.headers.get("Access-Control-Allow-Origin"), "https://play.example.test");
    const issueBody = await issue.json() as { data: { url: string; expiresAt: string }; meta: { schemaVersion: number } };
    assert.equal(issueBody.meta.schemaVersion, 1);
    const download = await publicWorker.fetch(new Request(issueBody.data.url), bindings);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("Cache-Control"), "private, no-store, max-age=0");
    assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);

    await db.update(appReleases).set({ status: "withdrawn", withdrawnAt: new Date(), updatedAt: new Date() })
      .where(eq(appReleases.id, releaseId));
    const revoked = await publicWorker.fetch(new Request(issueBody.data.url), bindings);
    assert.equal(revoked.status, 404);
  } finally {
    await pool.end();
  }
});
