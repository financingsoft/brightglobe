import { and, eq, gt, isNull } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { apps, auditEvents, developerMemberships, googlePlayCredentials, googlePlayOAuthAttempts } from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { createGooglePlayOAuthAttempt, exchangeGooglePlayAuthorizationCode, GOOGLE_PLAY_PUBLISHER_SCOPE, type GooglePlayOAuthConfiguration } from "../marketplace/google-play-oauth.js";
import { decryptGooglePlayRefreshToken, encryptGooglePlayRefreshToken, type EncryptedGooglePlayCredential, type GooglePlayCredentialKey } from "../marketplace/google-play-credentials.js";
import { GooglePlayPublisherClient } from "../marketplace/google-play-publisher-client.js";

const PACKAGE_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const AUTHORIZED_ROLES = ["owner", "admin"] as const;

export class GooglePlayConnectionError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "INVALID_STATE" | "CONFLICT" | "UPSTREAM", message: string) {
    super(message);
    this.name = "GooglePlayConnectionError";
  }
}

export interface GooglePlayConnectionConfig {
  oauth: GooglePlayOAuthConfiguration;
  activeKey: GooglePlayCredentialKey;
  keys: Map<string, GooglePlayCredentialKey>;
}

function stateDigest(state: string): Promise<string> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(state)).then((digest) =>
    [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
  );
}

function validatePackageName(value: string): string {
  const packageName = value.trim();
  if (packageName.length > 255 || !PACKAGE_PATTERN.test(packageName)) {
    throw new GooglePlayConnectionError("INVALID_INPUT", "A valid Android package name is required.");
  }
  return packageName;
}

async function requireAppAccess(db: Database, input: { developerId: string; appId: string; userId: string }) {
  const [membership] = await db.select({ role: developerMemberships.role })
    .from(developerMemberships)
    .where(and(
      eq(developerMemberships.developerId, input.developerId),
      eq(developerMemberships.canonicalUserId, input.userId),
      eq(developerMemberships.status, "active")
    )).limit(1);
  if (!membership) throw new GooglePlayConnectionError("NOT_FOUND", "Developer organization or app was not found.");
  if (!AUTHORIZED_ROLES.includes(membership.role as typeof AUTHORIZED_ROLES[number])) {
    throw new GooglePlayConnectionError("FORBIDDEN", "Only organization owners and administrators can manage Google Play connections.");
  }
  const [app] = await db.select({ id: apps.id })
    .from(apps)
    .where(and(eq(apps.id, input.appId), eq(apps.developerId, input.developerId)))
    .limit(1);
  if (!app) throw new GooglePlayConnectionError("NOT_FOUND", "Developer organization or app was not found.");
}

function audit(input: { userId: string; action: string; developerId: string; appId: string; now: Date }) {
  return {
    id: createUuidV7(input.now.getTime()),
    actorCanonicalUserId: input.userId,
    actorType: "user",
    action: input.action,
    targetType: "app",
    targetId: input.appId,
    correlationId: input.appId,
    metadata: { developerId: input.developerId, integration: "google_play" },
    createdAt: input.now
  };
}

export async function startGooglePlayConnection(db: Database, input: {
  developerId: string; appId: string; userId: string; packageName: string; config: GooglePlayConnectionConfig;
}) {
  const packageName = validatePackageName(input.packageName);
  await requireAppAccess(db, input);
  const now = new Date();
  const attempt = await createGooglePlayOAuthAttempt(input.config.oauth, now.getTime());
  const id = createUuidV7(now.getTime());
  const encryptedVerifier = await encryptGooglePlayRefreshToken(attempt.codeVerifier, input.config.activeKey, {
    developerId: input.developerId, appId: input.appId, packageName, credentialId: id
  });
  await db.insert(googlePlayOAuthAttempts).values({
    id, developerId: input.developerId, appId: input.appId, canonicalUserId: input.userId,
    packageName, stateHash: await stateDigest(attempt.state),
    encryptedPkceVerifier: encryptedVerifier as unknown as Record<string, unknown>,
    expiresAt: new Date(attempt.expiresAt), createdAt: now
  });
  return { authorizationUrl: attempt.authorizationUrl, expiresAt: new Date(attempt.expiresAt).toISOString() };
}

export async function completeGooglePlayConnection(db: Database, input: {
  state: string; code: string; config: GooglePlayConnectionConfig; publisher?: GooglePlayPublisherClient;
}) {
  if (!input.state || input.state.length > 256 || !input.code || input.code.length > 4096) {
    throw new GooglePlayConnectionError("INVALID_STATE", "The Google Play authorization response is invalid or expired.");
  }
  const now = new Date();
  const hash = await stateDigest(input.state);
  const [attempt] = await db.select().from(googlePlayOAuthAttempts)
    .where(and(eq(googlePlayOAuthAttempts.stateHash, hash), isNull(googlePlayOAuthAttempts.consumedAt), gt(googlePlayOAuthAttempts.expiresAt, now)))
    .limit(1);
  if (!attempt) throw new GooglePlayConnectionError("INVALID_STATE", "The Google Play authorization response is invalid, expired, or already used.");
  const consumed = await db.update(googlePlayOAuthAttempts)
    .set({ consumedAt: now })
    .where(and(eq(googlePlayOAuthAttempts.id, attempt.id), isNull(googlePlayOAuthAttempts.consumedAt), gt(googlePlayOAuthAttempts.expiresAt, now)))
    .returning({ id: googlePlayOAuthAttempts.id });
  if (consumed.length !== 1) throw new GooglePlayConnectionError("INVALID_STATE", "The Google Play authorization response is invalid, expired, or already used.");

  const envelope = attempt.encryptedPkceVerifier as unknown as EncryptedGooglePlayCredential;
  const verifierKey = input.config.keys.get(envelope.keyId);
  if (!verifierKey) throw new GooglePlayConnectionError("UPSTREAM", "Google Play connection encryption key is unavailable.");
  let verifier: string;
  try {
    verifier = await decryptGooglePlayRefreshToken(envelope, verifierKey, {
      developerId: attempt.developerId, appId: attempt.appId, packageName: attempt.packageName, credentialId: attempt.id
    });
  } catch {
    throw new GooglePlayConnectionError("UPSTREAM", "The Google Play authorization attempt could not be verified.");
  }
  let tokens;
  try {
    tokens = await exchangeGooglePlayAuthorizationCode({
      configuration: input.config.oauth, code: input.code, codeVerifier: verifier
    });
    // A successful Publisher API request proves this Google account can access this package.
    await (input.publisher ?? new GooglePlayPublisherClient()).listTrackReleases({
      accessToken: tokens.accessToken, packageName: attempt.packageName, track: "production"
    });
  } catch {
    throw new GooglePlayConnectionError("UPSTREAM", "Google Play access could not be verified for this package. Confirm the Play Console account and package name, then reconnect.");
  }
  const credentialId = createUuidV7(now.getTime());
  const encryptedRefreshToken = await encryptGooglePlayRefreshToken(tokens.refreshToken, input.config.activeKey, {
    developerId: attempt.developerId, appId: attempt.appId, packageName: attempt.packageName, credentialId
  });
  await db.insert(googlePlayCredentials).values({
    id: credentialId, developerId: attempt.developerId, appId: attempt.appId,
    packageName: attempt.packageName,
    encryptedRefreshToken: encryptedRefreshToken as unknown as Record<string, unknown>,
    scopes: tokens.scope.split(" ").filter(Boolean), status: "active",
    connectedByCanonicalUserId: attempt.canonicalUserId, connectedAt: now, updatedAt: now
  }).onConflictDoUpdate({
    target: [googlePlayCredentials.developerId, googlePlayCredentials.appId],
    set: {
      id: credentialId, packageName: attempt.packageName,
      encryptedRefreshToken: encryptedRefreshToken as unknown as Record<string, unknown>,
      scopes: tokens.scope.split(" ").filter(Boolean), status: "active",
      connectedByCanonicalUserId: attempt.canonicalUserId, connectedAt: now,
      updatedAt: now, revokedAt: null
    }
  });
  await db.insert(auditEvents).values(audit({
    userId: attempt.canonicalUserId, action: "google_play.connection_created",
    developerId: attempt.developerId, appId: attempt.appId, now
  }));
  return { developerId: attempt.developerId, appId: attempt.appId, packageName: attempt.packageName, status: "active" as const };
}

export async function revokeGooglePlayConnection(db: Database, input: {
  developerId: string; appId: string; userId: string;
}) {
  await requireAppAccess(db, input);
  const now = new Date();
  const updated = await db.update(googlePlayCredentials)
    .set({ status: "revoked", revokedAt: now, updatedAt: now })
    .where(and(
      eq(googlePlayCredentials.developerId, input.developerId),
      eq(googlePlayCredentials.appId, input.appId),
      eq(googlePlayCredentials.status, "active")
    ))
    .returning({ id: googlePlayCredentials.id });
  if (!updated.length) throw new GooglePlayConnectionError("NOT_FOUND", "An active Google Play connection was not found.");
  await db.insert(auditEvents).values(audit({
    userId: input.userId, action: "google_play.connection_revoked",
    developerId: input.developerId, appId: input.appId, now
  }));
  return { status: "revoked" as const };
}

export const GOOGLE_PLAY_REQUIRED_SCOPE = GOOGLE_PLAY_PUBLISHER_SCOPE;
