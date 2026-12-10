import { and, desc, eq } from "drizzle-orm";
import { createDatabase } from "./db/client.js";
import { appArtifacts, appReleaseTracks, appReleases, appVersions, apps, storageObjectVersions } from "./db/marketplace-schema.js";
import type { ArtifactR2Bucket } from "./services/marketplace-artifact-promotion.js";

interface MarketplacePublicBindings {
  DATABASE_URL?: string;
  APPROVED_ARTIFACTS?: ArtifactR2Bucket;
  APPROVED_ARTIFACT_BUCKET_NAME?: string;
  APK_DOWNLOAD_SIGNING_SECRET?: string;
  PLAY_WEB_ORIGINS?: string;
  PLAY_PUBLIC_API_PATH_PREFIX?: string;
}

function privateNoStoreHeaders(extra: Record<string, string> = {}) {
  return {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...extra
  };
}

function base64UrlEncode(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function signingKey(secret: string) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function signDownload(secret: string, payload: string) {
  const signature = await crypto.subtle.sign("HMAC", await signingKey(secret), new TextEncoder().encode(payload));
  return base64UrlEncode(new Uint8Array(signature));
}

async function verifyDownload(secret: string, payload: string, signature: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(signature)) return false;
  try {
    return await crypto.subtle.verify("HMAC", await signingKey(secret), base64UrlDecode(signature), new TextEncoder().encode(payload));
  } catch {
    return false;
  }
}

async function rolloutBucket(releaseId: string, clientIp: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(releaseId + "|" + clientIp));
  const first = new DataView(digest).getUint32(0);
  return first % 100;
}

async function getLatestPublicRelease(db: ReturnType<typeof createDatabase>["db"], appSlug: string, bucketName: string) {
  for (const trackType of ["production", "beta"] as const) {
    const [row] = await db.select({
      releaseId: appReleases.id, rolloutPercent: appReleases.rolloutPercent,
      trackStatus: appReleaseTracks.status, trackType: appReleaseTracks.trackType,
      artifactId: appArtifacts.id, artifactSha256: appArtifacts.sha256,
      artifactSizeBytes: appArtifacts.sizeBytes, signerFingerprint: appArtifacts.signerFingerprint,
      storageStatus: storageObjectVersions.status, storageObjectKey: storageObjectVersions.objectKey,
      storageObjectEtag: storageObjectVersions.objectEtag, storageSizeBytes: storageObjectVersions.sizeBytes,
      storageSha256: storageObjectVersions.sha256, storageContentType: storageObjectVersions.contentType,
      versionName: appVersions.versionName, versionCode: appVersions.versionCode
    }).from(appReleases)
      .innerJoin(appReleaseTracks, eq(appReleases.trackId, appReleaseTracks.id))
      .innerJoin(appArtifacts, eq(appReleases.artifactId, appArtifacts.id))
      .innerJoin(appVersions, eq(appReleases.appVersionId, appVersions.id))
      .innerJoin(apps, eq(appVersions.appId, apps.id))
      .innerJoin(storageObjectVersions, eq(appArtifacts.storageObjectVersionId, storageObjectVersions.id))
      .where(and(
        eq(apps.slug, appSlug), eq(appReleaseTracks.trackType, trackType),
        eq(appReleases.status, "active"), eq(appReleaseTracks.status, "active"),
        eq(appReleaseTracks.publicAccess, true), eq(appArtifacts.approvalStatus, "approved"),
        eq(storageObjectVersions.status, "approved"), eq(storageObjectVersions.bucketName, bucketName)
      )).orderBy(desc(appReleases.activatedAt)).limit(1);
    if (row && row.storageObjectKey.startsWith("approved/") &&
        row.artifactSha256 === row.storageSha256 && row.artifactSizeBytes === row.storageSizeBytes &&
        row.storageObjectEtag && row.storageContentType === "application/vnd.android.package-archive" &&
        row.signerFingerprint && /^[a-f0-9]{64}$/.test(row.signerFingerprint)) return row;
  }
  return null;
}

async function getPublicRelease(db: ReturnType<typeof createDatabase>["db"], releaseId: string, bucketName: string) {
  const [row] = await db.select({
    releaseId: appReleases.id,
    releaseStatus: appReleases.status,
    rolloutPercent: appReleases.rolloutPercent,
    trackStatus: appReleaseTracks.status,
    trackType: appReleaseTracks.trackType,
    publicAccess: appReleaseTracks.publicAccess,
    artifactId: appArtifacts.id,
    artifactApprovalStatus: appArtifacts.approvalStatus,
    artifactSha256: appArtifacts.sha256,
    artifactSizeBytes: appArtifacts.sizeBytes,
    signerFingerprint: appArtifacts.signerFingerprint,
    storageStatus: storageObjectVersions.status,
    storageBucketName: storageObjectVersions.bucketName,
    storageObjectKey: storageObjectVersions.objectKey,
    storageObjectEtag: storageObjectVersions.objectEtag,
    storageSizeBytes: storageObjectVersions.sizeBytes,
    storageSha256: storageObjectVersions.sha256,
    storageContentType: storageObjectVersions.contentType,
    versionName: appVersions.versionName,
    versionCode: appVersions.versionCode,
    packageIdentifier: appVersions.packageIdentifier,
    appSlug: apps.slug
  }).from(appReleases)
    .innerJoin(appReleaseTracks, eq(appReleases.trackId, appReleaseTracks.id))
    .innerJoin(appArtifacts, eq(appReleases.artifactId, appArtifacts.id))
    .innerJoin(appVersions, eq(appReleases.appVersionId, appVersions.id))
    .innerJoin(apps, eq(appVersions.appId, apps.id))
    .innerJoin(storageObjectVersions, eq(appArtifacts.storageObjectVersionId, storageObjectVersions.id))
    .where(and(
      eq(appReleases.id, releaseId),
      eq(appReleases.status, "active"),
      eq(appReleaseTracks.status, "active"),
      eq(appReleaseTracks.publicAccess, true),
      eq(appArtifacts.approvalStatus, "approved"),
      eq(storageObjectVersions.status, "approved"),
      eq(storageObjectVersions.bucketName, bucketName)
    )).limit(1);
  if (!row || row.trackType === "internal" || row.storageObjectKey.slice(0, 9) !== "approved/" ||
      row.artifactSha256 !== row.storageSha256 || row.artifactSizeBytes !== row.storageSizeBytes ||
      !row.storageObjectEtag || row.storageContentType !== "application/vnd.android.package-archive" ||
      !row.signerFingerprint || !/^[a-f0-9]{64}$/.test(row.signerFingerprint)) return null;
  return row;
}

function jsonError(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: privateNoStoreHeaders({ "Content-Type": "application/json; charset=utf-8" }) });
}

async function handleRequest(request: Request, bindings: MarketplacePublicBindings, prefix: string) {
  if (!bindings.DATABASE_URL || !bindings.APPROVED_ARTIFACTS ||
      !bindings.APPROVED_ARTIFACT_BUCKET_NAME || !bindings.APK_DOWNLOAD_SIGNING_SECRET ||
      bindings.APK_DOWNLOAD_SIGNING_SECRET.length < 32) {
    return jsonError("SERVICE_CONFIGURATION_ERROR", "The public distribution service is not configured.", 503);
  }
  const url = new URL(request.url);
  const routePath = url.pathname.slice(prefix.length) || "/";
  if (request.method === "GET" && routePath === "/health/live") {
    return Response.json({ status: "ok", service: "globe-play-public" }, { headers: privateNoStoreHeaders() });
  }
  if (request.method !== "GET" || !routePath.startsWith("/api/v1/play/")) {
    return jsonError("NOT_FOUND", "The requested endpoint does not exist.", 404);
  }
  const { db, pool } = createDatabase(bindings.DATABASE_URL);
  try {
    const latestMatch = routePath.match(/^\/api\/v1\/play\/apps\/([a-z0-9][a-z0-9-]{1,78}[a-z0-9])\/latest-release$/i);
    if (latestMatch) {
      const latest = await getLatestPublicRelease(db, latestMatch[1]!, bindings.APPROVED_ARTIFACT_BUCKET_NAME);
      if (!latest) return jsonError("RELEASE_NOT_AVAILABLE", "No public release is currently available.", 404);
      return Response.json({ data: { releaseId: latest.releaseId, versionName: latest.versionName, versionCode: latest.versionCode }, meta: { schemaVersion: 1 } }, {
        headers: privateNoStoreHeaders({ "Content-Type": "application/json; charset=utf-8" })
      });
    }
    const issueMatch = routePath.match(/^\/api\/v1\/play\/releases\/([0-9a-f-]{36})\/download-url$/i);
    if (issueMatch) {
      const releaseId = issueMatch[1]!;
      const release = await getPublicRelease(db, releaseId, bindings.APPROVED_ARTIFACT_BUCKET_NAME);
      if (!release) return jsonError("RELEASE_NOT_AVAILABLE", "The requested release is not available.", 404);
      const clientIp = request.headers.get("CF-Connecting-IP") ?? "anonymous";
      if (await rolloutBucket(release.releaseId, clientIp) >= release.rolloutPercent) {
        return jsonError("RELEASE_NOT_AVAILABLE", "The release is not available for this rollout cohort.", 404);
      }
      const expires = Math.floor(Date.now() / 1000) + 60;
      const payload = [release.releaseId, release.artifactId, release.storageObjectKey, release.storageObjectEtag, expires].join("|");
      const signature = await signDownload(bindings.APK_DOWNLOAD_SIGNING_SECRET, payload);
      const downloadPath = prefix + "/api/v1/play/downloads/" + encodeURIComponent(release.releaseId);
      const signedUrl = new URL(downloadPath, url.origin);
      signedUrl.searchParams.set("expires", String(expires));
      signedUrl.searchParams.set("signature", signature);
      return Response.json({ data: { url: signedUrl.toString(), expiresAt: new Date(expires * 1000).toISOString(), versionName: release.versionName, versionCode: release.versionCode }, meta: { schemaVersion: 1 } }, {
        headers: privateNoStoreHeaders({ "Content-Type": "application/json; charset=utf-8" })
      });
    }
    const downloadMatch = routePath.match(/^\/api\/v1\/play\/downloads\/([0-9a-f-]{36})$/i);
    if (downloadMatch) {
      const releaseId = downloadMatch[1]!;
      const expires = Number(url.searchParams.get("expires"));
      const signature = url.searchParams.get("signature") ?? "";
      const nowSeconds = Math.floor(Date.now() / 1000);
      if (!Number.isSafeInteger(expires) || expires <= nowSeconds || expires > nowSeconds + 120) {
        return jsonError("SIGNED_URL_EXPIRED", "The signed download URL has expired.", 403);
      }
      const release = await getPublicRelease(db, releaseId, bindings.APPROVED_ARTIFACT_BUCKET_NAME);
      if (!release) return jsonError("RELEASE_NOT_AVAILABLE", "The requested release is not available.", 404);
      const payload = [release.releaseId, release.artifactId, release.storageObjectKey, release.storageObjectEtag, expires].join("|");
      if (!await verifyDownload(bindings.APK_DOWNLOAD_SIGNING_SECRET, payload, signature)) {
        return jsonError("INVALID_DOWNLOAD_SIGNATURE", "The signed download URL is invalid.", 403);
      }
      const object = await bindings.APPROVED_ARTIFACTS.get(release.storageObjectKey);
      if (!object || object.etag !== release.storageObjectEtag || object.size !== release.storageSizeBytes ||
          object.httpMetadata?.contentType !== "application/vnd.android.package-archive") {
        return jsonError("ARTIFACT_INTEGRITY_MISMATCH", "The approved artifact failed its integrity check.", 503);
      }
      const safeFileName = (release.appSlug + "-" + release.versionName + ".apk").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
      return new Response(object.body, {
        status: 200,
        headers: privateNoStoreHeaders({
          "Content-Type": "application/vnd.android.package-archive",
          "Content-Length": String(object.size),
          "Content-Disposition": 'attachment; filename="' + safeFileName + '"',
          "Content-Security-Policy": "default-src 'none'"
        })
      });
    }
    return jsonError("NOT_FOUND", "The requested endpoint does not exist.", 404);
  } finally {
    await pool.end().catch((error: unknown) => {
      console.error("[globe-play-public] Database pool cleanup failed", { errorType: error instanceof Error ? error.name : "unknown" });
    });
  }
}

const worker = {
  async fetch(request: Request, bindings: MarketplacePublicBindings): Promise<Response> {
    const prefix = bindings.PLAY_PUBLIC_API_PATH_PREFIX?.trim() ?? "";
    if (!/^\/[a-z0-9/_-]+$/.test(prefix) || prefix.endsWith("/") || prefix.includes("//") || prefix.includes("..")) {
      return jsonError("SERVICE_CONFIGURATION_ERROR", "The public API path prefix is invalid.", 503);
    }
    const url = new URL(request.url);
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) {
      return jsonError("NOT_FOUND", "The requested endpoint does not exist.", 404);
    }
    const allowedOrigins = new Set((bindings.PLAY_WEB_ORIGINS ?? "").split(",").map((value) => value.trim()).filter(Boolean));
    const origin = request.headers.get("Origin");
    if (origin && !allowedOrigins.has(origin)) return jsonError("ORIGIN_NOT_ALLOWED", "The request origin is not allowed.", 403);
    if (request.method === "OPTIONS") {
      if (!origin || !allowedOrigins.has(origin)) return jsonError("ORIGIN_NOT_ALLOWED", "The request origin is not allowed.", 403);
      return new Response(null, { status: 204, headers: privateNoStoreHeaders({
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Accept",
        "Access-Control-Max-Age": "300",
        "Vary": "Origin"
      }) });
    }
    const response = await handleRequest(new Request(request.url, request), bindings, prefix);
    if (origin && allowedOrigins.has(origin)) {
      const headers = new Headers(response.headers);
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Vary", "Origin");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    return response;
  }
};

export default worker;
