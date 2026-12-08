import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  apps,
  appListingRevisions,
  appListingRevisionCategories,
  appListingRevisionMedia,
  appListingPlatformTargets,
  appListingSubmissions,
  appListingSubmissionRevisions,
  domainOutbox,
  auditEvents,
  categories,
  categoryLocalizations,
  developerMemberships,
  developers,
  listingMediaObjectVersions,
  listingMediaScanEvidence
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { platformCompatibilitySchema, type CanonicalPlatformCompatibility } from "../marketplace/canonical-listing-schema.js";
import { evaluateListingReadiness } from "../marketplace/listing-readiness.js";

export type MarketplaceAppRole = "owner" | "admin" | "release_manager" | "analyst" | "support_readonly";
export type AppPlatform = "android" | "ios" | "web" | "windows" | "macos" | "linux";

export class MarketplaceAppError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT", message: string) {
    super(message);
    this.name = "MarketplaceAppError";
  }
}

function translateAppDatabaseError(error: unknown): never {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
    const candidate = current as { code?: unknown; cause?: unknown; constraint?: unknown };
    if (candidate.code === "23505") {
      const constraint = String(candidate.constraint ?? "");
      if (!constraint || constraint === "apps_slug_uidx") {
        throw new MarketplaceAppError("CONFLICT", "This app slug or draft identity is already reserved.");
      }
    }
    current = candidate.cause;
  }
  throw error;
}

function invalid(message: string): never {
  throw new MarketplaceAppError("INVALID_INPUT", message);
}

function normalizeSlug(value: string): string {
  const slug = value.trim().toLowerCase();
  if (slug.length < 3 || slug.length > 140 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    invalid("App slug must be 3–140 lowercase letters, numbers or single hyphens.");
  }
  return slug;
}

function normalizeLocale(value: string): string {
  const locale = value.trim().replace(/_/g, "-");
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(locale) || locale.length > 35) {
    invalid("A valid BCP 47 locale is required.");
  }
  return locale.split("-").map((part, index) =>
    index === 0 ? part.toLowerCase() : part.length === 2 ? part.toUpperCase() : part
  ).join("-");
}

function httpsUrl(value: string | null | undefined, label: string): string | null {
  if (!value?.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) invalid(label + " must be a valid HTTPS URL.");
    return parsed.toString();
  } catch {
    invalid(label + " must be a valid HTTPS URL.");
  }
}

async function checksum(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function audit(input: { actorId: string; action: string; targetType: string; targetId: string; now: Date; metadata?: Record<string, unknown> }) {
  return {
    id: createUuidV7(input.now.getTime()),
    actorCanonicalUserId: input.actorId,
    actorType: "user" as const,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    correlationId: input.targetId,
    metadata: input.metadata ?? {},
    createdAt: input.now
  };
}

async function requireOrganizationRole(
  db: Parameters<Parameters<Database["transaction"]>[0]>[0] | Database,
  developerId: string,
  actorId: string,
  roles: MarketplaceAppRole[]
) {
  const [membership] = await db.select({ role: developerMemberships.role, status: developerMemberships.status })
    .from(developerMemberships)
    .where(and(
      eq(developerMemberships.developerId, developerId),
      eq(developerMemberships.canonicalUserId, actorId),
      eq(developerMemberships.status, "active")
    ))
    .limit(1);
  if (!membership) throw new MarketplaceAppError("NOT_FOUND", "Developer organization was not found.");
  if (!roles.includes(membership.role as MarketplaceAppRole)) {
    throw new MarketplaceAppError("FORBIDDEN", "You do not have permission to manage apps in this organization.");
  }
}

function validatePlatforms(platforms: AppPlatform[]) {
  const allowed = new Set<AppPlatform>(["android", "ios", "web", "windows", "macos", "linux"]);
  if (!platforms.length || platforms.length > 6 || new Set(platforms).size !== platforms.length || platforms.some((p) => !allowed.has(p))) {
    invalid("Select one or more supported platforms without duplicates.");
  }
}

function validateCategories(categoryIds: string[]) {
  if (categoryIds.length > 3 || new Set(categoryIds).size !== categoryIds.length) {
    invalid("An app may select up to three categories without duplicates.");
  }
}

export interface AppLocalizationInput {
  locale: string;
  name: string;
  tagline?: string | null;
  description: string;
  websiteUrl?: string | null;
  privacyPolicyUrl?: string | null;
  supportUrl?: string | null;
  contentRating?: string;
  privacyDisclosure?: Record<string, unknown>;
  rightsConfirmed?: boolean;
}

export interface CreateMarketplaceAppInput {
  developerId: string;
  actorCanonicalUserId: string;
  slug: string;
  appType: "app" | "game";
  localizations: AppLocalizationInput[];
  categoryIds?: string[];
  platforms: AppPlatform[];
  platformTargets?: CanonicalPlatformCompatibility[];
  now?: Date;
}

function normalizeLocalization(input: AppLocalizationInput) {
  const locale = normalizeLocale(input.locale);
  const name = input.name.trim();
  const description = input.description.trim();
  if (!name || name.length > 160) invalid("App name must contain 1–160 characters.");
  if (!description || description.length > 20000) invalid("Description must contain 1–20,000 characters.");
  const tagline = input.tagline?.trim() || null;
  if (tagline && tagline.length > 240) invalid("Tagline must be 240 characters or fewer.");
  return {
    locale, name, tagline, description,
    websiteUrl: httpsUrl(input.websiteUrl, "Website URL"),
    privacyPolicyUrl: httpsUrl(input.privacyPolicyUrl, "Privacy policy URL"),
    supportUrl: httpsUrl(input.supportUrl, "Support URL"),
    ...(input.contentRating !== undefined ? { contentRating: input.contentRating } : {}),
    ...(input.privacyDisclosure !== undefined ? { privacyDisclosure: input.privacyDisclosure } : {}),
    ...(input.rightsConfirmed !== undefined ? { rightsConfirmed: input.rightsConfirmed } : {})
  };
}

async function validateActiveCategories(db: Parameters<Parameters<Database["transaction"]>[0]>[0] | Database, categoryIds: string[]) {
  validateCategories(categoryIds);
  if (!categoryIds.length) return;
  const found = await db.select({ id: categories.id }).from(categories)
    .where(and(inArray(categories.id, categoryIds), eq(categories.status, "active")));
  if (found.length !== categoryIds.length) invalid("One or more selected categories are unavailable.");
}

export async function createMarketplaceApp(db: Database, input: CreateMarketplaceAppInput) {
  const now = input.now ?? new Date();
  const slug = normalizeSlug(input.slug);
  if (input.appType !== "app" && input.appType !== "game") invalid("App type must be app or game.");
  if (!input.localizations.length || input.localizations.length > 8) invalid("Provide between one and eight localized listings.");
  const localizations = input.localizations.map(normalizeLocalization);
  if (new Set(localizations.map((item) => item.locale)).size !== localizations.length) invalid("Each locale may appear only once.");
  const platforms = [...input.platforms];
  validatePlatforms(platforms);
  const platformTargets = (input.platformTargets ?? platforms.map((platform) => ({
    platform, architecture: "universal" as const, minimumOsVersion: null, maximumOsVersion: null,
    deviceFamilies: [], availabilityStatus: "available" as const, regionAllowlist: []
  }))).map((target) => {
    const parsed = platformCompatibilitySchema.safeParse(target);
    if (!parsed.success) invalid("One or more platform compatibility targets are invalid.");
    return parsed.data;
  });
  if (new Set(platformTargets.map((target) => target.platform)).size !== platformTargets.length || platforms.length !== platformTargets.length || platforms.some((platform) => !platformTargets.some((target) => target.platform === platform))) invalid("Platform targets must match selected platforms exactly, without duplicates.");
  const categoryIds = input.categoryIds ?? [];
  validateCategories(categoryIds);
  const appId = createUuidV7(now.getTime());
  const revisionIds = localizations.map(() => createUuidV7(now.getTime()));
  return db.transaction(async (tx) => {
    const [organization] = await tx.select({ id: developers.id, status: developers.status })
      .from(developers).where(eq(developers.id, input.developerId)).for("update").limit(1);
    if (!organization || organization.status === "suspended" || organization.status === "closed") {
      throw new MarketplaceAppError("NOT_FOUND", "Developer organization was not found.");
    }
    await requireOrganizationRole(tx, input.developerId, input.actorCanonicalUserId, ["owner", "admin", "release_manager"]);
    await validateActiveCategories(tx, categoryIds);
    const [app] = await tx.insert(apps).values({
      id: appId, developerId: input.developerId, slug, appType: input.appType,
      status: "draft", createdByCanonicalUserId: input.actorCanonicalUserId,
      createdAt: now, updatedAt: now
    }).returning();
    if (!app) throw new Error("App draft creation returned no row.");

    for (let index = 0; index < localizations.length; index += 1) {
      const item = localizations[index]!;
      const revisionId = revisionIds[index]!;
      const metadata = { ...item, categoryIds: [...categoryIds].sort(), platforms: [...platforms].sort() };
      await tx.insert(appListingRevisions).values({
        id: revisionId, appId, revisionNumber: 1, contentLocale: item.locale,
        name: item.name, tagline: item.tagline, description: item.description,
        websiteUrl: item.websiteUrl, privacyPolicyUrl: item.privacyPolicyUrl,
        supportUrl: item.supportUrl, contentRating: item.contentRating ?? null,
        privacyDisclosure: item.privacyDisclosure ?? {}, rightsConfirmed: item.rightsConfirmed ?? false,
        metadataChecksum: await checksum(metadata), status: "draft",
        createdAt: now, updatedAt: now
      });
      if (categoryIds.length) {
        await tx.insert(appListingRevisionCategories).values(categoryIds.map((categoryId) => ({ revisionId, categoryId })));
      }
      await tx.insert(appListingPlatformTargets).values(platformTargets.map((target) => ({
        id: createUuidV7(now.getTime()), revisionId, platform: target.platform,
        architecture: target.architecture, minimumOsVersion: target.minimumOsVersion,
        maximumOsVersion: target.maximumOsVersion ?? null, availabilityStatus: target.availabilityStatus,
        regionAllowlist: target.regionAllowlist, deviceFamilies: target.deviceFamilies
      })));
    }

    await tx.insert(auditEvents).values(audit({
      actorId: input.actorCanonicalUserId, action: "app.draft.created",
      targetType: "app", targetId: appId, now,
      metadata: { developerId: input.developerId, slug, appType: input.appType, locales: localizations.map((item) => item.locale) }
    }));
    return { id: appId, developerId: input.developerId, slug, appType: input.appType, status: "draft", createdAt: now };
  }).catch(translateAppDatabaseError);
}

export async function submitMarketplaceListing(db: Database, input: {
  developerId: string;
  appId: string;
  actorCanonicalUserId: string;
  idempotencyKey: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const idempotencyKey = input.idempotencyKey.trim();
  if (idempotencyKey.length < 16 || idempotencyKey.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey)) {
    invalid("A 16–128 character Idempotency-Key containing only letters, numbers, dots, underscores, colons or hyphens is required.");
  }

  return db.transaction(async (tx) => {
    const [organization] = await tx.select({ id: developers.id, status: developers.status })
      .from(developers).where(eq(developers.id, input.developerId)).for("update").limit(1);
    if (!organization || organization.status === "suspended" || organization.status === "closed") {
      throw new MarketplaceAppError("NOT_FOUND", "Developer organization was not found.");
    }
    await requireOrganizationRole(tx, input.developerId, input.actorCanonicalUserId, ["owner", "admin", "release_manager"]);

    const [app] = await tx.select().from(apps).where(and(
      eq(apps.id, input.appId), eq(apps.developerId, input.developerId)
    )).for("update").limit(1);
    if (!app) throw new MarketplaceAppError("NOT_FOUND", "App was not found.");

    const [prior] = await tx.select({
      id: appListingSubmissions.id,
      appId: appListingSubmissions.appId,
      submissionNumber: appListingSubmissions.submissionNumber,
      status: appListingSubmissions.status,
      snapshotChecksum: appListingSubmissions.snapshotChecksum,
      revisionCount: appListingSubmissions.revisionCount,
      submittedAt: appListingSubmissions.submittedAt
    }).from(appListingSubmissions).where(and(
      eq(appListingSubmissions.appId, app.id),
      eq(appListingSubmissions.idempotencyKey, idempotencyKey)
    )).limit(1);
    if (prior) return { ...prior, idempotentReplay: true };

    if (app.status !== "draft") {
      throw new MarketplaceAppError("CONFLICT", "Only an unpublished draft app can submit a listing.");
    }
    const [openSubmission] = await tx.select({ id: appListingSubmissions.id })
      .from(appListingSubmissions).where(and(
        eq(appListingSubmissions.appId, app.id),
        inArray(appListingSubmissions.status, ["submitted", "in_review"])
      )).limit(1);
    if (openSubmission) {
      throw new MarketplaceAppError("CONFLICT", "This app already has a listing submission awaiting review.");
    }

    const revisions = await tx.select().from(appListingRevisions).where(and(
      eq(appListingRevisions.appId, app.id),
      eq(appListingRevisions.status, "draft")
    )).orderBy(asc(appListingRevisions.contentLocale), asc(appListingRevisions.revisionNumber)).for("update");
    if (revisions.length === 0 || revisions.length > 8) {
      throw new MarketplaceAppError("INVALID_INPUT", "Create between one and eight localized listing drafts before submission.");
    }
    const locales = revisions.map((revision) => revision.contentLocale);
    if (new Set(locales).size !== locales.length) {
      throw new MarketplaceAppError("CONFLICT", "Only one current draft revision per locale may be submitted.");
    }
    if (revisions.some((revision) => !revision.name.trim() || !revision.description.trim())) {
      throw new MarketplaceAppError("INVALID_INPUT", "Every submitted locale must include an app name and description.");
    }

    const revisionIds = revisions.map((revision) => revision.id);
    const [categoryRows, platformRows, mediaRows] = await Promise.all([
      tx.select({ revisionId: appListingRevisionCategories.revisionId, categoryId: appListingRevisionCategories.categoryId })
        .from(appListingRevisionCategories).where(inArray(appListingRevisionCategories.revisionId, revisionIds)),
      tx.select({
        revisionId: appListingPlatformTargets.revisionId,
        platform: appListingPlatformTargets.platform,
        architecture: appListingPlatformTargets.architecture,
        minimumOsVersion: appListingPlatformTargets.minimumOsVersion,
        maximumOsVersion: appListingPlatformTargets.maximumOsVersion,
        availabilityStatus: appListingPlatformTargets.availabilityStatus,
        regionAllowlist: appListingPlatformTargets.regionAllowlist,
        deviceFamilies: appListingPlatformTargets.deviceFamilies
      }).from(appListingPlatformTargets).where(inArray(appListingPlatformTargets.revisionId, revisionIds)),
      tx.select({
        revisionId: appListingRevisionMedia.revisionId,
        mediaType: appListingRevisionMedia.mediaType,
        objectVersionId: appListingRevisionMedia.objectVersionId,
        altText: appListingRevisionMedia.altText,
        sortOrder: appListingRevisionMedia.sortOrder
      }).from(appListingRevisionMedia).where(inArray(appListingRevisionMedia.revisionId, revisionIds)).for("update")
    ]);
    const mediaObjectVersionIds = [...new Set(mediaRows.map((row) => row.objectVersionId))];
    const mediaObjectRows = mediaObjectVersionIds.length ? await tx.select({
      id: listingMediaObjectVersions.id,
      developerId: listingMediaObjectVersions.developerId,
      status: listingMediaObjectVersions.status,
      sha256: listingMediaObjectVersions.sha256,
      detectedMime: listingMediaObjectVersions.detectedMime
    }).from(listingMediaObjectVersions).where(inArray(listingMediaObjectVersions.id, mediaObjectVersionIds)).for("update") : [];
    const mediaScanEvidenceRows = mediaObjectVersionIds.length ? await tx.select({
      id: listingMediaScanEvidence.id,
      objectVersionId: listingMediaScanEvidence.objectVersionId,
      scannerPrincipal: listingMediaScanEvidence.scannerPrincipal,
      scannerVersion: listingMediaScanEvidence.scannerVersion,
      policyVersion: listingMediaScanEvidence.policyVersion,
      scanStatus: listingMediaScanEvidence.scanStatus,
      detectedMime: listingMediaScanEvidence.detectedMime,
      objectSha256: listingMediaScanEvidence.objectSha256,
      evidenceSha256: listingMediaScanEvidence.evidenceSha256,
      scannedAt: listingMediaScanEvidence.scannedAt,
      validUntil: listingMediaScanEvidence.validUntil
    }).from(listingMediaScanEvidence).where(inArray(listingMediaScanEvidence.objectVersionId, mediaObjectVersionIds))
      .orderBy(desc(listingMediaScanEvidence.scannedAt)) : [];
    const validatedMediaByObjectVersionId = new Map(mediaObjectRows.map((object) => {
      const latestEvidence = mediaScanEvidenceRows.find((evidence) => evidence.objectVersionId === object.id);
      const validEvidence = object.developerId === app.developerId && object.status === "clean" &&
        Boolean(object.sha256) && Boolean(object.detectedMime) &&
        latestEvidence?.scanStatus === "clean" &&
        latestEvidence.objectSha256 === object.sha256 &&
        latestEvidence.detectedMime === object.detectedMime &&
        latestEvidence.scannedAt.getTime() <= now.getTime() &&
        latestEvidence.validUntil.getTime() > now.getTime()
        ? latestEvidence : null;
      return [object.id, { object, evidence: validEvidence }] as const;
    }));
    for (const revision of revisions) {
      const revisionMediaRows = mediaRows.filter((row) => row.revisionId === revision.id);
      const cleanScanEvidenceForAllRequiredMedia = revisionMediaRows.every((media) => {
        const validated = validatedMediaByObjectVersionId.get(media.objectVersionId);
        if (!validated?.evidence || !validated.object.detectedMime) return false;
        return media.mediaType === "video"
          ? validated.object.detectedMime.startsWith("video/")
          : validated.object.detectedMime.startsWith("image/");
      });
      if (revisionMediaRows.length > 0 && !cleanScanEvidenceForAllRequiredMedia) {
        throw new MarketplaceAppError("INVALID_INPUT", "Listing media readiness failed: MEDIA_SCAN_EVIDENCE_MISSING or MEDIA_OBJECT_MISMATCH.");
      }
      const targets = platformRows.filter((row) => row.revisionId === revision.id).map((row) => ({
        platform: row.platform, architecture: row.architecture, minimumOsVersion: row.minimumOsVersion,
        maximumOsVersion: row.maximumOsVersion, deviceFamilies: row.deviceFamilies ?? [],
        availabilityStatus: row.availabilityStatus, regionAllowlist: row.regionAllowlist ?? []
      }));
      const listing = {
        locale: revision.contentLocale, name: revision.name, description: revision.description,
        tagline: revision.tagline, websiteUrl: revision.websiteUrl, privacyPolicyUrl: revision.privacyPolicyUrl,
        supportUrl: revision.supportUrl, contentRating: revision.contentRating,
        privacyDisclosure: revision.privacyDisclosure, rightsConfirmed: revision.rightsConfirmed
      };
      const blockers = evaluateListingReadiness({
        listing, platformTargets: targets, requiredMediaSlots: [], satisfiedMediaSlots: [],
        rightsEvidencePresent: revision.rightsConfirmed, cleanScanEvidenceForAllRequiredMedia
      });
      if (blockers.length) throw new MarketplaceAppError("INVALID_INPUT", "Listing readiness failed: " + blockers.map((item) => item.code + " (" + item.path + ")").join(", "));
    }

    const snapshotRevisions = revisions.map((revision) => {
      const platforms = platformRows.filter((row) => row.revisionId === revision.id)
        .map((row) => ({
          platform: row.platform,
          architecture: row.architecture,
          minimumOsVersion: row.minimumOsVersion,
          maximumOsVersion: row.maximumOsVersion,
          availabilityStatus: row.availabilityStatus,
          regionAllowlist: row.regionAllowlist,
          deviceFamilies: row.deviceFamilies
        }))
        .sort((a, b) => a.platform.localeCompare(b.platform) || a.architecture.localeCompare(b.architecture));
      if (platforms.length === 0) {
        throw new MarketplaceAppError("INVALID_INPUT", "Every submitted locale must declare at least one platform target.");
      }
      const categoriesForRevision = categoryRows.filter((row) => row.revisionId === revision.id)
        .map((row) => row.categoryId).sort();
      const media = mediaRows.filter((row) => row.revisionId === revision.id)
        .map((row) => {
          const validated = validatedMediaByObjectVersionId.get(row.objectVersionId);
          if (!validated?.evidence || !validated.object.sha256 || !validated.object.detectedMime) {
            throw new MarketplaceAppError("INVALID_INPUT", "Listing media scan evidence changed before submission snapshot creation.");
          }
          return {
            mediaType: row.mediaType,
            objectVersionId: row.objectVersionId,
            altText: row.altText,
            sortOrder: row.sortOrder,
            detectedMime: validated.object.detectedMime,
            objectSha256: validated.object.sha256,
            scanEvidence: {
              id: validated.evidence.id,
              scannerPrincipal: validated.evidence.scannerPrincipal,
              scannerVersion: validated.evidence.scannerVersion,
              policyVersion: validated.evidence.policyVersion,
              scanStatus: validated.evidence.scanStatus,
              objectSha256: validated.evidence.objectSha256,
              evidenceSha256: validated.evidence.evidenceSha256,
              scannedAt: validated.evidence.scannedAt,
              validUntil: validated.evidence.validUntil
            }
          };
        })
        .sort((a, b) => a.sortOrder - b.sortOrder || a.mediaType.localeCompare(b.mediaType));
      return {
        revisionId: revision.id,
        revisionNumber: revision.revisionNumber,
        locale: revision.contentLocale,
        name: revision.name,
        tagline: revision.tagline,
        description: revision.description,
        websiteUrl: revision.websiteUrl,
        privacyPolicyUrl: revision.privacyPolicyUrl,
        supportUrl: revision.supportUrl,
        contentRating: revision.contentRating,
        privacyDisclosure: revision.privacyDisclosure,
        rightsConfirmed: revision.rightsConfirmed,
        metadataChecksum: revision.metadataChecksum,
        categories: categoriesForRevision,
        platforms,
        media
      };
    });
    const snapshot = {
      schemaVersion: 1,
      app: { id: app.id, developerId: app.developerId, slug: app.slug, appType: app.appType },
      revisions: snapshotRevisions
    };
    const snapshotChecksum = await checksum(snapshot);
    const [latestSubmission] = await tx.select({ submissionNumber: appListingSubmissions.submissionNumber })
      .from(appListingSubmissions).where(eq(appListingSubmissions.appId, app.id))
      .orderBy(desc(appListingSubmissions.submissionNumber)).limit(1);
    const submissionNumber = (latestSubmission?.submissionNumber ?? 0) + 1;
    const submissionId = createUuidV7(now.getTime());
    const eventId = createUuidV7(now.getTime());

    await tx.insert(appListingSubmissions).values({
      id: submissionId,
      appId: app.id,
      submissionNumber,
      idempotencyKey,
      submittedByCanonicalUserId: input.actorCanonicalUserId,
      status: "submitted",
      snapshot,
      snapshotChecksum,
      revisionCount: revisions.length,
      submittedAt: now,
      createdAt: now,
      updatedAt: now
    });
    await tx.insert(appListingSubmissionRevisions).values(revisions.map((revision) => ({
      submissionId,
      revisionId: revision.id,
      contentLocale: revision.contentLocale,
      revisionNumber: revision.revisionNumber,
      metadataChecksum: revision.metadataChecksum
    })));
    for (const revision of revisions) {
      await tx.update(appListingRevisions).set({
        status: "submitted",
        submittedByCanonicalUserId: input.actorCanonicalUserId,
        submittedAt: now,
        updatedAt: now
      }).where(and(
        eq(appListingRevisions.id, revision.id),
        eq(appListingRevisions.status, "draft")
      ));
    }
    await tx.update(apps).set({
      aggregateVersion: app.aggregateVersion + 1,
      updatedAt: now
    }).where(eq(apps.id, app.id));
    await tx.insert(auditEvents).values(audit({
      actorId: input.actorCanonicalUserId,
      action: "app.listing.submitted",
      targetType: "listing_submission",
      targetId: submissionId,
      now,
      metadata: {
        appId: app.id,
        developerId: app.developerId,
        submissionNumber,
        revisionCount: revisions.length,
        snapshotChecksum
      }
    }));
    await tx.insert(domainOutbox).values({
      eventId,
      eventType: "listing.submitted.v1",
      schemaVersion: 1,
      aggregateType: "listing_submission",
      aggregateId: submissionId,
      aggregateVersion: submissionNumber,
      payload: { submissionId, appId: app.id, snapshotChecksum },
      invalidationTags: ["app:" + app.id, "developer:" + app.developerId],
      occurredAt: now,
      createdAt: now
    });
    return {
      id: submissionId,
      appId: app.id,
      submissionNumber,
      status: "submitted" as const,
      snapshotChecksum,
      revisionCount: revisions.length,
      submittedAt: now,
      idempotentReplay: false
    };
  }).catch(translateAppDatabaseError);
}

export async function listMarketplaceApps(db: Database, input: { developerId: string; actorCanonicalUserId: string }) {
  await requireOrganizationRole(db, input.developerId, input.actorCanonicalUserId, ["owner", "admin", "release_manager", "analyst", "support_readonly"]);
  const appRows = await db.select({
    id: apps.id, slug: apps.slug, appType: apps.appType, status: apps.status,
    createdAt: apps.createdAt, updatedAt: apps.updatedAt
  }).from(apps).where(eq(apps.developerId, input.developerId))
    .orderBy(desc(apps.updatedAt), asc(apps.id)).limit(100);
  if (!appRows.length) return [];
  const revisions = await db.select({
    appId: appListingRevisions.appId, locale: appListingRevisions.contentLocale,
    name: appListingRevisions.name, status: appListingRevisions.status,
    revisionNumber: appListingRevisions.revisionNumber
  }).from(appListingRevisions).where(inArray(appListingRevisions.appId, appRows.map((app) => app.id)))
    .orderBy(asc(appListingRevisions.appId), asc(appListingRevisions.contentLocale), desc(appListingRevisions.revisionNumber))
    .limit(800);
  const byApp = new Map<string, Array<{ locale: string; name: string; status: string; revisionNumber: number }>>();
  const seenLocales = new Set<string>();
  for (const revision of revisions) {
    const key = revision.appId + ":" + revision.locale;
    if (seenLocales.has(key)) continue;
    seenLocales.add(key);
    const entries = byApp.get(revision.appId) ?? [];
    entries.push({ locale: revision.locale, name: revision.name, status: revision.status, revisionNumber: revision.revisionNumber });
    byApp.set(revision.appId, entries);
  }
  return appRows.map((app) => ({ ...app, localizations: byApp.get(app.id) ?? [] }));
}

export async function listMarketplaceCategories(db: Database, input: {
  developerId: string; actorCanonicalUserId: string; locale: string;
}) {
  await requireOrganizationRole(db, input.developerId, input.actorCanonicalUserId, [
    "owner", "admin", "release_manager", "analyst", "support_readonly"
  ]);
  const locale = normalizeLocale(input.locale);
  return db.select({
    id: categories.id, slug: categories.slug, parentId: categories.parentId,
    name: categoryLocalizations.name, sortOrder: categories.sortOrder
  }).from(categories).leftJoin(categoryLocalizations, and(
    eq(categoryLocalizations.categoryId, categories.id),
    eq(categoryLocalizations.locale, locale)
  )).where(eq(categories.status, "active"))
    .orderBy(asc(categories.sortOrder), asc(categories.slug)).limit(200);
}

export async function getMarketplaceApp(db: Database, input: { developerId: string; appId: string; actorCanonicalUserId: string }) {
  await requireOrganizationRole(db, input.developerId, input.actorCanonicalUserId, ["owner", "admin", "release_manager", "analyst", "support_readonly"]);
  const [app] = await db.select({
    id: apps.id, developerId: apps.developerId, slug: apps.slug, appType: apps.appType,
    status: apps.status, slugLockedAt: apps.slugLockedAt, createdAt: apps.createdAt, updatedAt: apps.updatedAt
  }).from(apps).where(and(eq(apps.id, input.appId), eq(apps.developerId, input.developerId))).limit(1);
  if (!app) throw new MarketplaceAppError("NOT_FOUND", "App was not found.");
  const revisions = await db.select().from(appListingRevisions)
    .where(eq(appListingRevisions.appId, input.appId))
    .orderBy(asc(appListingRevisions.contentLocale), desc(appListingRevisions.revisionNumber));
  const revisionIds = revisions.map((revision) => revision.id);
  const [categoryRows, platformRows] = revisionIds.length ? await Promise.all([
    db.select({ revisionId: appListingRevisionCategories.revisionId, id: categories.id, slug: categories.slug })
      .from(appListingRevisionCategories).innerJoin(categories, eq(appListingRevisionCategories.categoryId, categories.id))
      .where(inArray(appListingRevisionCategories.revisionId, revisionIds)),
    db.select({
      revisionId: appListingPlatformTargets.revisionId, platform: appListingPlatformTargets.platform,
      architecture: appListingPlatformTargets.architecture, minimumOsVersion: appListingPlatformTargets.minimumOsVersion,
      maximumOsVersion: appListingPlatformTargets.maximumOsVersion, deviceFamilies: appListingPlatformTargets.deviceFamilies,
      availabilityStatus: appListingPlatformTargets.availabilityStatus, regionAllowlist: appListingPlatformTargets.regionAllowlist
    }).from(appListingPlatformTargets).where(inArray(appListingPlatformTargets.revisionId, revisionIds))
  ]) : [[], []];
  const localizations = revisions.map((revision) => ({
    id: revision.id, revisionNumber: revision.revisionNumber, locale: revision.contentLocale,
    name: revision.name, tagline: revision.tagline, description: revision.description,
    websiteUrl: revision.websiteUrl, privacyPolicyUrl: revision.privacyPolicyUrl,
    supportUrl: revision.supportUrl, contentRating: revision.contentRating,
    privacyDisclosure: revision.privacyDisclosure, rightsConfirmed: revision.rightsConfirmed, status: revision.status,
    categories: categoryRows.filter((row) => row.revisionId === revision.id).map(({ id, slug }) => ({ id, slug })),
    platforms: platformRows.filter((row) => row.revisionId === revision.id).map((row) => row.platform),
    platformTargets: platformRows.filter((row) => row.revisionId === revision.id).map((row) => ({
      platform: row.platform, architecture: row.architecture, minimumOsVersion: row.minimumOsVersion,
      maximumOsVersion: row.maximumOsVersion, deviceFamilies: row.deviceFamilies,
      availabilityStatus: row.availabilityStatus, regionAllowlist: row.regionAllowlist ?? []
    }))
  }));
  return { ...app, localizations };
}

export async function updateMarketplaceAppDraft(db: Database, input: {
  developerId: string; appId: string; actorCanonicalUserId: string;
  locale: string; listing: Omit<AppLocalizationInput, "locale">;
  categoryIds?: string[]; platforms?: AppPlatform[]; platformTargets?: CanonicalPlatformCompatibility[]; slug?: string; now?: Date;
}) {
  const now = input.now ?? new Date();
  const locale = normalizeLocale(input.locale);
  const listing = normalizeLocalization({ locale, ...input.listing });
  const categoryIds = input.categoryIds;
  if (input.platforms) validatePlatforms(input.platforms);
  const nextSlug = input.slug === undefined ? undefined : normalizeSlug(input.slug);

  return db.transaction(async (tx) => {
    const [organization] = await tx.select({ id: developers.id, status: developers.status }).from(developers)
      .where(eq(developers.id, input.developerId)).for("update").limit(1);
    if (!organization || organization.status === "suspended" || organization.status === "closed") {
      throw new MarketplaceAppError("NOT_FOUND", "Developer organization was not found.");
    }
    await requireOrganizationRole(tx, input.developerId, input.actorCanonicalUserId, ["owner", "admin", "release_manager"]);
    if (categoryIds) await validateActiveCategories(tx, categoryIds);
    const [app] = await tx.select().from(apps).where(and(
      eq(apps.id, input.appId), eq(apps.developerId, input.developerId)
    )).for("update").limit(1);
    if (!app) throw new MarketplaceAppError("NOT_FOUND", "App was not found.");
    if (app.status !== "draft") throw new MarketplaceAppError("CONFLICT", "Only draft apps can be edited in this workflow.");
    if (nextSlug && app.slugLockedAt) throw new MarketplaceAppError("CONFLICT", "The app slug is locked after first publication.");

    const [revision] = await tx.select().from(appListingRevisions).where(and(
      eq(appListingRevisions.appId, input.appId),
      eq(appListingRevisions.contentLocale, locale),
      eq(appListingRevisions.status, "draft")
    )).orderBy(desc(appListingRevisions.revisionNumber)).for("update").limit(1);
    if (!revision) {
      const [latest] = await tx.select({ status: appListingRevisions.status }).from(appListingRevisions)
        .where(and(eq(appListingRevisions.appId, input.appId), eq(appListingRevisions.contentLocale, locale)))
        .orderBy(desc(appListingRevisions.revisionNumber)).limit(1);
      if (latest && latest.status !== "draft") {
        throw new MarketplaceAppError("CONFLICT", "A submitted listing revision is immutable and cannot be edited.");
      }
      throw new MarketplaceAppError("NOT_FOUND", "An editable draft for this locale was not found.");
    }
    const [existingCategories, existingPlatforms] = await Promise.all([
      tx.select({ categoryId: appListingRevisionCategories.categoryId }).from(appListingRevisionCategories)
        .where(eq(appListingRevisionCategories.revisionId, revision.id)),
      tx.select({ platform: appListingPlatformTargets.platform }).from(appListingPlatformTargets)
        .where(eq(appListingPlatformTargets.revisionId, revision.id))
    ]);
    const metadata = {
      ...listing,
      categoryIds: [...(categoryIds ?? existingCategories.map((row) => row.categoryId))].sort(),
      platforms: [...(input.platformTargets?.map((target) => target.platform) ?? input.platforms ?? existingPlatforms.map((row) => row.platform as AppPlatform))].sort()
    };
    await tx.update(appListingRevisions).set({
      name: listing.name, tagline: listing.tagline, description: listing.description,
      websiteUrl: listing.websiteUrl, privacyPolicyUrl: listing.privacyPolicyUrl,
      supportUrl: listing.supportUrl,
      ...(listing.contentRating !== undefined ? { contentRating: listing.contentRating } : {}),
      ...(listing.privacyDisclosure !== undefined ? { privacyDisclosure: listing.privacyDisclosure } : {}),
      ...(listing.rightsConfirmed !== undefined ? { rightsConfirmed: listing.rightsConfirmed } : {}),
      metadataChecksum: await checksum(metadata), updatedAt: now
    }).where(eq(appListingRevisions.id, revision.id));

    if (categoryIds) {
      await tx.delete(appListingRevisionCategories).where(eq(appListingRevisionCategories.revisionId, revision.id));
      if (categoryIds.length) await tx.insert(appListingRevisionCategories).values(categoryIds.map((categoryId) => ({ revisionId: revision.id, categoryId })));
    }
    if (input.platforms || input.platformTargets) {
      const nextTargets = input.platformTargets ?? (input.platforms ?? []).map((platform) => ({
        platform, architecture: "universal" as const, minimumOsVersion: null, maximumOsVersion: null,
        deviceFamilies: [], availabilityStatus: "available" as const, regionAllowlist: []
      }));
      const parsedTargets = nextTargets.map((target) => {
        const parsed = platformCompatibilitySchema.safeParse(target);
        if (!parsed.success) invalid("One or more platform compatibility targets are invalid.");
        return parsed.data;
      });
      await tx.delete(appListingPlatformTargets).where(eq(appListingPlatformTargets.revisionId, revision.id));
      await tx.insert(appListingPlatformTargets).values(parsedTargets.map((target) => ({
        id: createUuidV7(now.getTime()), revisionId: revision.id, platform: target.platform,
        architecture: target.architecture, minimumOsVersion: target.minimumOsVersion,
        maximumOsVersion: target.maximumOsVersion ?? null, availabilityStatus: target.availabilityStatus,
        regionAllowlist: target.regionAllowlist, deviceFamilies: target.deviceFamilies
      })));
    }
    if (nextSlug && nextSlug !== app.slug) {
      await tx.update(apps).set({ slug: nextSlug, aggregateVersion: app.aggregateVersion + 1, updatedAt: now })
        .where(eq(apps.id, input.appId));
    } else {
      await tx.update(apps).set({ aggregateVersion: app.aggregateVersion + 1, updatedAt: now })
        .where(eq(apps.id, input.appId));
    }
    await tx.insert(auditEvents).values(audit({
      actorId: input.actorCanonicalUserId, action: "app.draft.updated",
      targetType: "app", targetId: input.appId, now,
      metadata: { locale, changedCategories: Boolean(categoryIds), changedPlatforms: Boolean(input.platforms), slugChanged: Boolean(nextSlug && nextSlug !== app.slug) }
    }));
    return { appId: input.appId, revisionId: revision.id, locale, updatedAt: now };
  }).catch(translateAppDatabaseError);
}
