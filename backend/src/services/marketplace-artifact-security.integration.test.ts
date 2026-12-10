import assert from "node:assert/strict";
import test from "node:test";
import { Pool as PgPool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { schema } from "../db/schema.js";
import {
  appArtifactSecurityReviewEvents, appArtifactSecurityReviews, appArtifacts,
  developers, marketplaceSchema, storageObjectVersions
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { createDeveloperOrganization } from "./marketplace-developers.js";
import { createMarketplaceApp } from "./marketplace-apps.js";
import { createMarketplaceAppVersion } from "./marketplace-artifacts.js";
import {
  claimArtifactSecurityReview, decideArtifactSecurityReview,
  listArtifactSecurityReviews, recordArtifactSecurityFinding,
  ArtifactSecurityReviewError
} from "./marketplace-artifact-security.js";

const connectionString = process.env.LOCAL_DATABASE_URL;

test("artifact security review is assigned, append-only and cannot approve an unscanned artifact", {
  skip: !connectionString ? "LOCAL_DATABASE_URL is not configured; PostgreSQL integration test skipped." : false
}, async () => {
  const pool = new PgPool({ connectionString });
  const db = drizzle(pool, { schema: { ...schema, ...marketplaceSchema } }) as unknown as Database;
  const now = new Date();
  const ownerId = createUuidV7(now.getTime());
  const staffUserId = "artifact-reviewer-" + createUuidV7(now.getTime());
  const staffPrincipalId = createUuidV7(now.getTime());
  const artifactId = createUuidV7(now.getTime());
  const objectVersionId = createUuidV7(now.getTime());
  const reviewId = createUuidV7(now.getTime());
  try {
    await pool.query("INSERT INTO public.canonical_users(id) VALUES ($1)", [ownerId]);
    await pool.query(
      'INSERT INTO public."user"(id,name,email,email_verified,two_factor_enabled) VALUES ($1,$2,$3,true,true)',
      [staffUserId, "Artifact Reviewer", staffUserId + "@example.test"]
    );
    await pool.query(
      "INSERT INTO public.staff_principals(id,auth_user_id,status,display_label) VALUES ($1,$2,'active','Artifact Security Reviewer')",
      [staffPrincipalId, staffUserId]
    );
    const organization = await createDeveloperOrganization(db, {
      actorCanonicalUserId: ownerId, slug: "artifact-review-org-" + ownerId.slice(-8),
      displayName: "Artifact Review Org"
    });
    await db.update(developers).set({ status: "active", verificationStatus: "verified" })
      .where(eq(developers.id, organization.id));
    const app = await createMarketplaceApp(db, {
      developerId: organization.id, actorCanonicalUserId: ownerId,
      slug: "artifact-review-app-" + ownerId.slice(-8), appType: "app", platforms: ["android"],
      localizations: [{ locale: "en", name: "Artifact Review App", description: "Security review integration fixture." }]
    });
    const version = await createMarketplaceAppVersion(db, {
      developerId: organization.id, appId: app.id, actorCanonicalUserId: ownerId,
      versionName: "1.0.0", packageIdentifier: "com.example.artifactreview", versionCode: "1", now
    });
    await db.insert(storageObjectVersions).values({
      id: objectVersionId, storageProvider: "r2", bucketName: "globe-play-artifacts-quarantine-test",
      objectKey: "quarantine/" + organization.id + "/" + app.id + "/artifact.apk",
      expectedSizeBytes: 4, sizeBytes: 4,
      contentType: "application/vnd.android.package-archive",
      objectEtag: "quarantine-etag", sha256: "a".repeat(64), status: "quarantined",
      createdAt: now, updatedAt: now
    });
    await db.insert(appArtifacts).values({
      id: artifactId, appVersionId: version.id, artifactFormat: "apk",
      storageObjectVersionId: objectVersionId, sha256: "a".repeat(64), sizeBytes: 4,
      detectedMime: "application/vnd.android.package-archive",
      packageIdentifier: "com.example.artifactreview", signerFingerprint: null,
      provenance: {}, scanStatus: "suspicious", approvalStatus: "pending", createdAt: now
    });
    await db.insert(appArtifactSecurityReviews).values({
      id: reviewId, artifactId, status: "pending", createdAt: now, updatedAt: now
    });

    const queue = await listArtifactSecurityReviews(db, { staffPrincipalId, assignment: "unassigned" });
    assert.equal(queue.some((item) => item.artifactId === artifactId), true);
    const claimed = await claimArtifactSecurityReview(db, {
      artifactId, staffPrincipalId, reason: "Review quarantined package evidence.",
      idempotencyKey: "artifact-claim-key-0001", now
    });
    assert.equal(claimed.status, "in_review");
    await recordArtifactSecurityFinding(db, {
      artifactId, staffPrincipalId, reasonCode: "manifest_not_verified",
      note: "The package manifest requires additional verification.",
      idempotencyKey: "artifact-finding-key-0001", now
    });
    await assert.rejects(
      decideArtifactSecurityReview(db, {
        artifactId, staffPrincipalId, decision: "security_cleared",
        reasonCode: "manual_clear", note: "Attempted clearance without primary provider evidence.",
        signerFingerprint: "b".repeat(64), evidence: { verificationMethod: "manual" },
        idempotencyKey: "artifact-decision-key-0001", now
      }),
      (error: unknown) => error instanceof ArtifactSecurityReviewError && error.code === "EVIDENCE_REQUIRED"
    );
    const rejected = await decideArtifactSecurityReview(db, {
      artifactId, staffPrincipalId, decision: "rejected",
      reasonCode: "insufficient_evidence", note: "The artifact lacks sufficient security evidence.",
      idempotencyKey: "artifact-reject-key-0001", now
    });
    assert.equal(rejected.status, "rejected");
    const [review] = await db.select().from(appArtifactSecurityReviews).where(eq(appArtifactSecurityReviews.id, reviewId)).limit(1);
    assert.equal(review?.status, "rejected");
    const events = await db.select().from(appArtifactSecurityReviewEvents).where(eq(appArtifactSecurityReviewEvents.securityReviewId, reviewId));
    assert.equal(events.length, 3);
    const [artifact] = await db.select().from(appArtifacts).where(eq(appArtifacts.id, artifactId)).limit(1);
    assert.equal(artifact?.approvalStatus, "rejected");
  } finally {
    await pool.end();
  }
});
