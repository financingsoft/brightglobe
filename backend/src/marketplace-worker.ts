import { createAuth } from "./auth.js";
import { parseEnvironment, type WorkerBindings } from "./config/env.js";
import { parseOrigins } from "./config/origins.js";
import { createDatabase } from "./db/client.js";
import { dispatchQuarantinedApkEvents } from "./marketplace/apk-scan-dispatcher.js";
import {
  acceptDeveloperInvitation, createDeveloperInvitation, createDeveloperOrganization,
  initiateDeveloperOwnerTransfer, listDeveloperOrganizations, getDeveloperWorkspace,
  revokeDeveloperInvitation
} from "./services/marketplace-developers.js";
import {
  createMarketplaceApp, getMarketplaceApp, listMarketplaceApps, listMarketplaceCategories, submitMarketplaceListing, updateMarketplaceAppDraft
} from "./services/marketplace-apps.js";
import { resolveDeveloperRequestIdentity } from "./marketplace/developer-identity.js";
import { getMarketplaceListingAppeal, submitMarketplaceListingAppeal } from "./services/marketplace-appeals.js";
import {
  abortMarketplaceListingMediaUpload, attachMarketplaceListingMedia, completeMarketplaceListingMediaUpload, createMarketplaceListingMediaUploadSession,
  getMarketplaceListingMediaUploadSession, listMarketplaceListingMediaUploadSessions, listMarketplaceListingRevisionMedia,
  recordMarketplaceListingMediaUploadPart, removeMarketplaceListingMedia, reorderMarketplaceListingMedia, replaceMarketplaceListingMedia
} from "./services/marketplace-listing-media.js";
import { createResendDeveloperInvitationDelivery } from "./marketplace/developer-invitation-email.js";
import { createResendMarketplaceNotificationDelivery } from "./marketplace-notification-email.js";
import { dispatchMarketplaceNotificationEmails } from "./marketplace-notification-dispatcher.js";
import { getMarketplaceNotificationPreferences, listMarketplaceNotifications, markMarketplaceNotificationRead, updateMarketplaceNotificationPreferences } from "./marketplace-notification-service.js";
import { getDeveloperAnalytics } from "./services/marketplace-developer-analytics.js";
import { pruneMarketplaceAnalyticsEvents } from "./services/marketplace-analytics-retention.js";
import { shouldRunMarketplaceAnalyticsRetention } from "./marketplace/analytics-retention-schedule.js";
import { bookmarkMarketplaceApp, followMarketplaceDeveloper, followMarketplaceDeveloperBySlug, getMarketplaceAppBookmarkStatus, getMarketplaceDeveloperFollowStatusBySlug, listMarketplaceUserLibrary, removeMarketplaceAppBookmark, unfollowMarketplaceDeveloper, unfollowMarketplaceDeveloperBySlug } from "./marketplace-user-interactions.js";
import { editMarketplaceReview, getMarketplaceReviewVoteStatuses, listMarketplaceUserReviews, submitMarketplaceReview, voteOnMarketplaceReview, withdrawMarketplaceReview } from "./marketplace-reviews.js";
import { createMarketplacePublisherResponse, editMarketplacePublisherResponse, getMarketplacePublisherResponse } from "./marketplace-publisher-responses.js";
import { createRequesterSupportCase, listRequesterSupportCases, getRequesterSupportCase, appendRequesterSupportMessage } from "./marketplace-support-requester-service.js";
import { createDeveloperPrivateApp, type DeveloperRateLimitBinding } from "./marketplace/developer-private-app.js";
import type { ArtifactQuarantineBucket } from "./marketplace/developer-artifact-routes.js";
import type { GooglePlayConnectionConfig } from "./services/google-play-connection.js";
import type { GooglePlayCredentialKey } from "./marketplace/google-play-credentials.js";
import {
  abortMarketplaceArtifactUpload, completeMarketplaceArtifactUpload,
  createMarketplaceAppVersion, createMarketplaceArtifactUploadSession,
  getMarketplaceArtifactUploadSession, listMarketplaceAppVersions,
  listMarketplaceArtifactUploadSessions, recordMarketplaceArtifactUploadPart,
  rejectMarketplaceArtifactUpload
} from "./services/marketplace-artifacts.js";

interface MarketplacePrivateBindings extends WorkerBindings {
  DEVELOPER_PORTAL_ORIGINS?: string;
  PLAY_WEB_ORIGINS?: string;
  DEVELOPER_API_PATH_PREFIX?: string;
  DEVELOPER_INVITATION_LINK_ORIGIN?: string;
  DEVELOPER_INVITATION_RESEND_API_KEY?: string;
  DEVELOPER_INVITATION_EMAIL_FROM?: string;
  DEVELOPER_RATE_LIMITER?: DeveloperRateLimitBinding;
  ARTIFACT_QUARANTINE?: ArtifactQuarantineBucket;
  ARTIFACT_QUARANTINE_BUCKET_NAME?: string;
  APK_SCAN_DATABASE_URL?: string;
  NOTIFICATION_DISPATCH_ENABLED?: string;
  ANALYTICS_RETENTION_ENABLED?: string;
  APK_SCAN_ENABLED?: string;
  OPSWAT_API_KEY?: string;
  OPSWAT_COMMERCIAL_USE_APPROVED?: string;
  OPSWAT_PRIVATE_PROCESSING_APPROVED?: string;
  OPSWAT_MAX_FILE_BYTES?: string;
  OPSWAT_ESTIMATED_COST_MICRO_USD?: string;
  VIRUSTOTAL_PRIVATE_API_KEY?: string;
  VIRUSTOTAL_PRIVATE_COMMERCIAL_USE_APPROVED?: string;
  VIRUSTOTAL_PRIVATE_PROCESSING_APPROVED?: string;
  VIRUSTOTAL_PRIVATE_MAX_FILE_BYTES?: string;
  VIRUSTOTAL_PRIVATE_ESTIMATED_COST_MICRO_USD?: string;
  OSTORLAB_API_KEY?: string;
  OSTORLAB_COMMERCIAL_USE_APPROVED?: string;
  OSTORLAB_PRIVATE_PROCESSING_APPROVED?: string;
  OSTORLAB_MAX_FILE_BYTES?: string;
  OSTORLAB_ESTIMATED_COST_MICRO_USD?: string;
  OSTORLAB_SCAN_PROFILE?: string;
  APK_SCAN_POLICY_NAME?: string;
  APK_SCAN_MAX_FILE_BYTES?: string;
  APK_SCAN_COST_CEILING_MICRO_USD?: string;
  APK_SCAN_MONTHLY_COST_CEILING_MICRO_USD?: string;
  GOOGLE_PLAY_OAUTH_CLIENT_ID?: string;
  GOOGLE_PLAY_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_PLAY_OAUTH_REDIRECT_URI?: string;
  GOOGLE_PLAY_CREDENTIAL_ENCRYPTION_KEYS?: string;
  GOOGLE_PLAY_CREDENTIAL_ACTIVE_KEY_ID?: string;
}

function readGooglePlayConnectionConfiguration(bindings: MarketplacePrivateBindings): GooglePlayConnectionConfig | null {
  const clientId = bindings.GOOGLE_PLAY_OAUTH_CLIENT_ID?.trim() ?? "";
  const clientSecret = bindings.GOOGLE_PLAY_OAUTH_CLIENT_SECRET?.trim() ?? "";
  const redirectUri = bindings.GOOGLE_PLAY_OAUTH_REDIRECT_URI?.trim() ?? "";
  const serializedKeys = bindings.GOOGLE_PLAY_CREDENTIAL_ENCRYPTION_KEYS?.trim() ?? "";
  const activeKeyId = bindings.GOOGLE_PLAY_CREDENTIAL_ACTIVE_KEY_ID?.trim() ?? "";
  if (![clientId, clientSecret, redirectUri, serializedKeys, activeKeyId].some(Boolean)) return null;
  if (![clientId, clientSecret, redirectUri, serializedKeys, activeKeyId].every(Boolean)) throw new Error("Google Play OAuth and credential encryption configuration must be supplied together.");
  let keyRecords: Record<string, string>;
  try {
    const parsed: unknown = JSON.parse(serializedKeys);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid key map");
    keyRecords = parsed as Record<string, string>;
  } catch { throw new Error("GOOGLE_PLAY_CREDENTIAL_ENCRYPTION_KEYS must be a JSON object of key IDs to base64url keys."); }
  const keys = new Map<string, GooglePlayCredentialKey>();
  for (const [keyId, encoded] of Object.entries(keyRecords)) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(keyId) || typeof encoded !== "string" || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error("Google Play credential encryption key map is invalid.");
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    let binary: string;
    try { binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4)); } catch { throw new Error("Google Play credential encryption key encoding is invalid."); }
    const rawKey = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    if (rawKey.byteLength !== 32) throw new Error("Google Play credential encryption keys must be 256 bits.");
    keys.set(keyId, { keyId, rawKey });
  }
  const activeKey = keys.get(activeKeyId);
  if (!activeKey || keys.size === 0) throw new Error("The active Google Play credential encryption key is missing.");
  return { oauth: { clientId, clientSecret, redirectUri }, activeKey, keys };
}
function readPrivateConfiguration(bindings: MarketplacePrivateBindings) {
  const parsedEnv = parseEnvironment(bindings);
  const playWebOrigins = parseOrigins(bindings.PLAY_WEB_ORIGINS ?? "");
  const env = {
    ...parsedEnv,
    APP_ORIGINS: [...new Set([...parseOrigins(parsedEnv.APP_ORIGINS), ...playWebOrigins])].join(",")
  };
  const allowedOrigins = [...new Set([...parseOrigins(bindings.DEVELOPER_PORTAL_ORIGINS ?? ""), ...playWebOrigins])];
  const apiPathPrefix = bindings.DEVELOPER_API_PATH_PREFIX?.trim() ?? "";
  const linkOriginValue = bindings.DEVELOPER_INVITATION_LINK_ORIGIN?.trim() ?? "";
  const apiKey = bindings.DEVELOPER_INVITATION_RESEND_API_KEY?.trim() ?? "";
  const from = bindings.DEVELOPER_INVITATION_EMAIL_FROM?.trim() ?? "";
  if (allowedOrigins.length === 0) throw new Error("DEVELOPER_PORTAL_ORIGINS is required.");
  if (!/^\/[a-z0-9/_-]+$/.test(apiPathPrefix) || apiPathPrefix.endsWith("/") || apiPathPrefix.includes("//") || apiPathPrefix.includes("..")) {
    throw new Error("DEVELOPER_API_PATH_PREFIX must be a normalized absolute path prefix.");
  }
  if (!linkOriginValue || !apiKey || !from) throw new Error("Developer invitation email configuration is incomplete.");
  const linkOrigin = new URL(linkOriginValue);
  if (linkOrigin.protocol !== "https:" || linkOrigin.username || linkOrigin.password ||
      linkOrigin.pathname !== "/" || linkOrigin.search || linkOrigin.hash || !allowedOrigins.includes(linkOrigin.origin)) {
    throw new Error("DEVELOPER_INVITATION_LINK_ORIGIN must be one of the allowed HTTPS portal origins.");
  }
  if (!bindings.DEVELOPER_RATE_LIMITER) throw new Error("DEVELOPER_RATE_LIMITER binding is required; private mutations fail closed without it.");
  return { env, allowedOrigins, apiPathPrefix, linkOrigin: linkOrigin.origin, resendApiKey: apiKey, emailFrom: from, rateLimiter: bindings.DEVELOPER_RATE_LIMITER, googlePlayConnection: readGooglePlayConnectionConfiguration(bindings) };
}

const worker = {
  async scheduled(_controller: { scheduledTime: number; cron: string; noRetry(): void }, bindings: MarketplacePrivateBindings): Promise<void> {
    if (bindings.NOTIFICATION_DISPATCH_ENABLED === "true") {
      const notificationDatabaseUrl = bindings.DATABASE_URL?.trim() ?? "";
      const apiKey = bindings.DEVELOPER_INVITATION_RESEND_API_KEY?.trim() ?? "";
      const emailFrom = bindings.DEVELOPER_INVITATION_EMAIL_FROM?.trim() ?? "";
      const linkOrigin = bindings.DEVELOPER_INVITATION_LINK_ORIGIN?.trim() ?? "";
      if (notificationDatabaseUrl && apiKey && emailFrom && linkOrigin) {
        const notificationDatabase = createDatabase(notificationDatabaseUrl);
        try {
          const sender = createResendMarketplaceNotificationDelivery({ apiKey, from: emailFrom, linkOrigin });
          const outcome = await dispatchMarketplaceNotificationEmails(notificationDatabase.db, { sender });
          if (outcome.claimed > 0) console.info("[globe-play-private] Notification delivery cycle", outcome);
        } catch (error) {
          console.error("[globe-play-private] Notification delivery cycle failed", { errorType: error instanceof Error ? error.name : "unknown" });
        } finally {
          await notificationDatabase.pool.end().catch((error: unknown) => console.error("[globe-play-private] Notification database cleanup failed", { errorType: error instanceof Error ? error.name : "unknown" }));
        }
      } else {
        console.error("[globe-play-private] Notification dispatch is enabled but its database or Resend configuration is incomplete");
      }
    }
    if (shouldRunMarketplaceAnalyticsRetention({
      enabled: bindings.ANALYTICS_RETENTION_ENABLED === "true",
      scheduledTime: _controller.scheduledTime
    })) {
      const retentionDatabaseUrl = bindings.DATABASE_URL?.trim() ?? "";
      if (!retentionDatabaseUrl) {
        console.error("[globe-play-private] Analytics retention is enabled but DATABASE_URL is missing");
      } else {
        const retentionDatabase = createDatabase(retentionDatabaseUrl);
        try {
          const outcome = await pruneMarketplaceAnalyticsEvents(retentionDatabase.db, {
            now: new Date(_controller.scheduledTime)
          });
          console.info("[globe-play-private] Analytics retention cycle", outcome);
          if (outcome.hasMore) console.warn("[globe-play-private] Analytics retention backlog remains after the bounded daily batch");
        } catch (error) {
          console.error("[globe-play-private] Analytics retention cycle failed", {
            errorType: error instanceof Error ? error.name : "unknown"
          });
        } finally {
          await retentionDatabase.pool.end().catch((error: unknown) =>
            console.error("[globe-play-private] Analytics retention database cleanup failed", {
              errorType: error instanceof Error ? error.name : "unknown"
            })
          );
        }
      }
    }
    const databaseUrl = bindings.APK_SCAN_DATABASE_URL?.trim() ?? "";
    const enabled = bindings.APK_SCAN_ENABLED === "true";
    const bucket = bindings.ARTIFACT_QUARANTINE;
    const bucketName = bindings.ARTIFACT_QUARANTINE_BUCKET_NAME?.trim() ?? "";
    if (!enabled || !databaseUrl || !bucket || !bucketName) return;
    const policyName = bindings.APK_SCAN_POLICY_NAME ?? "standard";
    if (policyName !== "standard" && policyName !== "enhanced" && policyName !== "maximum") {
      console.error("[globe-play-private] APK scan policy configuration is invalid");
      return;
    }
    const number = (value: string | undefined): number | undefined => {
      if (value === undefined || value.trim() === "") return undefined;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) ? parsed : undefined;
    };
    const { db, pool } = createDatabase(databaseUrl);
    try {
      const outcome = await dispatchQuarantinedApkEvents({
        database: db, quarantine: bucket, bucketName, policyName,
        maxFileBytes: number(bindings.APK_SCAN_MAX_FILE_BYTES) ?? number(bindings.OPSWAT_MAX_FILE_BYTES) ?? 0,
        costCeilingMicrounits: number(bindings.APK_SCAN_COST_CEILING_MICRO_USD),
        monthlyCostCeilingMicrounits: number(bindings.APK_SCAN_MONTHLY_COST_CEILING_MICRO_USD),
        opswatApiKey: bindings.OPSWAT_API_KEY,
        opswatCommercialUseApproved: bindings.OPSWAT_COMMERCIAL_USE_APPROVED === "true",
        opswatPrivateProcessingApproved: bindings.OPSWAT_PRIVATE_PROCESSING_APPROVED === "true",
        opswatMaxFileBytes: number(bindings.OPSWAT_MAX_FILE_BYTES),
        opswatEstimatedCostMicrounits: number(bindings.OPSWAT_ESTIMATED_COST_MICRO_USD),
        virusTotalPrivateApiKey: bindings.VIRUSTOTAL_PRIVATE_API_KEY,
        virusTotalCommercialUseApproved: bindings.VIRUSTOTAL_PRIVATE_COMMERCIAL_USE_APPROVED === "true",
        virusTotalPrivateProcessingApproved: bindings.VIRUSTOTAL_PRIVATE_PROCESSING_APPROVED === "true",
        virusTotalMaxFileBytes: number(bindings.VIRUSTOTAL_PRIVATE_MAX_FILE_BYTES),
        virusTotalEstimatedCostMicrounits: number(bindings.VIRUSTOTAL_PRIVATE_ESTIMATED_COST_MICRO_USD),
        ostorlabApiKey: bindings.OSTORLAB_API_KEY,
        ostorlabCommercialUseApproved: bindings.OSTORLAB_COMMERCIAL_USE_APPROVED === "true",
        ostorlabPrivateProcessingApproved: bindings.OSTORLAB_PRIVATE_PROCESSING_APPROVED === "true",
        ostorlabMaxFileBytes: number(bindings.OSTORLAB_MAX_FILE_BYTES),
        ostorlabEstimatedCostMicrounits: number(bindings.OSTORLAB_ESTIMATED_COST_MICRO_USD),
        ostorlabScanProfile: bindings.OSTORLAB_SCAN_PROFILE === "Full Scan" ? "Full Scan" : "Fast Scan"
      });
      console.info("[globe-play-private] APK scan dispatch cycle", outcome);
    } catch (error) {
      console.error("[globe-play-private] APK scan dispatch failed", { errorType: error instanceof Error ? error.name : "unknown" });
    } finally {
      await pool.end().catch((error: unknown) => console.error("[globe-play-private] APK scan database cleanup failed", { errorType: error instanceof Error ? error.name : "unknown" }));
    }
  },
  async fetch(request: Request, bindings: MarketplacePrivateBindings): Promise<Response> {
    let configuration: ReturnType<typeof readPrivateConfiguration>;
    try {
      configuration = readPrivateConfiguration(bindings);
    } catch (error) {
      console.error("[globe-play-private] Invalid runtime configuration", { errorType: error instanceof Error ? error.name : "unknown" });
      return Response.json({ error: { code: "SERVICE_CONFIGURATION_ERROR", message: "The private developer service is not configured." } }, {
        status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" }
      });
    }
    const { db, pool } = createDatabase(configuration.env.DATABASE_URL);
    try {
      const auth = createAuth(db, configuration.env);
      const invitationDelivery = createResendDeveloperInvitationDelivery({
        apiKey: configuration.resendApiKey, from: configuration.emailFrom, linkOrigin: configuration.linkOrigin
      });
      const transactions = {
        listOrganizations: (input: { actorCanonicalUserId: string }) => listDeveloperOrganizations(db, input.actorCanonicalUserId),
        getWorkspace: (input: Parameters<typeof getDeveloperWorkspace>[1]) => getDeveloperWorkspace(db, input),
        createOrganization: (input: Parameters<typeof createDeveloperOrganization>[1]) => createDeveloperOrganization(db, input),
        createInvitation: (input: Parameters<typeof createDeveloperInvitation>[1]) => createDeveloperInvitation(db, input),
        initiateOwnerTransfer: (input: Parameters<typeof initiateDeveloperOwnerTransfer>[1]) => initiateDeveloperOwnerTransfer(db, input),
        acceptInvitation: (input: Parameters<typeof acceptDeveloperInvitation>[1]) => acceptDeveloperInvitation(db, input),
        revokeInvitation: (input: Parameters<typeof revokeDeveloperInvitation>[1]) => revokeDeveloperInvitation(db, input)
      };
      const appTransactions = {
        listCategories: (input: Parameters<typeof listMarketplaceCategories>[1]) => listMarketplaceCategories(db, input),
        listApps: (input: Parameters<typeof listMarketplaceApps>[1]) => listMarketplaceApps(db, input),
        getApp: (input: Parameters<typeof getMarketplaceApp>[1]) => getMarketplaceApp(db, input),
        createApp: (input: Parameters<typeof createMarketplaceApp>[1]) => createMarketplaceApp(db, input),
        updateAppDraft: (input: Parameters<typeof updateMarketplaceAppDraft>[1]) => updateMarketplaceAppDraft(db, input),
        submitApp: (input: Parameters<typeof submitMarketplaceListing>[1]) => submitMarketplaceListing(db, input),
        submitAppeal: (input: Parameters<typeof submitMarketplaceListingAppeal>[1]) => submitMarketplaceListingAppeal(db, input),
        getAppeal: (input: Parameters<typeof getMarketplaceListingAppeal>[1]) => getMarketplaceListingAppeal(db, input)
      };
      const rateLimit = async (keys: string[]) => {
        for (const key of keys) {
          const result = await configuration.rateLimiter.limit({ key });
          if (!result.success) return false;
        }
        return true;
      };
      const app = createDeveloperPrivateApp({
        dependencies: {
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          transactions, invitationDelivery, rateLimit
        },
        appDependencies: {
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          apps: appTransactions,
          publisherResponses: {
            get: (input) => getMarketplacePublisherResponse(db, input),
            create: (input) => createMarketplacePublisherResponse(db, input),
            edit: (input) => editMarketplacePublisherResponse(db, input)
          },
          rateLimit
        },
        listingMediaDependencies: {
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          media: {
            listUploadSessions: (input) => listMarketplaceListingMediaUploadSessions(db, input),
            createUploadSession: (input) => createMarketplaceListingMediaUploadSession(db, input),
            getUploadSession: (input) => getMarketplaceListingMediaUploadSession(db, input),
            recordUploadPart: (input) => recordMarketplaceListingMediaUploadPart(db, input),
            completeUpload: (input) => completeMarketplaceListingMediaUpload(db, input),
            abortUpload: (input) => abortMarketplaceListingMediaUpload(db, input),
            listRevisionMedia: (input) => listMarketplaceListingRevisionMedia(db, input),
            attachMedia: (input) => attachMarketplaceListingMedia(db, input),
            replaceMedia: (input) => replaceMarketplaceListingMedia(db, input),
            removeMedia: (input) => removeMarketplaceListingMedia(db, input),
            reorderMedia: (input) => reorderMarketplaceListingMedia(db, input)
          },
          quarantineBucket: bindings.ARTIFACT_QUARANTINE,
          quarantineBucketName: bindings.ARTIFACT_QUARANTINE_BUCKET_NAME,
          rateLimit
        },
        supportCaseDependencies: {
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          cases: {
            create: (input) => createRequesterSupportCase(db, input),
            list: (input) => listRequesterSupportCases(db, input),
            get: (input) => getRequesterSupportCase(db, input),
            appendMessage: (input) => appendRequesterSupportMessage(db, input)
          },
          rateLimit
        },
        analyticsDependencies: {
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          getAnalytics: (input) => getDeveloperAnalytics(db, input),
          rateLimit
        },
        notificationDependencies: {
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          notifications: {
            list: (input) => listMarketplaceNotifications(db, input),
            markRead: (input) => markMarketplaceNotificationRead(db, input),
            getPreferences: (canonicalUserId) => getMarketplaceNotificationPreferences(db, canonicalUserId),
            updatePreferences: (input) => updateMarketplaceNotificationPreferences(db, input)
          },
          rateLimit
        },
        reviewDependencies: {
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          reviews: {
            submit: (input) => submitMarketplaceReview(db, input),
            edit: (input) => editMarketplaceReview(db, input),
            withdraw: (input) => withdrawMarketplaceReview(db, input),
            vote: (input) => voteOnMarketplaceReview(db, input),
            voteStatuses: (input) => getMarketplaceReviewVoteStatuses(db, input),
            listMine: (input) => listMarketplaceUserReviews(db, input)
          },
          rateLimit
        },
        userInteractionDependencies: {
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          interactions: {
            bookmark: (input) => bookmarkMarketplaceApp(db, input),
            bookmarkStatus: (input) => getMarketplaceAppBookmarkStatus(db, input),
            unbookmark: (input) => removeMarketplaceAppBookmark(db, input),
            follow: (input) => followMarketplaceDeveloper(db, input),
            unfollow: (input) => unfollowMarketplaceDeveloper(db, input),
            followBySlug: (input) => followMarketplaceDeveloperBySlug(db, input),
            followStatus: (input) => getMarketplaceDeveloperFollowStatusBySlug(db, input),
            unfollowBySlug: (input) => unfollowMarketplaceDeveloperBySlug(db, input),
            library: (input) => listMarketplaceUserLibrary(db, input)
          },
          rateLimit
        },
        artifactDependencies: {
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          artifacts: {
            listVersions: (input) => listMarketplaceAppVersions(db, input),
            listUploadSessions: (input) => listMarketplaceArtifactUploadSessions(db, input),
            createVersion: (input) => createMarketplaceAppVersion(db, input),
            createUploadSession: (input) => createMarketplaceArtifactUploadSession(db, input),
            getUploadSession: (input) => getMarketplaceArtifactUploadSession(db, input),
            recordUploadPart: (input) => recordMarketplaceArtifactUploadPart(db, input),
            completeUpload: (input) => completeMarketplaceArtifactUpload(db, input),
            abortUpload: (input) => abortMarketplaceArtifactUpload(db, input),
            rejectUpload: (input) => rejectMarketplaceArtifactUpload(db, input)
          },
          quarantineBucket: bindings.ARTIFACT_QUARANTINE,
          quarantineBucketName: bindings.ARTIFACT_QUARANTINE_BUCKET_NAME,
          rateLimit
        },
        googlePlayConnectionDependencies: {
          db,
          resolveIdentity: (incomingRequest) => resolveDeveloperRequestIdentity(db, auth, incomingRequest),
          config: configuration.googlePlayConnection,
          rateLimit
        },
        allowedOrigins: configuration.allowedOrigins,
        rateLimiter: configuration.rateLimiter
      });
      const incomingUrl = new URL(request.url);
      const prefix = configuration.apiPathPrefix;
      if (incomingUrl.pathname !== prefix && !incomingUrl.pathname.startsWith(prefix + "/")) {
        return Response.json({ error: { code: "NOT_FOUND", message: "The requested endpoint does not exist." } }, {
          status: 404, headers: { "Cache-Control": "private, no-store, max-age=0" }
        });
      }
      incomingUrl.pathname = incomingUrl.pathname.slice(prefix.length) || "/";
      const rewrittenRequest = new Request(incomingUrl.toString(), request);
      return await app.fetch(rewrittenRequest);
    } catch (error) {
      console.error("[globe-play-private] Request failed", { errorType: error instanceof Error ? error.name : "unknown" });
      return Response.json({ error: { code: "SERVICE_UNAVAILABLE", message: "The developer platform is temporarily unavailable." } }, {
        status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" }
      });
    } finally {
      await pool.end().catch((error: unknown) => {
        console.error("[globe-play-private] Database pool cleanup failed", { errorType: error instanceof Error ? error.name : "unknown" });
      });
    }
  }
};
export default worker;
