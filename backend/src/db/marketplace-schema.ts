import { sql } from "drizzle-orm";
import {
  AnyPgColumn,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar
} from "drizzle-orm/pg-core";
import { canonicalUsers, staffPrincipals } from "./schema.js";

/**
 * Globe Play transactional source-of-truth schema.
 *
 * Public anonymous reads must use marketplace public projections in the
 * separate marketplace-api Worker. These tables are never the public read path.
 * IDs are supplied by the application as UUIDv7; no database UUID extension
 * or provider-local Better Auth identifier is used here.
 */
const marketplace = pgSchema("marketplace");

export const developers = marketplace.table("developers", {
  id: uuid("id").primaryKey(),
  slug: varchar("slug", { length: 100 }).notNull(),
  displayName: varchar("display_name", { length: 120 }).notNull(),
  description: text("description"),
  websiteUrl: text("website_url"),
  supportEmail: varchar("support_email", { length: 320 }),
  verificationStatus: varchar("verification_status", { length: 24 }).notNull().default("unverified"),
  status: varchar("status", { length: 24 }).notNull().default("pending"),
  createdByCanonicalUserId: uuid("created_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  aggregateVersion: bigint("aggregate_version", { mode: "number" }).notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("developers_slug_uidx").on(t.slug),
  index("developers_status_created_idx").on(t.status, t.createdAt),
  check("developers_verification_status_check", sql.raw("verification_status IN ('unverified','pending','verified','rejected','suspended','expired')")),
  check("developers_status_check", sql.raw("status IN ('pending','active','suspended','closed')")),
  check("developers_aggregate_version_check", sql.raw("aggregate_version > 0"))
]);

export const developerMemberships = marketplace.table("developer_memberships", {
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  canonicalUserId: uuid("canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  role: varchar("role", { length: 24 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("invited"),
  createdByCanonicalUserId: uuid("created_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.developerId, t.canonicalUserId], name: "developer_memberships_pk" }),
  uniqueIndex("developer_memberships_one_active_owner_uidx").on(t.developerId).where(sql.raw("role = 'owner' AND status = 'active'")),
  index("developer_memberships_user_status_idx").on(t.canonicalUserId, t.status),
  check("developer_memberships_role_check", sql.raw("role IN ('owner','admin','release_manager','analyst','support_readonly')")),
  check("developer_memberships_status_check", sql.raw("status IN ('invited','active','suspended','revoked')"))
]);

export const developerInvitations = marketplace.table("developer_invitations", {
  id: uuid("id").primaryKey(),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  normalizedEmail: varchar("normalized_email", { length: 320 }).notNull(),
  role: varchar("role", { length: 24 }).notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  invitedByCanonicalUserId: uuid("invited_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  acceptedByCanonicalUserId: uuid("accepted_by_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("developer_invitations_token_hash_uidx").on(t.tokenHash),
  uniqueIndex("developer_invitations_one_pending_owner_transfer_uidx").on(t.developerId)
    .where(sql.raw("role = 'owner' AND accepted_at IS NULL AND revoked_at IS NULL")),
  index("developer_invitations_developer_created_idx").on(t.developerId, t.createdAt),
  index("developer_invitations_email_created_idx").on(t.normalizedEmail, t.createdAt),
  check("developer_invitations_email_normalized_check", sql.raw("normalized_email = lower(btrim(normalized_email))")),
  check("developer_invitations_token_hash_check", sql.raw("length(token_hash) = 64 AND token_hash ~ '^[a-f0-9]{64}$'")),
  check("developer_invitations_role_check", sql.raw("role IN ('owner','admin','release_manager','analyst','support_readonly')")),
  check("developer_invitations_expiry_check", sql.raw("expires_at > created_at")),
  check("developer_invitations_acceptance_check", sql.raw("(accepted_at IS NULL AND accepted_by_canonical_user_id IS NULL) OR (accepted_at IS NOT NULL AND accepted_by_canonical_user_id IS NOT NULL)"))
]);

export const categories = marketplace.table("categories", {
  id: uuid("id").primaryKey(),
  slug: varchar("slug", { length: 80 }).notNull(),
  parentId: uuid("parent_id").references((): AnyPgColumn => categories.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("categories_slug_uidx").on(t.slug),
  index("categories_parent_status_order_idx").on(t.parentId, t.status, t.sortOrder),
  check("categories_status_check", sql.raw("status IN ('active','hidden','retired')")),
  check("categories_not_self_parent_check", sql.raw("parent_id IS NULL OR parent_id <> id"))
]);

export const categoryLocalizations = marketplace.table("category_localizations", {
  categoryId: uuid("category_id").notNull().references(() => categories.id, { onDelete: "restrict" }),
  locale: varchar("locale", { length: 35 }).notNull(),
  name: varchar("name", { length: 100 }).notNull(),
  description: varchar("description", { length: 500 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.categoryId, t.locale], name: "category_localizations_pk" }),
  check("category_localizations_locale_check", sql.raw("locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'"))
]);

export const apps = marketplace.table("apps", {
  id: uuid("id").primaryKey(),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  slug: varchar("slug", { length: 140 }).notNull(),
  appType: varchar("app_type", { length: 16 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  slugLockedAt: timestamp("slug_locked_at", { withTimezone: true }),
  aggregateVersion: bigint("aggregate_version", { mode: "number" }).notNull().default(1),
  takedownReportId: uuid("takedown_report_id"),
  createdByCanonicalUserId: uuid("created_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp("published_at", { withTimezone: true })
}, (t) => [
  uniqueIndex("apps_slug_uidx").on(t.slug),
  index("apps_developer_status_created_idx").on(t.developerId, t.status, t.createdAt),
  index("apps_status_published_idx").on(t.status, t.publishedAt),
  check("apps_type_check", sql.raw("app_type IN ('app','game')")),
  check("apps_status_check", sql.raw("status IN ('draft','published','suspended','archived')")),
  check("apps_aggregate_version_check", sql.raw("aggregate_version > 0")),
  check("apps_slug_locked_check", sql.raw("slug_locked_at IS NULL OR published_at IS NOT NULL")),
  check("apps_published_state_check", sql.raw("status <> 'published' OR (slug_locked_at IS NOT NULL AND published_at IS NOT NULL)"))
]);

export const appListingRevisions = marketplace.table("app_listing_revisions", {
  id: uuid("id").primaryKey(),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  revisionNumber: integer("revision_number").notNull(),
  contentLocale: varchar("content_locale", { length: 35 }).notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  tagline: varchar("tagline", { length: 240 }),
  description: text("description").notNull(),
  websiteUrl: text("website_url"),
  privacyPolicyUrl: text("privacy_policy_url"),
  supportUrl: text("support_url"),
  contentRating: varchar("content_rating", { length: 32 }),
  privacyDisclosure: jsonb("privacy_disclosure").$type<Record<string, unknown>>().notNull().default({}),
  rightsConfirmed: boolean("rights_confirmed").notNull().default(false),
  metadataChecksum: varchar("metadata_checksum", { length: 64 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  submittedByCanonicalUserId: uuid("submitted_by_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  reviewedByCanonicalUserId: uuid("reviewed_by_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  reviewedByStaffPrincipalId: uuid("reviewed_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  decisionCode: varchar("decision_code", { length: 40 }),
  decisionNote: text("decision_note"),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_listing_revisions_app_locale_revision_uidx").on(t.appId, t.contentLocale, t.revisionNumber),
  uniqueIndex("app_listing_revisions_one_published_locale_uidx").on(t.appId, t.contentLocale).where(sql.raw("status = 'published'")),
  uniqueIndex("app_listing_revisions_one_draft_locale_uidx").on(t.appId, t.contentLocale).where(sql.raw("status = 'draft'")),
  index("app_listing_revisions_app_locale_status_idx").on(t.appId, t.contentLocale, t.status),
  check("app_listing_revisions_number_check", sql.raw("revision_number > 0")),
  check("app_listing_revisions_status_check", sql.raw("status IN ('draft','submitted','in_review','approved','published','rejected','superseded')")),
  check("app_listing_revisions_checksum_check", sql.raw("metadata_checksum ~ '^[a-f0-9]{64}$'")),
  check("app_listing_revisions_locale_check", sql.raw("content_locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'")),
  check("app_listing_revisions_staff_decision_identity_check", sql.raw("status NOT IN ('approved','rejected') OR (reviewed_by_staff_principal_id IS NOT NULL AND reviewed_by_canonical_user_id IS NULL)")),
]);

export const appListingRevisionCategories = marketplace.table("app_listing_revision_categories", {
  revisionId: uuid("revision_id").notNull().references(() => appListingRevisions.id, { onDelete: "restrict" }),
  categoryId: uuid("category_id").notNull().references(() => categories.id, { onDelete: "restrict" })
}, (t) => [
  primaryKey({ columns: [t.revisionId, t.categoryId], name: "app_listing_revision_categories_pk" }),
  index("app_listing_revision_categories_category_idx").on(t.categoryId)
]);

export const listingMediaObjectVersions = marketplace.table("listing_media_object_versions", {
  id: uuid("id").primaryKey(),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  uploadedByCanonicalUserId: uuid("uploaded_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  storageProvider: varchar("storage_provider", { length: 16 }).notNull().default("r2"),
  bucketName: varchar("bucket_name", { length: 128 }).notNull(),
  objectKey: text("object_key").notNull(),
  objectVersionToken: varchar("object_version_token", { length: 255 }),
  declaredMime: varchar("declared_mime", { length: 120 }).notNull(),
  detectedMime: varchar("detected_mime", { length: 120 }),
  expectedSizeBytes: bigint("expected_size_bytes", { mode: "number" }).notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }),
  objectEtag: varchar("object_etag", { length: 255 }),
  sha256: varchar("sha256", { length: 64 }),
  status: varchar("status", { length: 24 }).notNull().default("uploading"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  verifiedAt: timestamp("verified_at", { withTimezone: true })
}, (t) => [
  uniqueIndex("listing_media_object_versions_bucket_key_uidx").on(t.bucketName, t.objectKey),
  uniqueIndex("listing_media_object_versions_id_developer_uidx").on(t.id, t.developerId),
  uniqueIndex("listing_media_object_versions_id_tenant_uploader_uidx").on(t.id, t.developerId, t.uploadedByCanonicalUserId),
  index("listing_media_object_versions_developer_status_idx").on(t.developerId, t.status, t.createdAt),
  check("listing_media_object_versions_provider_check", sql.raw("storage_provider = 'r2'")),
  check("listing_media_object_versions_bucket_check", sql.raw("length(btrim(bucket_name)) BETWEEN 3 AND 128")),
  check("listing_media_object_versions_key_check", sql.raw("object_key LIKE 'quarantine/listing-media/%'")),
  check("listing_media_object_versions_mime_check", sql.raw("declared_mime IN ('image/jpeg','image/png','image/webp','image/avif','video/mp4','video/webm')")),
  check("listing_media_object_versions_detected_mime_check", sql.raw("detected_mime IS NULL OR detected_mime IN ('image/jpeg','image/png','image/webp','image/avif','video/mp4','video/webm')")),
  check("listing_media_object_versions_size_check", sql.raw("expected_size_bytes BETWEEN 1 AND 524288000 AND (size_bytes IS NULL OR size_bytes = expected_size_bytes)")),
  check("listing_media_object_versions_hash_check", sql.raw("sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'")),
  check("listing_media_object_versions_status_check", sql.raw("status IN ('uploading','quarantined','clean','rejected','aborted','expired','deleted')")),
  check("listing_media_object_versions_verified_check", sql.raw("(status = 'clean' AND size_bytes = expected_size_bytes AND object_etag IS NOT NULL AND detected_mime IS NOT NULL AND sha256 IS NOT NULL AND verified_at IS NOT NULL) OR (status <> 'clean' AND verified_at IS NULL)"))
]);

export const listingMediaUploadSessions = marketplace.table("listing_media_upload_sessions", {
  id: uuid("id").primaryKey(),
  objectVersionId: uuid("object_version_id").notNull(),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  uploadedByCanonicalUserId: uuid("uploaded_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  r2UploadId: text("r2_upload_id"),
  expectedSizeBytes: bigint("expected_size_bytes", { mode: "number" }).notNull(),
  partSizeBytes: integer("part_size_bytes").notNull().default(8388608),
  expectedPartCount: integer("expected_part_count").notNull(),
  status: varchar("status", { length: 24 }).notNull().default("uploading"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("listing_media_upload_sessions_object_version_id_uidx").on(t.objectVersionId),
  uniqueIndex("listing_media_upload_sessions_idempotency_uidx").on(t.developerId, t.uploadedByCanonicalUserId, t.idempotencyKey),
  index("listing_media_upload_sessions_expiry_idx").on(t.status, t.expiresAt),
  foreignKey({
    columns: [t.objectVersionId, t.developerId, t.uploadedByCanonicalUserId],
    foreignColumns: [listingMediaObjectVersions.id, listingMediaObjectVersions.developerId, listingMediaObjectVersions.uploadedByCanonicalUserId],
    name: "listing_media_upload_sessions_object_tenant_uploader_fk"
  }).onDelete("restrict"),
  check("listing_media_upload_sessions_key_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("listing_media_upload_sessions_r2_upload_id_check", sql.raw("r2_upload_id IS NOT NULL AND length(btrim(r2_upload_id)) > 0")),
  check("listing_media_upload_sessions_size_check", sql.raw("expected_size_bytes BETWEEN 1 AND 524288000")),
  check("listing_media_upload_sessions_parts_check", sql.raw("part_size_bytes = 8388608 AND expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer AND expected_part_count BETWEEN 1 AND 64")),
  check("listing_media_upload_sessions_status_check", sql.raw("status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')")),
  check("listing_media_upload_sessions_completion_check", sql.raw("(status = 'uploaded_quarantined' AND completed_at IS NOT NULL) OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)"))
]);

export const listingMediaUploadParts = marketplace.table("listing_media_upload_parts", {
  uploadSessionId: uuid("upload_session_id").notNull().references(() => listingMediaUploadSessions.id, { onDelete: "restrict" }),
  partNumber: integer("part_number").notNull(),
  uploadedByCanonicalUserId: uuid("uploaded_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  etag: varchar("etag", { length: 255 }).notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.uploadSessionId, t.partNumber], name: "listing_media_upload_parts_pk" }),
  check("listing_media_upload_parts_number_check", sql.raw("part_number BETWEEN 1 AND 64")),
  check("listing_media_upload_parts_etag_check", sql.raw("length(btrim(etag)) BETWEEN 1 AND 255")),
  check("listing_media_upload_parts_size_check", sql.raw("size_bytes BETWEEN 1 AND 8388608"))
]);

export const appListingRevisionMedia = marketplace.table("app_listing_revision_media", {
  id: uuid("id").primaryKey(),
  revisionId: uuid("revision_id").notNull().references(() => appListingRevisions.id, { onDelete: "restrict" }),
  mediaType: varchar("media_type", { length: 24 }).notNull(),
  objectVersionId: uuid("object_version_id").notNull().references(() => listingMediaObjectVersions.id, { onDelete: "restrict" }),
  altText: varchar("alt_text", { length: 240 }).notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_listing_revision_media_id_object_uidx").on(t.id, t.objectVersionId),
  index("app_listing_revision_media_order_idx").on(t.revisionId, t.sortOrder),
  check("app_listing_revision_media_type_check", sql.raw("media_type IN ('icon','screenshot','video','banner')")),
  check("app_listing_revision_media_order_check", sql.raw("sort_order >= 0"))
]);


export const listingMediaScanEvidence = marketplace.table("listing_media_scan_evidence", {
  id: uuid("id").primaryKey(),
  objectVersionId: uuid("object_version_id").notNull().references(() => listingMediaObjectVersions.id, { onDelete: "restrict" }),
  scannerPrincipal: varchar("scanner_principal", { length: 128 }).notNull(),
  scannerVersion: varchar("scanner_version", { length: 100 }).notNull(),
  policyVersion: varchar("policy_version", { length: 100 }).notNull(),
  scanStatus: varchar("scan_status", { length: 24 }).notNull(),
  detectedMime: varchar("detected_mime", { length: 120 }).notNull(),
  objectSha256: varchar("object_sha256", { length: 64 }).notNull(),
  evidenceSha256: varchar("evidence_sha256", { length: 64 }).notNull(),
  scannedAt: timestamp("scanned_at", { withTimezone: true }).notNull(),
  validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("listing_media_scan_evidence_receipt_uidx").on(t.objectVersionId, t.objectSha256, t.scannerPrincipal, t.scannerVersion, t.policyVersion, t.scannedAt),
  index("listing_media_scan_evidence_media_latest_idx").on(t.objectVersionId, t.scannedAt),
  check("listing_media_scan_evidence_scanner_check", sql.raw("length(btrim(scanner_principal)) BETWEEN 1 AND 128")),
  check("listing_media_scan_evidence_scanner_version_check", sql.raw("length(btrim(scanner_version)) BETWEEN 1 AND 100")),
  check("listing_media_scan_evidence_policy_version_check", sql.raw("length(btrim(policy_version)) BETWEEN 1 AND 100")),
  check("listing_media_scan_evidence_status_check", sql.raw("scan_status IN ('clean','rejected')")),
  check("listing_media_scan_evidence_digest_check", sql.raw("object_sha256 ~ '^[a-f0-9]{64}$' AND evidence_sha256 ~ '^[a-f0-9]{64}$'")),
  check("listing_media_scan_evidence_time_check", sql.raw("valid_until IS NULL OR valid_until > scanned_at"))
]);

export const appListingPlatformTargets = marketplace.table("app_listing_platform_targets", {
  id: uuid("id").primaryKey(),
  revisionId: uuid("revision_id").notNull().references(() => appListingRevisions.id, { onDelete: "restrict" }),
  platform: varchar("platform", { length: 24 }).notNull(),
  architecture: varchar("architecture", { length: 64 }).notNull().default("universal"),
  minimumOsVersion: varchar("minimum_os_version", { length: 64 }),
  maximumOsVersion: varchar("maximum_os_version", { length: 64 }),
  availabilityStatus: varchar("availability_status", { length: 24 }).notNull().default("available"),
  regionAllowlist: jsonb("region_allowlist").$type<string[] | null>(),
  deviceFamilies: jsonb("device_families").$type<string[]>().notNull().default([])
}, (t) => [
  uniqueIndex("app_listing_platform_targets_revision_platform_arch_uidx").on(t.revisionId, t.platform, t.architecture),
  check("app_listing_platform_targets_platform_check", sql.raw("platform IN ('android','ios','web','windows','macos','linux')")),
  check("app_listing_platform_targets_availability_check", sql.raw("availability_status IN ('available','planned','unavailable','region_limited')"))
]);

export const appVersions = marketplace.table("app_versions", {
  id: uuid("id").primaryKey(),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  platform: varchar("platform", { length: 24 }).notNull(),
  versionName: varchar("version_name", { length: 80 }).notNull(),
  versionCode: varchar("version_code", { length: 80 }),
  packageIdentifier: varchar("package_identifier", { length: 255 }),
  releaseNotes: text("release_notes"),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  createdByCanonicalUserId: uuid("created_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_versions_app_platform_name_uidx").on(t.appId, t.platform, t.versionName),
  uniqueIndex("app_versions_app_platform_code_uidx").on(t.appId, t.platform, t.versionCode).where(sql.raw("version_code IS NOT NULL")),
  index("app_versions_app_platform_status_idx").on(t.appId, t.platform, t.status),
  check("app_versions_platform_check", sql.raw("platform IN ('android','ios','web','windows','macos','linux')")),
  check("app_versions_status_check", sql.raw("status IN ('draft','submitted','scanning','approved','rejected','withdrawn')"))
]);

export const storageObjectVersions = marketplace.table("storage_object_versions", {
  id: uuid("id").primaryKey(),
  storageProvider: varchar("storage_provider", { length: 16 }).notNull().default("r2"),
  bucketName: varchar("bucket_name", { length: 128 }).notNull(),
  objectKey: text("object_key").notNull(),
  expectedSizeBytes: bigint("expected_size_bytes", { mode: "number" }).notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }),
  contentType: varchar("content_type", { length: 120 }).notNull(),
  objectEtag: varchar("object_etag", { length: 255 }),
  sha256: varchar("sha256", { length: 64 }),
  status: varchar("status", { length: 24 }).notNull().default("uploading"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  verifiedAt: timestamp("verified_at", { withTimezone: true })
}, (t) => [
  uniqueIndex("storage_object_versions_bucket_key_uidx").on(t.bucketName, t.objectKey),
  index("storage_object_versions_status_idx").on(t.status, t.createdAt),
  check("storage_object_versions_provider_check", sql.raw("storage_provider = 'r2'")),
  check("storage_object_versions_bucket_check", sql.raw("length(btrim(bucket_name)) BETWEEN 3 AND 128")),
  check("storage_object_versions_key_check", sql.raw("object_key LIKE 'quarantine/%' OR object_key LIKE 'approved/%'")),
  check("storage_object_versions_expected_size_check", sql.raw("expected_size_bytes BETWEEN 1 AND 2147483648")),
  check("storage_object_versions_size_check", sql.raw("size_bytes IS NULL OR size_bytes = expected_size_bytes")),
  check("storage_object_versions_content_type_check", sql.raw("content_type = 'application/vnd.android.package-archive'")),
  check("storage_object_versions_etag_check", sql.raw("object_etag IS NULL OR length(btrim(object_etag)) BETWEEN 1 AND 255")),
  check("storage_object_versions_sha_check", sql.raw("sha256 IS NULL OR (length(sha256) = 64 AND sha256 !~ '[^a-f0-9]')")),
  check("storage_object_versions_status_check", sql.raw("status IN ('uploading','quarantined','approved','rejected','aborted','expired','deleted')")),
  check("storage_object_versions_verified_check", sql.raw("(status = 'approved' AND size_bytes = expected_size_bytes AND object_etag IS NOT NULL AND sha256 IS NOT NULL AND verified_at IS NOT NULL) OR (status <> 'approved' AND verified_at IS NULL)"))
]);

export const appArtifactUploadSessions = marketplace.table("app_artifact_upload_sessions", {
  id: uuid("id").primaryKey(),
  appVersionId: uuid("app_version_id").notNull().references(() => appVersions.id, { onDelete: "restrict" }),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  uploadedByCanonicalUserId: uuid("uploaded_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  objectKey: text("object_key").notNull(),
  r2UploadId: text("r2_upload_id").notNull(),
  storageObjectVersionId: uuid("storage_object_version_id").notNull().references(() => storageObjectVersions.id, { onDelete: "restrict" }),
  originalFileName: varchar("original_file_name", { length: 255 }).notNull(),
  declaredMime: varchar("declared_mime", { length: 120 }).notNull(),
  expectedSizeBytes: bigint("expected_size_bytes", { mode: "number" }).notNull(),
  claimedSha256: varchar("claimed_sha256", { length: 64 }),
  partSizeBytes: integer("part_size_bytes").notNull(),
  expectedPartCount: integer("expected_part_count").notNull(),
  status: varchar("status", { length: 24 }).notNull().default("uploading"),
  objectEtag: varchar("object_etag", { length: 255 }),
  uploadedSizeBytes: bigint("uploaded_size_bytes", { mode: "number" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_artifact_upload_sessions_object_key_uidx").on(t.objectKey),
  uniqueIndex("app_artifact_upload_sessions_idempotency_uidx").on(t.developerId, t.appVersionId, t.uploadedByCanonicalUserId, t.idempotencyKey),
  uniqueIndex("app_artifact_upload_sessions_object_version_uidx").on(t.storageObjectVersionId),
  index("app_artifact_upload_sessions_version_status_idx").on(t.appVersionId, t.status, t.createdAt),
  index("app_artifact_upload_sessions_uploader_status_idx").on(t.uploadedByCanonicalUserId, t.status, t.expiresAt),
  check("app_artifact_upload_sessions_mime_check", sql.raw("declared_mime = 'application/vnd.android.package-archive'")),
  check("app_artifact_upload_sessions_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("app_artifact_upload_sessions_object_key_check", sql.raw("object_key LIKE 'quarantine/%'")),
  check("app_artifact_upload_sessions_size_check", sql.raw("expected_size_bytes BETWEEN 1 AND 2147483648")),
  check("app_artifact_upload_sessions_hash_check", sql.raw("claimed_sha256 IS NULL OR (length(claimed_sha256) = 64 AND claimed_sha256 !~ '[^a-f0-9]')")),
  check("app_artifact_upload_sessions_part_size_check", sql.raw("part_size_bytes = 8388608")),
  check("app_artifact_upload_sessions_part_count_check", sql.raw("expected_part_count = ceil(expected_size_bytes::numeric / part_size_bytes)::integer AND expected_part_count BETWEEN 1 AND 256")),
  check("app_artifact_upload_sessions_status_check", sql.raw("status IN ('uploading','uploaded_quarantined','aborted','expired','rejected')")),
  check("app_artifact_upload_sessions_completion_check", sql.raw("(status = 'uploaded_quarantined' AND object_etag IS NOT NULL AND uploaded_size_bytes = expected_size_bytes AND completed_at IS NOT NULL) OR (status <> 'uploaded_quarantined' AND completed_at IS NULL)"))
]);


export const appArtifactUploadParts = marketplace.table("app_artifact_upload_parts", {
  uploadSessionId: uuid("upload_session_id").notNull().references(() => appArtifactUploadSessions.id, { onDelete: "restrict" }),
  partNumber: integer("part_number").notNull(),
  uploadedByCanonicalUserId: uuid("uploaded_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  etag: varchar("etag", { length: 255 }).notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.uploadSessionId, t.partNumber], name: "app_artifact_upload_parts_pk" }),
  index("app_artifact_upload_parts_uploader_idx").on(t.uploadedByCanonicalUserId, t.createdAt),
  check("app_artifact_upload_parts_number_check", sql.raw("part_number BETWEEN 1 AND 256")),
  check("app_artifact_upload_parts_etag_check", sql.raw("length(btrim(etag)) BETWEEN 1 AND 255")),
  check("app_artifact_upload_parts_size_check", sql.raw("size_bytes BETWEEN 1 AND 8388608"))
]);


export const appArtifactScanRuns = marketplace.table("app_artifact_scan_runs", {
  id: uuid("id").primaryKey(),
  uploadSessionId: uuid("upload_session_id").notNull().references(() => appArtifactUploadSessions.id, { onDelete: "restrict" }),
  appVersionId: uuid("app_version_id").notNull().references(() => appVersions.id, { onDelete: "restrict" }),
  quarantineStorageObjectVersionId: uuid("quarantine_storage_object_version_id").notNull().references(() => storageObjectVersions.id, { onDelete: "restrict" }),
  objectEtag: varchar("object_etag", { length: 255 }).notNull(),
  scannerEngine: varchar("scanner_engine", { length: 32 }).notNull(),
  scannerVersion: varchar("scanner_version", { length: 64 }).notNull(),
  signatureDatabaseVersion: varchar("signature_database_version", { length: 64 }).notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  verdict: varchar("verdict", { length: 16 }).notNull(),
  packageIdentifier: varchar("package_identifier", { length: 255 }),
  versionName: varchar("version_name", { length: 80 }),
  versionCode: varchar("version_code", { length: 80 }),
  signerFingerprint: varchar("signer_fingerprint", { length: 64 }),
  findings: jsonb("findings").notNull().default(sql.raw("'[]'::jsonb")),
  scanDurationMs: integer("scan_duration_ms").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_artifact_scan_runs_idempotency_uidx").on(t.uploadSessionId, t.objectEtag, t.scannerEngine, t.scannerVersion, t.signatureDatabaseVersion),
  index("app_artifact_scan_runs_verdict_idx").on(t.verdict, t.completedAt),
  index("app_artifact_scan_runs_manual_review_idx").on(t.createdAt).where(sql.raw("verdict = 'suspicious'")),
  check("app_artifact_scan_runs_sha_check", sql.raw("length(sha256) = 64 AND sha256 !~ '[^a-f0-9]'")),
  check("app_artifact_scan_runs_verdict_check", sql.raw("verdict IN ('pending','clean','suspicious','malicious','error','informational')")),
  check("app_artifact_scan_runs_duration_check", sql.raw("scan_duration_ms >= 0"))
]);

export const appArtifactScanProviderJobs = marketplace.table("app_artifact_scan_provider_jobs", {
  id: uuid("id").primaryKey(),
  scanRunId: uuid("scan_run_id").notNull().references(() => appArtifactScanRuns.id, { onDelete: "restrict" }),
  providerId: varchar("provider_id", { length: 64 }).notNull(),
  providerJobId: varchar("provider_job_id", { length: 200 }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  status: varchar("status", { length: 24 }).notNull().default("queued"),
  verdict: varchar("verdict", { length: 16 }).notNull().default("pending"),
  attemptCount: integer("attempt_count").notNull().default(0),
  estimatedCostMicrounits: bigint("estimated_cost_microunits", { mode: "number" }),
  actualCostMicrounits: bigint("actual_cost_microunits", { mode: "number" }),
  costCurrency: varchar("cost_currency", { length: 3 }).notNull().default("USD"),
  costRecordedAt: timestamp("cost_recorded_at", { withTimezone: true }),
  nextPollAt: timestamp("next_poll_at", { withTimezone: true }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  lastErrorCode: varchar("last_error_code", { length: 80 }),
  evidence: jsonb("evidence").notNull().default(sql.raw("'{}'::jsonb")),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_artifact_scan_provider_jobs_idempotency_uidx").on(t.idempotencyKey),
  uniqueIndex("app_artifact_scan_provider_jobs_provider_job_uidx").on(t.providerId, t.providerJobId),
  index("app_artifact_scan_provider_jobs_poll_idx").on(t.status, t.nextPollAt),
  index("app_artifact_scan_provider_jobs_manual_review_idx").on(t.createdAt).where(sql.raw("status = 'manual_review'")),
  check("app_artifact_scan_provider_jobs_status_check", sql.raw("status IN ('queued','submitting','pending','completed','manual_review','failed','expired')")),
  check("app_artifact_scan_provider_jobs_verdict_check", sql.raw("verdict IN ('pending','clean','malicious','suspicious','unsupported','error','informational')")),
  check("app_artifact_scan_provider_jobs_attempts_check", sql.raw("attempt_count BETWEEN 0 AND 12")),
  check("app_artifact_scan_provider_jobs_cost_check", sql.raw("(estimated_cost_microunits IS NULL OR estimated_cost_microunits >= 0) AND (actual_cost_microunits IS NULL OR actual_cost_microunits >= 0)"))
]);

export const appArtifactScanProviderEvidence = marketplace.table("app_artifact_scan_provider_evidence", {
  id: uuid("id").primaryKey(),
  providerJobId: uuid("provider_job_id").notNull().references(() => appArtifactScanProviderJobs.id, { onDelete: "restrict" }),
  evidenceType: varchar("evidence_type", { length: 32 }).notNull(),
  providerApiVersion: varchar("provider_api_version", { length: 64 }).notNull(),
  evidenceSha256: varchar("evidence_sha256", { length: 64 }).notNull(),
  normalizedEvidence: jsonb("normalized_evidence").notNull(),
  rawReportReference: varchar("raw_report_reference", { length: 512 }),
  callbackVerified: boolean("callback_verified").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_artifact_scan_provider_evidence_job_hash_uidx").on(t.providerJobId, t.evidenceSha256),
  index("app_artifact_scan_provider_evidence_created_idx").on(t.providerJobId, t.createdAt),
  check("app_artifact_scan_provider_evidence_type_check", sql.raw("evidence_type IN ('submission','poll_result','callback','provider_error')")),
  check("app_artifact_scan_provider_evidence_sha_check", sql.raw("evidence_sha256 ~ '^[a-f0-9]{64}$'"))
]);

export const appArtifactScanProviderHealth = marketplace.table("app_artifact_scan_provider_health", {
  providerId: varchar("provider_id", { length: 64 }).primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  circuitState: varchar("circuit_state", { length: 16 }).notNull().default("closed"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  openedAt: timestamp("opened_at", { withTimezone: true }),
  openUntil: timestamp("open_until", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastFailureAt: timestamp("last_failure_at", { withTimezone: true }),
  lastErrorCode: varchar("last_error_code", { length: 80 }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  check("app_artifact_scan_provider_health_circuit_check", sql.raw("circuit_state IN ('closed','open','half_open')")),
  check("app_artifact_scan_provider_health_failures_check", sql.raw("consecutive_failures BETWEEN 0 AND 1000")),
  check("app_artifact_scan_provider_health_lease_check", sql.raw("(circuit_state = 'open' AND open_until IS NOT NULL) OR (circuit_state <> 'open' AND open_until IS NULL)"))
]);

export const appArtifacts = marketplace.table("app_artifacts", {
  id: uuid("id").primaryKey(),
  appVersionId: uuid("app_version_id").notNull().references(() => appVersions.id, { onDelete: "restrict" }),
  artifactFormat: varchar("artifact_format", { length: 16 }).notNull(),
  storageObjectVersionId: uuid("storage_object_version_id").notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  detectedMime: varchar("detected_mime", { length: 120 }).notNull(),
  packageIdentifier: varchar("package_identifier", { length: 255 }),
  signerFingerprint: varchar("signer_fingerprint", { length: 255 }),
  provenance: jsonb("provenance").$type<Record<string, unknown>>().notNull().default({}),
  scanStatus: varchar("scan_status", { length: 16 }).notNull().default("pending"),
  approvalStatus: varchar("approval_status", { length: 16 }).notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_artifacts_object_version_uidx").on(t.storageObjectVersionId),
  uniqueIndex("app_artifacts_sha_version_uidx").on(t.appVersionId, t.sha256),
  index("app_artifacts_scan_approval_idx").on(t.scanStatus, t.approvalStatus),
  check("app_artifacts_format_check", sql.raw("artifact_format = 'apk'")),
  check("app_artifacts_sha_check", sql.raw("sha256 ~ '^[a-f0-9]{64}$'")),
  check("app_artifacts_size_check", sql.raw("size_bytes > 0")),
  check("app_artifacts_mime_check", sql.raw("detected_mime = 'application/vnd.android.package-archive'")),
  check("app_artifacts_scan_status_check", sql.raw("scan_status IN ('pending','clean','suspicious','malicious','error')")),
  check("app_artifacts_approval_status_check", sql.raw("approval_status IN ('pending','approved','rejected','revoked')"))
]);

export const distributionSources = marketplace.table("distribution_sources", {
  id: uuid("id").primaryKey(),
  appVersionId: uuid("app_version_id").notNull().references(() => appVersions.id, { onDelete: "restrict" }),
  sourceType: varchar("source_type", { length: 32 }).notNull(),
  sourceUrl: text("source_url"),
  artifactId: uuid("artifact_id").references(() => appArtifacts.id, { onDelete: "restrict" }),
  verificationStatus: varchar("verification_status", { length: 24 }).notNull().default("pending"),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  regionPolicy: jsonb("region_policy").$type<Record<string, unknown>>().notNull().default({}),
  approvedByCanonicalUserId: uuid("approved_by_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("distribution_sources_version_status_idx").on(t.appVersionId, t.status, t.verificationStatus),
  check("distribution_sources_type_check", sql.raw("source_type IN ('official_store_link','verified_publisher_link','globe_hosted_verified')")),
  check("distribution_sources_verification_check", sql.raw("verification_status IN ('pending','verified','rejected','revoked')")),
  check("distribution_sources_status_check", sql.raw("status IN ('pending','active','withdrawn')")),
  check("distribution_sources_url_check", sql.raw("(source_type = 'globe_hosted_verified' AND source_url IS NULL AND artifact_id IS NOT NULL) OR (source_type <> 'globe_hosted_verified' AND source_url IS NOT NULL AND source_url ~ '^https://')")),
  check("distribution_sources_approval_check", sql.raw("status <> 'active' OR (verification_status = 'verified' AND approved_at IS NOT NULL AND approved_by_canonical_user_id IS NOT NULL)"))
]);

export const reviews = marketplace.table("reviews", {
  id: uuid("id").primaryKey(),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  canonicalUserId: uuid("canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  publisherAffiliation: varchar("publisher_affiliation", { length: 24 }).notNull().default("none"),
  publishedRevisionId: uuid("published_revision_id").references((): AnyPgColumn => reviewRevisions.id, { onDelete: "restrict" }),
  pendingRevisionId: uuid("pending_revision_id").references((): AnyPgColumn => reviewRevisions.id, { onDelete: "restrict" }),
  repostAllowedAt: timestamp("repost_allowed_at", { withTimezone: true }),
  aggregateVersion: bigint("aggregate_version", { mode: "number" }).notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp("published_at", { withTimezone: true })
}, (t) => [
  uniqueIndex("reviews_one_unless_repost_allowed_uidx").on(t.appId, t.canonicalUserId).where(sql.raw("repost_allowed_at IS NULL")),
  index("reviews_app_status_created_idx").on(t.appId, t.status, t.createdAt),
  index("reviews_user_created_idx").on(t.canonicalUserId, t.createdAt),
  check("reviews_status_check", sql.raw("status IN ('pending','published','rejected','hidden','removed','withdrawn')")),
  check("reviews_affiliation_check", sql.raw("publisher_affiliation IN ('none','employee','contractor','other')")),
  check("reviews_aggregate_version_check", sql.raw("aggregate_version > 0")),
  check("reviews_published_pointer_check", sql.raw("status <> 'published' OR published_revision_id IS NOT NULL"))
]);

export const reviewRevisions = marketplace.table("review_revisions", {
  id: uuid("id").primaryKey(),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "restrict" }),
  revisionNumber: integer("revision_number").notNull(),
  rating: smallint("rating").notNull(),
  title: varchar("title", { length: 160 }),
  body: text("body").notNull(),
  experienceContext: jsonb("experience_context").$type<Record<string, unknown>>().notNull().default({}),
  changeReason: text("change_reason"),
  createdByCanonicalUserId: uuid("created_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  moderationStatus: varchar("moderation_status", { length: 16 }).notNull().default("pending"),
  reviewedByCanonicalUserId: uuid("reviewed_by_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  reviewedByStaffPrincipalId: uuid("reviewed_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  decisionCode: varchar("decision_code", { length: 40 }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("review_revisions_review_number_uidx").on(t.reviewId, t.revisionNumber),
  uniqueIndex("review_revisions_review_id_id_uidx").on(t.reviewId, t.id),
  index("review_revisions_review_status_idx").on(t.reviewId, t.moderationStatus),
  check("review_revisions_number_check", sql.raw("revision_number > 0")),
  check("review_revisions_rating_check", sql.raw("rating BETWEEN 1 AND 5")),
  check("review_revisions_moderation_status_check", sql.raw("moderation_status IN ('pending','approved','rejected')"))
]);

export const reviewModerationAssignments = marketplace.table("review_moderation_assignments", {
  id: uuid("id").primaryKey(),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "restrict" }),
  revisionId: uuid("revision_id").notNull().references(() => reviewRevisions.id, { onDelete: "restrict" }),
  reviewerStaffPrincipalId: uuid("reviewer_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  assignedByStaffPrincipalId: uuid("assigned_by_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  reason: text("reason").notNull()
}, (t) => [
  uniqueIndex("review_moderation_assignments_one_active_uidx").on(t.revisionId).where(sql.raw("status = 'active'")),
  index("review_moderation_assignments_reviewer_status_idx").on(t.reviewerStaffPrincipalId, t.status, t.assignedAt),
  foreignKey({ columns: [t.reviewId, t.revisionId], foreignColumns: [reviewRevisions.reviewId, reviewRevisions.id], name: "review_moderation_assignments_review_revision_fk" }),
  check("review_moderation_assignments_status_check", sql.raw("status IN ('active','completed','cancelled')")),
  check("review_moderation_assignments_completion_check", sql.raw("(status = 'active' AND completed_at IS NULL) OR (status <> 'active' AND completed_at IS NOT NULL)")),
  check("review_moderation_assignments_reason_check", sql.raw("length(btrim(reason)) BETWEEN 8 AND 1000")),
  check("review_moderation_assignments_self_claim_check", sql.raw("reviewer_staff_principal_id = assigned_by_staff_principal_id"))
]);

export const reviewModerationEvents = marketplace.table("review_moderation_events", {
  id: uuid("id").primaryKey(),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "restrict" }),
  revisionId: uuid("revision_id").notNull().references(() => reviewRevisions.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 32 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  note: text("note"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("review_moderation_events_review_created_idx").on(t.reviewId, t.createdAt),
  foreignKey({ columns: [t.reviewId, t.revisionId], foreignColumns: [reviewRevisions.reviewId, reviewRevisions.id], name: "review_moderation_events_review_revision_fk" }),
  uniqueIndex("review_moderation_events_idempotency_uidx").on(t.reviewId, t.actorStaffPrincipalId, t.idempotencyKey).where(sql.raw("idempotency_key IS NOT NULL")),
  check("review_moderation_events_type_check", sql.raw("event_type IN ('assigned','finding','approved','rejected','hidden','removed','restored')")),
  check("review_moderation_events_reason_check", sql.raw("reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("review_moderation_events_note_check", sql.raw("note IS NULL OR length(note) <= 10000")),
  check("review_moderation_events_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("review_moderation_events_idempotency_check", sql.raw("idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128"))
]);

export const reviewAppeals = marketplace.table("review_appeals", {
  id: uuid("id").primaryKey(),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "restrict" }),
  revisionId: uuid("revision_id").notNull().references(() => reviewRevisions.id, { onDelete: "restrict" }),
  appellantCanonicalUserId: uuid("appellant_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  reason: text("reason").notNull(),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  status: varchar("status", { length: 16 }).notNull().default("open"),
  originalDecidedByStaffPrincipalId: uuid("original_decided_by_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  assignedToStaffPrincipalId: uuid("assigned_to_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  assignedAt: timestamp("assigned_at", { withTimezone: true }),
  decisionCode: varchar("decision_code", { length: 48 }),
  decisionNote: text("decision_note"),
  decidedByStaffPrincipalId: uuid("decided_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("review_appeals_revision_uidx").on(t.revisionId),
  uniqueIndex("review_appeals_idempotency_uidx").on(t.reviewId, t.appellantCanonicalUserId, t.idempotencyKey),
  index("review_appeals_status_created_idx").on(t.status, t.createdAt),
  index("review_appeals_assignee_status_idx").on(t.assignedToStaffPrincipalId, t.status, t.createdAt),
  foreignKey({ columns: [t.reviewId, t.revisionId], foreignColumns: [reviewRevisions.reviewId, reviewRevisions.id], name: "review_appeals_review_revision_fk" }),
  check("review_appeals_status_check", sql.raw("status IN ('open','upheld','overturned','withdrawn')")),
  check("review_appeals_reason_check", sql.raw("length(btrim(reason)) BETWEEN 8 AND 5000")),
  check("review_appeals_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("review_appeals_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("review_appeals_assignment_check", sql.raw("(assigned_to_staff_principal_id IS NULL AND assigned_at IS NULL) OR (assigned_to_staff_principal_id IS NOT NULL AND assigned_at IS NOT NULL)")),
  check("review_appeals_decision_check", sql.raw("((status IN ('open','withdrawn') AND decision_code IS NULL AND decision_note IS NULL AND decided_by_staff_principal_id IS NULL AND decided_at IS NULL) OR (status IN ('upheld','overturned') AND decision_code IS NOT NULL AND decision_note IS NOT NULL AND length(btrim(decision_note)) BETWEEN 8 AND 10000 AND decided_by_staff_principal_id IS NOT NULL AND decided_at IS NOT NULL AND decided_by_staff_principal_id <> original_decided_by_staff_principal_id))"))
]);

export const reviewAppealEvents = marketplace.table("review_appeal_events", {
  id: uuid("id").primaryKey(),
  appealId: uuid("appeal_id").notNull().references(() => reviewAppeals.id, { onDelete: "restrict" }),
  actorType: varchar("actor_type", { length: 16 }).notNull(),
  actorCanonicalUserId: uuid("actor_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 24 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  note: text("note"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("review_appeal_events_appeal_created_idx").on(t.appealId, t.createdAt),
  uniqueIndex("review_appeal_events_user_idempotency_uidx").on(t.appealId, t.actorCanonicalUserId, t.idempotencyKey).where(sql.raw("actor_type = 'user' AND idempotency_key IS NOT NULL")),
  uniqueIndex("review_appeal_events_staff_idempotency_uidx").on(t.appealId, t.actorStaffPrincipalId, t.idempotencyKey).where(sql.raw("actor_type = 'staff' AND idempotency_key IS NOT NULL")),
  check("review_appeal_events_actor_check", sql.raw("(actor_type = 'user' AND actor_canonical_user_id IS NOT NULL AND actor_staff_principal_id IS NULL AND event_type IN ('opened','withdrawn')) OR (actor_type = 'staff' AND actor_canonical_user_id IS NULL AND actor_staff_principal_id IS NOT NULL AND event_type IN ('assigned','finding','decided'))")),
  check("review_appeal_events_type_check", sql.raw("event_type IN ('opened','assigned','finding','decided','withdrawn')")),
  check("review_appeal_events_reason_check", sql.raw("reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("review_appeal_events_note_check", sql.raw("note IS NULL OR length(note) <= 10000")),
  check("review_appeal_events_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("review_appeal_events_idempotency_check", sql.raw("idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128"))
]);

export const reviewEnforcementRequests = marketplace.table("review_enforcement_requests", {
  id: uuid("id").primaryKey(),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "restrict" }),
  actionType: varchar("action_type", { length: 16 }).notNull(),
  requestedByStaffPrincipalId: uuid("requested_by_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  approvedByStaffPrincipalId: uuid("approved_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  reasonCode: varchar("reason_code", { length: 48 }).notNull(),
  note: text("note").notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  decidedAt: timestamp("decided_at", { withTimezone: true })
}, (t) => [
  uniqueIndex("review_enforcement_requests_idempotency_uidx").on(t.reviewId, t.requestedByStaffPrincipalId, t.idempotencyKey),
  index("review_enforcement_requests_status_created_idx").on(t.status, t.createdAt),
  check("review_enforcement_requests_action_check", sql.raw("action_type IN ('hide','remove','restore')")),
  check("review_enforcement_requests_status_check", sql.raw("status IN ('pending','approved','rejected')")),
  check("review_enforcement_requests_reason_check", sql.raw("reason_code IN ('spam_or_advertising','off_topic_or_not_firsthand','abusive_or_hateful','threat_or_violence','personal_or_sensitive_data','impersonation_or_fraud','illegal_or_dangerous_content','sexual_or_exploitative_content','copyright_or_ip','undisclosed_publisher_affiliation','coordinated_rating_manipulation','other_policy_violation')")),
  check("review_enforcement_requests_note_check", sql.raw("length(btrim(note)) BETWEEN 8 AND 10000")),
  check("review_enforcement_requests_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("review_enforcement_requests_decision_check", sql.raw("(status = 'pending' AND approved_by_staff_principal_id IS NULL AND decided_at IS NULL) OR (status IN ('approved','rejected') AND approved_by_staff_principal_id IS NOT NULL AND approved_by_staff_principal_id <> requested_by_staff_principal_id AND decided_at IS NOT NULL)"))
]);

export const publisherResponseRevisions = marketplace.table("publisher_response_revisions", {
  id: uuid("id").primaryKey(),
  responseId: uuid("response_id").notNull().references((): AnyPgColumn => publisherResponses.id, { onDelete: "restrict" }),
  revisionNumber: integer("revision_number").notNull(),
  body: text("body").notNull(),
  moderationStatus: varchar("moderation_status", { length: 16 }).notNull().default("pending"),
  reviewedByStaffPrincipalId: uuid("reviewed_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  decisionCode: varchar("decision_code", { length: 48 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true })
}, (t) => [
  uniqueIndex("publisher_response_revisions_number_uidx").on(t.responseId, t.revisionNumber),
  uniqueIndex("publisher_response_revisions_response_id_id_uidx").on(t.responseId, t.id),
  check("publisher_response_revisions_number_check", sql.raw("revision_number > 0")),
  check("publisher_response_revisions_body_check", sql.raw("length(btrim(body)) BETWEEN 1 AND 5000")),
  check("publisher_response_revisions_status_check", sql.raw("moderation_status IN ('pending','approved','rejected')"))
]);

const publisherResponseRevisionResponseId = (): AnyPgColumn => publisherResponseRevisions.responseId;
const publisherResponseRevisionId = (): AnyPgColumn => publisherResponseRevisions.id;

export const publisherResponses = marketplace.table("publisher_responses", {
  id: uuid("id").primaryKey(),
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "restrict" }),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  authorCanonicalUserId: uuid("author_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  publishedRevisionId: uuid("published_revision_id"),
  pendingRevisionId: uuid("pending_revision_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("publisher_responses_review_uidx").on(t.reviewId),
  index("publisher_responses_developer_status_idx").on(t.developerId, t.status, t.createdAt),
  foreignKey({ columns: [t.id, t.publishedRevisionId], foreignColumns: [publisherResponseRevisionResponseId(), publisherResponseRevisionId()], name: "publisher_responses_published_revision_fk" }),
  foreignKey({ columns: [t.id, t.pendingRevisionId], foreignColumns: [publisherResponseRevisions.responseId, publisherResponseRevisions.id], name: "publisher_responses_pending_revision_fk" }),
  check("publisher_responses_status_check", sql.raw("status IN ('pending','published','rejected','hidden','removed')")),
  check("publisher_responses_published_pointer_check", sql.raw("status <> 'published' OR published_revision_id IS NOT NULL"))
]);


export const reviewVotes = marketplace.table("review_votes", {
  reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "restrict" }),
  canonicalUserId: uuid("canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  vote: varchar("vote", { length: 16 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.reviewId, t.canonicalUserId], name: "review_votes_pk" }),
  check("review_votes_vote_check", sql.raw("vote IN ('helpful','not_helpful')"))
]);

export const appRatingAggregates = marketplace.table("app_rating_aggregates", {
  appId: uuid("app_id").primaryKey().references(() => apps.id, { onDelete: "restrict" }),
  ratingCount: bigint("rating_count", { mode: "number" }).notNull().default(0),
  ratingSum: bigint("rating_sum", { mode: "number" }).notNull().default(0),
  rating1Count: bigint("rating_1_count", { mode: "number" }).notNull().default(0),
  rating2Count: bigint("rating_2_count", { mode: "number" }).notNull().default(0),
  rating3Count: bigint("rating_3_count", { mode: "number" }).notNull().default(0),
  rating4Count: bigint("rating_4_count", { mode: "number" }).notNull().default(0),
  rating5Count: bigint("rating_5_count", { mode: "number" }).notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  check("app_rating_aggregates_count_check", sql.raw("rating_count >= 0")),
  check("app_rating_aggregates_sum_check", sql.raw("rating_sum >= rating_count AND rating_sum <= rating_count * 5")),
  check("app_rating_aggregates_distribution_check", sql.raw("rating_1_count >= 0 AND rating_2_count >= 0 AND rating_3_count >= 0 AND rating_4_count >= 0 AND rating_5_count >= 0 AND rating_count = rating_1_count + rating_2_count + rating_3_count + rating_4_count + rating_5_count"))
]);

export const moderationCases = marketplace.table("moderation_cases", {
  id: uuid("id").primaryKey(),
  targetType: varchar("target_type", { length: 32 }).notNull(),
  targetId: uuid("target_id").notNull(),
  reporterCanonicalUserId: uuid("reporter_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  assignedToCanonicalUserId: uuid("assigned_to_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  reasonCode: varchar("reason_code", { length: 40 }).notNull(),
  details: text("details"),
  status: varchar("status", { length: 20 }).notNull().default("open"),
  resolutionCode: varchar("resolution_code", { length: 40 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true })
}, (t) => [
  index("moderation_cases_status_created_idx").on(t.status, t.createdAt),
  index("moderation_cases_assignee_status_idx").on(t.assignedToCanonicalUserId, t.status),
  index("moderation_cases_target_idx").on(t.targetType, t.targetId),
  check("moderation_cases_target_type_check", sql.raw("target_type IN ('app_listing_revision','review','artifact','distribution_source','developer')")),
  check("moderation_cases_status_check", sql.raw("status IN ('open','investigating','actioned','dismissed','appealed','closed')"))
]);

export const googlePlayOAuthAttempts = marketplace.table("google_play_oauth_attempts", {
  id: uuid("id").primaryKey(),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  canonicalUserId: uuid("canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  packageName: varchar("package_name", { length: 255 }).notNull(),
  stateHash: varchar("state_hash", { length: 64 }).notNull(),
  encryptedPkceVerifier: jsonb("encrypted_pkce_verifier").$type<Record<string, unknown>>().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("google_play_oauth_attempts_state_hash_uidx").on(t.stateHash),
  index("google_play_oauth_attempts_expiry_idx").on(t.expiresAt),
  index("google_play_oauth_attempts_app_created_idx").on(t.developerId, t.appId, t.createdAt),
  check("google_play_oauth_attempts_state_hash_check", sql.raw("length(state_hash) = 64 AND state_hash !~ '[^a-f0-9]'")),
  check("google_play_oauth_attempts_package_check", sql.raw("length(btrim(package_name)) BETWEEN 3 AND 255")),
  check("google_play_oauth_attempts_expiry_check", sql.raw("expires_at > created_at")),
  check("google_play_oauth_attempts_verifier_envelope_check", sql.raw("encrypted_pkce_verifier ?& ARRAY['version','keyId','iv','ciphertext']"))
]);

export const googlePlayCredentials = marketplace.table("google_play_credentials", {
  id: uuid("id").primaryKey(),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  packageName: varchar("package_name", { length: 255 }).notNull(),
  encryptedRefreshToken: jsonb("encrypted_refresh_token").$type<Record<string, unknown>>().notNull(),
  scopes: text("scopes").array().notNull(),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  connectedByCanonicalUserId: uuid("connected_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastTokenRefreshAt: timestamp("last_token_refresh_at", { withTimezone: true })
}, (t) => [
  uniqueIndex("google_play_credentials_developer_app_uidx").on(t.developerId, t.appId),
  index("google_play_credentials_status_updated_idx").on(t.status, t.updatedAt),
  check("google_play_credentials_package_check", sql.raw("length(btrim(package_name)) BETWEEN 3 AND 255")),
  check("google_play_credentials_status_check", sql.raw("status IN ('active','revoked','reauthorization_required')")),
  check("google_play_credentials_revocation_check", sql.raw("(status = 'revoked' AND revoked_at IS NOT NULL) OR (status <> 'revoked' AND revoked_at IS NULL)")),
  check("google_play_credentials_envelope_check", sql.raw("encrypted_refresh_token ?& ARRAY['version','keyId','iv','ciphertext']")),
  check("google_play_credentials_scopes_check", sql.raw("cardinality(scopes) > 0 AND 'https://www.googleapis.com/auth/androidpublisher' = ANY(scopes)"))
]);

export const googlePlaySyncJobs = marketplace.table("google_play_sync_jobs", {
  id: uuid("id").primaryKey(),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  credentialId: uuid("credential_id").notNull().references(() => googlePlayCredentials.id, { onDelete: "restrict" }),
  requestedByCanonicalUserId: uuid("requested_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  track: varchar("track", { length: 32 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  status: varchar("status", { length: 24 }).notNull().default("queued"),
  attemptCount: integer("attempt_count").notNull().default(0),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  leaseOwner: varchar("lease_owner", { length: 120 }),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  selectedRelease: jsonb("selected_release").$type<Record<string, unknown>>(),
  lastErrorCode: varchar("last_error_code", { length: 80 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true })
}, (t) => [
  uniqueIndex("google_play_sync_jobs_idempotency_uidx").on(t.developerId, t.appId, t.idempotencyKey),
  index("google_play_sync_jobs_dispatch_idx").on(t.status, t.availableAt, t.createdAt),
  index("google_play_sync_jobs_lease_idx").on(t.leaseExpiresAt),
  check("google_play_sync_jobs_track_check", sql.raw("track IN ('internal','alpha','beta','production')")),
  check("google_play_sync_jobs_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("google_play_sync_jobs_status_check", sql.raw("status IN ('queued','fetching_release','downloading','quarantined','failed','cancelled')")),
  check("google_play_sync_jobs_attempt_check", sql.raw("attempt_count BETWEEN 0 AND 12")),
  check("google_play_sync_jobs_lease_check", sql.raw("(lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)")),
  check("google_play_sync_jobs_completion_check", sql.raw("(status IN ('quarantined','failed','cancelled') AND completed_at IS NOT NULL) OR (status NOT IN ('quarantined','failed','cancelled') AND completed_at IS NULL)"))
]);

export const googlePlaySyncArtifacts = marketplace.table("google_play_sync_artifacts", {
  id: uuid("id").primaryKey(),
  syncJobId: uuid("sync_job_id").notNull().references(() => googlePlaySyncJobs.id, { onDelete: "restrict" }),
  downloadId: varchar("download_id", { length: 255 }).notNull(),
  versionCode: varchar("version_code", { length: 16 }).notNull(),
  apkType: varchar("apk_type", { length: 24 }).notNull(),
  targetingInfo: jsonb("targeting_info").$type<Record<string, unknown>>().notNull().default({}),
  signingKeySha256: varchar("signing_key_sha256", { length: 64 }),
  expectedSizeBytes: bigint("expected_size_bytes", { mode: "number" }),
  sha256: varchar("sha256", { length: 64 }),
  objectKey: text("object_key"),
  r2UploadId: text("r2_upload_id"),
  status: varchar("status", { length: 24 }).notNull().default("pending"),
  lastErrorCode: varchar("last_error_code", { length: 80 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("google_play_sync_artifacts_download_uidx").on(t.syncJobId, t.downloadId),
  index("google_play_sync_artifacts_status_idx").on(t.status, t.updatedAt),
  check("google_play_sync_artifacts_version_code_check", sql.raw("version_code ~ '^[0-9]{1,10}
  id: uuid("id").primaryKey(),
  actorCanonicalUserId: uuid("actor_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  actorType: varchar("actor_type", { length: 24 }).notNull(),
  action: varchar("action", { length: 80 }).notNull(),
  targetType: varchar("target_type", { length: 40 }).notNull(),
  targetId: uuid("target_id").notNull(),
  reasonCode: varchar("reason_code", { length: 40 }),
  correlationId: varchar("correlation_id", { length: 100 }).notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("audit_events_target_created_idx").on(t.targetType, t.targetId, t.createdAt),
  index("audit_events_actor_created_idx").on(t.actorCanonicalUserId, t.createdAt),
  check("audit_events_actor_type_check", sql.raw("actor_type IN ('user','platform_operator','system')"))
]);

export const domainOutbox = marketplace.table("domain_outbox", {
  eventId: uuid("event_id").primaryKey(),
  eventType: varchar("event_type", { length: 80 }).notNull(),
  schemaVersion: integer("schema_version").notNull(),
  aggregateType: varchar("aggregate_type", { length: 40 }).notNull(),
  aggregateId: uuid("aggregate_id").notNull(),
  aggregateVersion: bigint("aggregate_version", { mode: "number" }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  invalidationTags: text("invalidation_tags").array().notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  leaseOwner: varchar("lease_owner", { length: 120 }),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  attemptCount: integer("attempt_count").notNull().default(0),
  lastErrorCode: varchar("last_error_code", { length: 80 }),
  dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("domain_outbox_pending_idx").on(t.availableAt, t.createdAt).where(sql.raw("dispatched_at IS NULL")),
  index("domain_outbox_aggregate_history_idx").on(t.aggregateType, t.aggregateId, t.aggregateVersion),
  check("domain_outbox_event_type_check", sql.raw("event_type IN ('app.projection.upsert.v1','app.projection.delete.v1','review.projection.upsert.v1','review.projection.delete.v1','listing.submitted.v1','artifact.upload.quarantined.v1','listing_media.upload.quarantined.v1','google_play.sync.requested.v1')")),
  check("domain_outbox_versions_check", sql.raw("schema_version = 1 AND aggregate_version > 0")),
  check("domain_outbox_attempt_count_check", sql.raw("attempt_count >= 0")),
  check("domain_outbox_tags_count_check", sql.raw("cardinality(invalidation_tags) BETWEEN 1 AND 50")),
  check("domain_outbox_tags_format_check", sql.raw("marketplace.is_valid_invalidation_tags(invalidation_tags)")),
  check("domain_outbox_lease_check", sql.raw("(lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)"))
]);

export const projectionEventReceipts = marketplace.table("projection_event_receipts", {
  eventId: uuid("event_id").primaryKey().references(() => domainOutbox.eventId, { onDelete: "restrict" }),
  aggregateType: varchar("aggregate_type", { length: 40 }).notNull(),
  aggregateId: uuid("aggregate_id").notNull(),
  aggregateVersion: bigint("aggregate_version", { mode: "number" }).notNull(),
  outcome: varchar("outcome", { length: 16 }).notNull(),
  invalidationState: varchar("invalidation_state", { length: 16 }).notNull(),
  appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
  invalidationCompletedAt: timestamp("invalidation_completed_at", { withTimezone: true })
}, (t) => [
  index("projection_event_receipts_aggregate_idx").on(t.aggregateType, t.aggregateId, t.aggregateVersion),
  check("projection_event_receipts_outcome_check", sql.raw("outcome IN ('applied','stale','deleted','ignored')")),
  check("projection_event_receipts_invalidation_check", sql.raw("(invalidation_state = 'completed' AND invalidation_completed_at IS NOT NULL) OR (invalidation_state IN ('pending','not_required') AND invalidation_completed_at IS NULL)"))
]);

export const projectionAggregateWatermarks = marketplace.table("projection_aggregate_watermarks", {
  aggregateType: varchar("aggregate_type", { length: 40 }).notNull(),
  aggregateId: uuid("aggregate_id").notNull(),
  latestVersion: bigint("latest_version", { mode: "number" }).notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.aggregateType, t.aggregateId], name: "projection_aggregate_watermarks_pk" }),
  check("projection_aggregate_watermarks_version_check", sql.raw("latest_version > 0"))
]);

export const appListingSubmissions = marketplace.table("app_listing_submissions", {
  id: uuid("id").primaryKey(),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  submissionNumber: integer("submission_number").notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  submittedByCanonicalUserId: uuid("submitted_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 24 }).notNull().default("submitted"),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  snapshotChecksum: varchar("snapshot_checksum", { length: 64 }).notNull(),
  revisionCount: smallint("revision_count").notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedByCanonicalUserId: uuid("reviewed_by_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  reviewedByStaffPrincipalId: uuid("reviewed_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  decisionCode: varchar("decision_code", { length: 40 }),
  decisionNote: text("decision_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_listing_submissions_app_number_uidx").on(t.appId, t.submissionNumber),
  uniqueIndex("app_listing_submissions_app_idempotency_uidx").on(t.appId, t.idempotencyKey),
  uniqueIndex("app_listing_submissions_one_open_uidx").on(t.appId).where(sql.raw("status IN ('submitted','in_review')")),
  index("app_listing_submissions_app_status_created_idx").on(t.appId, t.status, t.createdAt),
  check("app_listing_submissions_number_check", sql.raw("submission_number > 0")),
  check("app_listing_submissions_status_check", sql.raw("status IN ('submitted','in_review','changes_requested','approved','rejected','withdrawn')")),
  check("app_listing_submissions_checksum_check", sql.raw("snapshot_checksum ~ '^[a-f0-9]{64}$'")),
  check("app_listing_submissions_revision_count_check", sql.raw("revision_count BETWEEN 1 AND 8")),
  check("app_listing_submissions_snapshot_shape_check", sql.raw("jsonb_typeof(snapshot) = 'object' AND snapshot ? 'revisions' AND jsonb_typeof(snapshot->'revisions') = 'array' AND jsonb_array_length(snapshot->'revisions') = revision_count")),
  check("app_listing_submissions_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("app_listing_submissions_staff_decision_identity_check", sql.raw("status NOT IN ('changes_requested','approved','rejected') OR (reviewed_by_staff_principal_id IS NOT NULL AND reviewed_by_canonical_user_id IS NULL)")),
]);

export const appListingAppeals = marketplace.table("app_listing_appeals", {
  id: uuid("id").primaryKey(),
  submissionId: uuid("submission_id").notNull().references(() => appListingSubmissions.id, { onDelete: "restrict" }),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  appellantCanonicalUserId: uuid("appellant_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  reason: text("reason").notNull(),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  status: varchar("status", { length: 16 }).notNull().default("open"),
  assignedToStaffPrincipalId: uuid("assigned_to_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  assignedAt: timestamp("assigned_at", { withTimezone: true }),
  decisionCode: varchar("decision_code", { length: 48 }),
  decisionNote: text("decision_note"),
  decidedByStaffPrincipalId: uuid("decided_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_listing_appeals_submission_uidx").on(t.submissionId),
  uniqueIndex("app_listing_appeals_idempotency_uidx").on(t.submissionId, t.idempotencyKey),
  index("app_listing_appeals_status_created_idx").on(t.status, t.createdAt),
  index("app_listing_appeals_assignee_status_idx").on(t.assignedToStaffPrincipalId, t.status, t.createdAt),
  index("app_listing_appeals_developer_created_idx").on(t.developerId, t.createdAt),
  check("app_listing_appeals_status_check", sql.raw("status IN ('open','upheld','overturned','withdrawn')")),
  check("app_listing_appeals_reason_check", sql.raw("length(btrim(reason)) BETWEEN 8 AND 5000")),
  check("app_listing_appeals_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("app_listing_appeals_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("app_listing_appeals_assignment_check", sql.raw("(assigned_to_staff_principal_id IS NULL AND assigned_at IS NULL) OR (assigned_to_staff_principal_id IS NOT NULL AND assigned_at IS NOT NULL)")),
  check("app_listing_appeals_decision_check", sql.raw("((status IN ('open','withdrawn') AND decision_code IS NULL AND decision_note IS NULL AND decided_by_staff_principal_id IS NULL AND decided_at IS NULL) OR (status IN ('upheld','overturned') AND decision_code IS NOT NULL AND decision_note IS NOT NULL AND length(btrim(decision_note)) BETWEEN 8 AND 10000 AND decided_by_staff_principal_id IS NOT NULL AND decided_at IS NOT NULL))"))
]);

export const appListingAppealEvents = marketplace.table("app_listing_appeal_events", {
  id: uuid("id").primaryKey(),
  appealId: uuid("appeal_id").notNull().references(() => appListingAppeals.id, { onDelete: "restrict" }),
  actorType: varchar("actor_type", { length: 16 }).notNull(),
  actorCanonicalUserId: uuid("actor_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 24 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  note: text("note"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("app_listing_appeal_events_appeal_created_idx").on(t.appealId, t.createdAt),
  uniqueIndex("app_listing_appeal_events_developer_idempotency_uidx").on(t.appealId, t.actorCanonicalUserId, t.idempotencyKey).where(sql.raw("actor_type = 'developer' AND idempotency_key IS NOT NULL")),
  uniqueIndex("app_listing_appeal_events_staff_idempotency_uidx").on(t.appealId, t.actorStaffPrincipalId, t.idempotencyKey).where(sql.raw("actor_type = 'staff' AND idempotency_key IS NOT NULL")),
  check("app_listing_appeal_events_actor_check", sql.raw("(actor_type = 'developer' AND actor_canonical_user_id IS NOT NULL AND actor_staff_principal_id IS NULL AND event_type IN ('opened','withdrawn')) OR (actor_type = 'staff' AND actor_canonical_user_id IS NULL AND actor_staff_principal_id IS NOT NULL AND event_type IN ('assigned','finding','decided'))")),
  check("app_listing_appeal_events_type_check", sql.raw("event_type IN ('opened','assigned','finding','decided','withdrawn')")),
  check("app_listing_appeal_events_reason_check", sql.raw("reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("app_listing_appeal_events_note_check", sql.raw("note IS NULL OR length(note) <= 10000")),
  check("app_listing_appeal_events_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("app_listing_appeal_events_idempotency_check", sql.raw("idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128"))
]);

export const appListingReports = marketplace.table("app_listing_reports", {
  id: uuid("id").primaryKey(),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  revisionId: uuid("revision_id").references(() => appListingRevisions.id, { onDelete: "restrict" }),
  reporterCanonicalUserId: uuid("reporter_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  reportType: varchar("report_type", { length: 24 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }).notNull(),
  details: text("details").notNull(),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  copyrightNotice: jsonb("copyright_notice").$type<Record<string, unknown>>(),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("open"),
  assignedToStaffPrincipalId: uuid("assigned_to_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  decisionCode: varchar("decision_code", { length: 48 }),
  decisionNote: text("decision_note"),
  resolvedByStaffPrincipalId: uuid("resolved_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  takedownAt: timestamp("takedown_at", { withTimezone: true }),
  takedownByStaffPrincipalId: uuid("takedown_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  restoredAt: timestamp("restored_at", { withTimezone: true }),
  restoredByStaffPrincipalId: uuid("restored_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_listing_reports_reporter_idempotency_uidx").on(t.reporterCanonicalUserId, t.idempotencyKey),
  uniqueIndex("app_listing_reports_one_active_type_uidx").on(t.appId, t.reporterCanonicalUserId, t.reportType).where(sql.raw("status IN ('open','in_review')")),
  index("app_listing_reports_status_created_idx").on(t.status, t.createdAt),
  index("app_listing_reports_app_created_idx").on(t.appId, t.createdAt),
  index("app_listing_reports_reporter_created_idx").on(t.reporterCanonicalUserId, t.createdAt),
  check("app_listing_reports_type_check", sql.raw("report_type IN ('copyright','trademark','impersonation','privacy','security','policy','other')")),
  check("app_listing_reports_reason_check", sql.raw("reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("app_listing_reports_details_check", sql.raw("length(btrim(details)) BETWEEN 20 AND 10000")),
  check("app_listing_reports_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("app_listing_reports_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("app_listing_reports_copyright_check", sql.raw("report_type <> 'copyright' OR (copyright_notice IS NOT NULL AND jsonb_typeof(copyright_notice) = 'object' AND copyright_notice ?& ARRAY['claimantName','claimantEmail','claimantPhone','claimantAddress','copyrightedWork','infringingMaterial','goodFaithStatement','accuracyStatement','authorityStatement','electronicSignature'] AND COALESCE(length(btrim(copyright_notice->>'claimantName')) BETWEEN 2 AND 200, false) AND COALESCE(length(btrim(copyright_notice->>'claimantEmail')) BETWEEN 5 AND 320, false) AND COALESCE(length(btrim(copyright_notice->>'claimantPhone')) BETWEEN 5 AND 40, false) AND COALESCE(length(btrim(copyright_notice->>'claimantAddress')) BETWEEN 5 AND 2000, false) AND COALESCE(length(btrim(copyright_notice->>'copyrightedWork')) BETWEEN 10 AND 4000, false) AND COALESCE(length(btrim(copyright_notice->>'infringingMaterial')) BETWEEN 10 AND 4000, false) AND COALESCE(copyright_notice->>'goodFaithStatement' = 'true', false) AND COALESCE(copyright_notice->>'accuracyStatement' = 'true', false) AND COALESCE(copyright_notice->>'authorityStatement' = 'true', false) AND COALESCE(length(btrim(copyright_notice->>'electronicSignature')) BETWEEN 2 AND 200, false))")),
  check("app_listing_reports_status_check", sql.raw("status IN ('open','in_review','actioned','dismissed','withdrawn','restored','closed')")),
  check("app_listing_reports_resolution_check", sql.raw("((status IN ('open','in_review','withdrawn') AND resolved_by_staff_principal_id IS NULL AND resolved_at IS NULL AND decision_code IS NULL AND decision_note IS NULL) OR (status IN ('actioned','dismissed','restored','closed') AND resolved_by_staff_principal_id IS NOT NULL AND resolved_at IS NOT NULL AND decision_code IS NOT NULL AND decision_note IS NOT NULL AND length(btrim(decision_note)) BETWEEN 8 AND 10000))")),
  check("app_listing_reports_takedown_check", sql.raw("(takedown_at IS NULL AND takedown_by_staff_principal_id IS NULL AND restored_at IS NULL AND restored_by_staff_principal_id IS NULL) OR (takedown_at IS NOT NULL AND takedown_by_staff_principal_id IS NOT NULL AND ((restored_at IS NULL AND restored_by_staff_principal_id IS NULL) OR (restored_at >= takedown_at AND restored_by_staff_principal_id IS NOT NULL)))"))
]);

export const appListingReportEvents = marketplace.table("app_listing_report_events", {
  id: uuid("id").primaryKey(),
  reportId: uuid("report_id").notNull().references(() => appListingReports.id, { onDelete: "restrict" }),
  actorType: varchar("actor_type", { length: 16 }).notNull(),
  actorCanonicalUserId: uuid("actor_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 24 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  note: text("note"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("app_listing_report_events_report_created_idx").on(t.reportId, t.createdAt),
  uniqueIndex("app_listing_report_events_reporter_idempotency_uidx").on(t.reportId, t.actorCanonicalUserId, t.idempotencyKey).where(sql.raw("actor_type = 'reporter' AND idempotency_key IS NOT NULL")),
  uniqueIndex("app_listing_report_events_staff_idempotency_uidx").on(t.reportId, t.actorStaffPrincipalId, t.idempotencyKey).where(sql.raw("actor_type = 'staff' AND idempotency_key IS NOT NULL")),
  check("app_listing_report_events_actor_check", sql.raw("(actor_type = 'reporter' AND actor_canonical_user_id IS NOT NULL AND actor_staff_principal_id IS NULL AND event_type IN ('opened','withdrawn')) OR (actor_type = 'staff' AND actor_canonical_user_id IS NULL AND actor_staff_principal_id IS NOT NULL AND event_type IN ('assigned','finding','dismissed','takedown','restored'))")),
  check("app_listing_report_events_type_check", sql.raw("event_type IN ('opened','assigned','finding','dismissed','takedown','restored','withdrawn')")),
  check("app_listing_report_events_reason_check", sql.raw("reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("app_listing_report_events_note_check", sql.raw("note IS NULL OR length(note) <= 10000")),
  check("app_listing_report_events_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("app_listing_report_events_idempotency_check", sql.raw("idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128"))
]);

export const appListingReviewAssignments = marketplace.table("app_listing_review_assignments", {
  id: uuid("id").primaryKey(),
  submissionId: uuid("submission_id").notNull().references(() => appListingSubmissions.id, { onDelete: "restrict" }),
  reviewerStaffPrincipalId: uuid("reviewer_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  assignedByStaffPrincipalId: uuid("assigned_by_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  reason: text("reason").notNull()
}, (t) => [
  uniqueIndex("app_listing_review_assignments_one_active_reviewer_uidx").on(t.submissionId, t.reviewerStaffPrincipalId).where(sql.raw("status = 'active'")),
  index("app_listing_review_assignments_reviewer_status_idx").on(t.reviewerStaffPrincipalId, t.status, t.assignedAt),
  check("app_listing_review_assignments_status_check", sql.raw("status IN ('active','completed','cancelled')")),
  check("app_listing_review_assignments_completion_check", sql.raw("(status = 'active' AND completed_at IS NULL) OR (status <> 'active' AND completed_at IS NOT NULL)")),
  check("app_listing_review_assignments_reason_check", sql.raw("length(btrim(reason)) BETWEEN 8 AND 1000")),
  check("app_listing_review_assignments_self_claim_check", sql.raw("reviewer_staff_principal_id = assigned_by_staff_principal_id"))
]);

export const appListingReviewEvents = marketplace.table("app_listing_review_events", {
  id: uuid("id").primaryKey(),
  submissionId: uuid("submission_id").notNull().references(() => appListingSubmissions.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 32 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  note: text("note"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("app_listing_review_events_submission_created_idx").on(t.submissionId, t.createdAt),
  uniqueIndex("app_listing_review_events_idempotency_uidx").on(t.submissionId, t.actorStaffPrincipalId, t.idempotencyKey).where(sql.raw("idempotency_key IS NOT NULL")),
  check("app_listing_review_events_idempotency_check", sql.raw("idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("app_listing_review_events_type_check", sql.raw("event_type IN ('assigned','finding','changes_requested','approved','rejected','withdrawn','appeal_opened','appeal_decided')")),
  check("app_listing_review_events_reason_check", sql.raw("reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("app_listing_review_events_note_check", sql.raw("note IS NULL OR length(note) <= 10000")),
  check("app_listing_review_events_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'"))
]);

export const appListingSubmissionRevisions = marketplace.table("app_listing_submission_revisions", {
  submissionId: uuid("submission_id").notNull().references(() => appListingSubmissions.id, { onDelete: "restrict" }),
  revisionId: uuid("revision_id").notNull().references(() => appListingRevisions.id, { onDelete: "restrict" }),
  contentLocale: varchar("content_locale", { length: 35 }).notNull(),
  revisionNumber: integer("revision_number").notNull(),
  metadataChecksum: varchar("metadata_checksum", { length: 64 }).notNull()
}, (t) => [
  primaryKey({ columns: [t.submissionId, t.revisionId], name: "app_listing_submission_revisions_pk" }),
  uniqueIndex("app_listing_submission_revisions_locale_uidx").on(t.submissionId, t.contentLocale),
  uniqueIndex("app_listing_submission_revisions_revision_uidx").on(t.revisionId),
  check("app_listing_submission_revisions_number_check", sql.raw("revision_number > 0")),
  check("app_listing_submission_revisions_checksum_check", sql.raw("metadata_checksum ~ '^[a-f0-9]{64}$'"))
]);


export const appBookmarks = marketplace.table("app_bookmarks", {
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  canonicalUserId: uuid("canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.appId, t.canonicalUserId], name: "app_bookmarks_pk" }),
  index("app_bookmarks_user_created_idx").on(t.canonicalUserId, t.createdAt),
  index("app_bookmarks_app_created_idx").on(t.appId, t.createdAt)
]);

export const developerFollows = marketplace.table("developer_follows", {
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  canonicalUserId: uuid("canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.developerId, t.canonicalUserId], name: "developer_follows_pk" }),
  index("developer_follows_user_created_idx").on(t.canonicalUserId, t.createdAt),
  index("developer_follows_developer_created_idx").on(t.developerId, t.createdAt)
]);

/** Round 10 support operations. The matching SQL migration remains draft-only. */
/** Privacy-minimized, deduplicated marketplace analytics events. */
export const marketplaceAnalyticsEvents = marketplace.table("marketplace_analytics_events", {
  eventId: uuid("event_id").primaryKey(),
  eventName: varchar("event_name", { length: 40 }).notNull(),
  schemaVersion: smallint("schema_version").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  sessionId: varchar("session_id", { length: 128 }),
  canonicalUserId: uuid("canonical_user_id").references(() => canonicalUsers.id, { onDelete: "set null" }),
  appId: uuid("app_id").references(() => apps.id, { onDelete: "set null" }),
  appVersionId: uuid("app_version_id").references(() => appVersions.id, { onDelete: "set null" }),
  platform: varchar("platform", { length: 12 }).notNull(),
  locale: varchar("locale", { length: 35 }).notNull(),
  coarseRegion: varchar("coarse_region", { length: 2 }),
  sourceSurface: varchar("source_surface", { length: 24 }).notNull(),
  campaign: varchar("campaign", { length: 80 }),
  requestId: varchar("request_id", { length: 128 }),
  botClassification: varchar("bot_classification", { length: 12 }).notNull().default("unknown"),
  verificationEvidenceId: uuid("verification_evidence_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("marketplace_analytics_app_occurred_idx").on(t.appId, t.occurredAt),
  index("marketplace_analytics_name_occurred_idx").on(t.eventName, t.occurredAt),
  index("marketplace_analytics_user_occurred_idx").on(t.canonicalUserId, t.occurredAt),
  index("marketplace_analytics_received_idx").on(t.receivedAt),
  check("marketplace_analytics_event_name_check", sql.raw("event_name IN ('impression','detail_view','search','search_result_click','bookmark','follow_developer','outbound_store_click','download_authorized','download_started','download_completed','install_verified','review_submitted','report_submitted','release_published')")),
  check("marketplace_analytics_schema_version_check", sql.raw("schema_version = 1")),
  check("marketplace_analytics_platform_check", sql.raw("platform IN ('android','ios','web','unknown')")),
  check("marketplace_analytics_locale_check", sql.raw("locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'")),
  check("marketplace_analytics_region_check", sql.raw("coarse_region IS NULL OR coarse_region ~ '^[A-Z]{2}$'")),
  check("marketplace_analytics_surface_check", sql.raw("source_surface IN ('home','search','category','collection','app_detail','developer','external','unknown')")),
  check("marketplace_analytics_bot_check", sql.raw("bot_classification IN ('human','suspected','bot','unknown')")),
  check("marketplace_analytics_install_evidence_check", sql.raw("(event_name = 'install_verified' AND verification_evidence_id IS NOT NULL) OR (event_name <> 'install_verified' AND verification_evidence_id IS NULL)"))
]);

/** User-visible notifications and durable email delivery state. */
export const marketplaceNotificationPreferences = marketplace.table("notification_preferences", {
  canonicalUserId: uuid("canonical_user_id").primaryKey().references(() => canonicalUsers.id, { onDelete: "cascade" }),
  emailOptionalEnabled: boolean("email_optional_enabled").notNull().default(false),
  emailFrequency: varchar("email_frequency", { length: 16 }).notNull().default("immediate"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  check("notification_preferences_frequency_check", sql.raw("email_frequency IN ('immediate','daily','weekly')"))
]);

export const marketplaceNotifications = marketplace.table("notifications", {
  id: uuid("id").primaryKey(),
  recipientCanonicalUserId: uuid("recipient_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "cascade" }),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  category: varchar("category", { length: 24 }).notNull(),
  classification: varchar("classification", { length: 16 }).notNull(),
  title: varchar("title", { length: 180 }).notNull(),
  body: varchar("body", { length: 1000 }).notNull(),
  targetPath: varchar("target_path", { length: 500 }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true })
}, (t) => [
  index("marketplace_notifications_recipient_created_idx").on(t.recipientCanonicalUserId, t.createdAt, t.id),
  index("marketplace_notifications_recipient_unread_idx").on(t.recipientCanonicalUserId, t.createdAt).where(sql.raw("read_at IS NULL")),
  uniqueIndex("marketplace_notifications_idempotency_uidx").on(t.idempotencyKey),
  check("marketplace_notifications_event_type_check", sql.raw("event_type ~ '^[a-z][a-z0-9_.-]{1,63}$'")),
  check("marketplace_notifications_category_check", sql.raw("category IN ('security','account','app_update','review','policy','support')")),
  check("marketplace_notifications_classification_check", sql.raw("classification IN ('mandatory','optional')")),
  check("marketplace_notifications_content_check", sql.raw("length(btrim(title)) BETWEEN 1 AND 180 AND length(btrim(body)) BETWEEN 1 AND 1000")),
  check("marketplace_notifications_target_path_check", sql.raw("target_path IS NULL OR (left(target_path, 1) = '/' AND left(target_path, 2) <> '//' AND position('..' in target_path) = 0 AND position('#' in target_path) = 0)"))
]);

export const marketplaceNotificationDeliveries = marketplace.table("notification_deliveries", {
  id: uuid("id").primaryKey(),
  notificationId: uuid("notification_id").notNull().references(() => marketplaceNotifications.id, { onDelete: "cascade" }),
  channel: varchar("channel", { length: 16 }).notNull(),
  frequency: varchar("frequency", { length: 16 }).notNull().default("immediate"),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  attemptCount: integer("attempt_count").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  leaseOwner: varchar("lease_owner", { length: 120 }),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  idempotencyKey: varchar("idempotency_key", { length: 180 }).notNull(),
  providerMessageId: varchar("provider_message_id", { length: 120 }),
  lastErrorCode: varchar("last_error_code", { length: 80 }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("notification_deliveries_notification_channel_uidx").on(t.notificationId, t.channel),
  uniqueIndex("notification_deliveries_idempotency_uidx").on(t.idempotencyKey),
  index("notification_deliveries_pending_idx").on(t.nextAttemptAt, t.createdAt).where(sql.raw("status IN ('pending','processing')")),
  check("notification_deliveries_channel_check", sql.raw("channel IN ('email')")),
  check("notification_deliveries_frequency_check", sql.raw("frequency IN ('immediate','daily','weekly')")),
  check("notification_deliveries_status_check", sql.raw("status IN ('pending','processing','submitted','skipped','dead_letter')")),
  check("notification_deliveries_attempt_count_check", sql.raw("attempt_count >= 0")),
  check("notification_deliveries_lease_check", sql.raw("(status = 'processing' AND lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL) OR (status <> 'processing' AND lease_owner IS NULL AND lease_expires_at IS NULL)"))
]);

/** Staff-only incident command records and append-only incident events. */
export const marketplaceIncidents = marketplace.table("incidents", {
  id: uuid("id").primaryKey(),
  title: varchar("title", { length: 180 }).notNull(),
  summary: text("summary").notNull(),
  incidentType: varchar("incident_type", { length: 24 }).notNull(),
  severity: varchar("severity", { length: 8 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("investigating"),
  impactSummary: varchar("impact_summary", { length: 1000 }),
  commanderStaffPrincipalId: uuid("commander_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  createdByStaffPrincipalId: uuid("created_by_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("marketplace_incidents_idempotency_uidx").on(t.idempotencyKey),
  index("marketplace_incidents_status_severity_created_idx").on(t.status, t.severity, t.createdAt),
  check("marketplace_incidents_type_check", sql.raw("incident_type IN ('availability','security','data_integrity','provider','abuse','release','other')")),
  check("marketplace_incidents_severity_check", sql.raw("severity IN ('sev1','sev2','sev3','sev4')")),
  check("marketplace_incidents_status_check", sql.raw("status IN ('investigating','identified','monitoring','resolved','closed')")),
  check("marketplace_incidents_title_summary_check", sql.raw("length(btrim(title)) BETWEEN 1 AND 180 AND length(btrim(summary)) BETWEEN 8 AND 4000")),
  check("marketplace_incidents_impact_summary_check", sql.raw("impact_summary IS NULL OR length(impact_summary) <= 1000")),
  check("marketplace_incidents_version_check", sql.raw("version >= 1")),
  check("marketplace_incidents_resolved_check", sql.raw("(status IN ('resolved','closed') AND resolved_at IS NOT NULL) OR (status NOT IN ('resolved','closed') AND resolved_at IS NULL)")),
  check("marketplace_incidents_closed_check", sql.raw("(status = 'closed' AND closed_at IS NOT NULL) OR (status <> 'closed' AND closed_at IS NULL)"))
]);

export const marketplaceIncidentEvents = marketplace.table("incident_events", {
  id: uuid("id").primaryKey(),
  incidentId: uuid("incident_id").notNull().references(() => marketplaceIncidents.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 24 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }).notNull(),
  note: varchar("note", { length: 2000 }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("marketplace_incident_events_incident_created_idx").on(t.incidentId, t.createdAt),
  uniqueIndex("marketplace_incident_events_idempotency_uidx").on(t.incidentId, t.actorStaffPrincipalId, t.idempotencyKey),
  check("marketplace_incident_events_type_check", sql.raw("event_type IN ('created','updated','note_added','resolved','closed')")),
  check("marketplace_incident_events_reason_check", sql.raw("reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("marketplace_incident_events_note_check", sql.raw("note IS NULL OR length(note) <= 2000")),
  check("marketplace_incident_events_metadata_check", sql.raw("jsonb_typeof(metadata) = 'object'"))
]);

export const supportCases = marketplace.table("support_cases", {
  id: uuid("id").primaryKey(),
  requesterCanonicalUserId: uuid("requester_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  developerId: uuid("developer_id").references(() => developers.id, { onDelete: "restrict" }),
  appId: uuid("app_id").references(() => apps.id, { onDelete: "restrict" }),
  category: varchar("category", { length: 40 }).notNull(),
  priority: varchar("priority", { length: 16 }).notNull().default("normal"),
  status: varchar("status", { length: 20 }).notNull().default("open"),
  privacyClassification: varchar("privacy_classification", { length: 16 }).notNull().default("standard"),
  assignedStaffPrincipalId: uuid("assigned_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  slaDueAt: timestamp("sla_due_at", { withTimezone: true }),
  aggregateVersion: bigint("aggregate_version", { mode: "number" }).notNull().default(1),
  subject: varchar("subject", { length: 180 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true })
}, (t) => [
  index("support_cases_queue_idx").on(t.status, t.priority, t.slaDueAt, t.createdAt),
  index("support_cases_assignee_idx").on(t.assignedStaffPrincipalId, t.status, t.updatedAt),
  index("support_cases_requester_idx").on(t.requesterCanonicalUserId, t.createdAt),
  check("support_cases_priority_check", sql.raw("priority IN ('low','normal','high','urgent')")),
  check("support_cases_status_check", sql.raw("status IN ('open','in_progress','waiting_requester','waiting_internal','escalated','resolved','closed')")),
  check("support_cases_privacy_check", sql.raw("privacy_classification IN ('standard','restricted')")),
  check("support_cases_version_check", sql.raw("aggregate_version > 0")),
  check("support_cases_subject_check", sql.raw("length(trim(subject)) BETWEEN 1 AND 180")),
  check("support_cases_app_developer_scope_check", sql.raw("app_id IS NULL OR developer_id IS NOT NULL"))
]);

export const supportCaseMessages = marketplace.table("support_case_messages", {
  id: uuid("id").primaryKey(),
  caseId: uuid("case_id").notNull().references(() => supportCases.id, { onDelete: "restrict" }),
  authorKind: varchar("author_kind", { length: 12 }).notNull(),
  authorCanonicalUserId: uuid("author_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  authorStaffPrincipalId: uuid("author_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  visibility: varchar("visibility", { length: 12 }).notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("support_case_messages_case_created_idx").on(t.caseId, t.createdAt, t.id),
  check("support_case_messages_author_kind_check", sql.raw("author_kind IN ('requester','staff','system')")),
  check("support_case_messages_visibility_check", sql.raw("visibility IN ('requester','internal')")),
  check("support_case_messages_body_check", sql.raw("length(trim(body)) BETWEEN 1 AND 8000")),
  check("support_case_messages_author_check", sql.raw("(author_kind = 'requester' AND author_canonical_user_id IS NOT NULL AND author_staff_principal_id IS NULL AND visibility = 'requester') OR (author_kind = 'staff' AND author_staff_principal_id IS NOT NULL AND author_canonical_user_id IS NULL) OR (author_kind = 'system' AND author_canonical_user_id IS NULL AND author_staff_principal_id IS NULL)"))
]);

export const supportCaseEvents = marketplace.table("support_case_events", {
  id: uuid("id").primaryKey(),
  caseId: uuid("case_id").notNull().references(() => supportCases.id, { onDelete: "restrict" }),
  actorKind: varchar("actor_kind", { length: 12 }).notNull(),
  actorCanonicalUserId: uuid("actor_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 40 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  requestId: varchar("request_id", { length: 128 }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  fromVersion: bigint("from_version", { mode: "number" }),
  toVersion: bigint("to_version", { mode: "number" }).notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("support_case_events_idempotency_uidx").on(t.caseId, t.idempotencyKey).where(sql.raw("idempotency_key IS NOT NULL")),
  uniqueIndex("support_case_events_requester_create_idempotency_uidx").on(t.actorCanonicalUserId, t.idempotencyKey).where(sql.raw("actor_kind = 'requester' AND event_type = 'case_created' AND idempotency_key IS NOT NULL")),
  index("support_case_events_case_created_idx").on(t.caseId, t.createdAt, t.id),
  check("support_case_events_version_check", sql.raw("to_version > 0 AND (from_version IS NULL OR to_version > from_version)"))
]);

export const marketplaceSchema = {
  googlePlayOAuthAttempts,
  googlePlayCredentials,
  googlePlaySyncJobs,
  googlePlaySyncArtifacts,
  developers,
  developerMemberships,
  developerInvitations,
  categories,
  categoryLocalizations,
  apps,
  appListingRevisions,
  appListingSubmissions,
  appListingReviewAssignments,
  appListingReviewEvents,
  appListingAppeals,
  appListingAppealEvents,
  appListingReports,
  appListingReportEvents,
  appListingSubmissionRevisions,
  appListingRevisionCategories,
  appListingRevisionMedia,
  listingMediaObjectVersions,
  listingMediaUploadSessions,
  listingMediaUploadParts,
  listingMediaScanEvidence,
  appListingPlatformTargets,
  appVersions,
  storageObjectVersions,
  appArtifactUploadSessions,
  appArtifactUploadParts,
  appArtifactScanRuns,
  appArtifactScanProviderJobs,
  appArtifactScanProviderEvidence,
  appArtifactScanProviderHealth,
  appArtifacts,
  distributionSources,
  reviews,
  reviewRevisions,
  reviewModerationAssignments,
  reviewModerationEvents,
  reviewAppeals,
  reviewAppealEvents,
  reviewEnforcementRequests,
  publisherResponses,
  publisherResponseRevisions,
  appBookmarks,
  developerFollows,
  reviewVotes,
  appRatingAggregates,
  moderationCases,
  auditEvents,
  domainOutbox,
  projectionEventReceipts,
  projectionAggregateWatermarks,
  marketplaceAnalyticsEvents,
  marketplaceNotificationPreferences,
  marketplaceNotifications,
  marketplaceNotificationDeliveries,
  marketplaceIncidents,
  marketplaceIncidentEvents,
  supportCases,
  supportCaseMessages,
  supportCaseEvents
};")),
  check("google_play_sync_artifacts_type_check", sql.raw("apk_type IN ('base','split','standalone','universal','asset_pack','recovery')")),
  check("google_play_sync_artifacts_signer_check", sql.raw("signing_key_sha256 IS NULL OR (length(signing_key_sha256) = 64 AND signing_key_sha256 !~ '[^a-f0-9]')")),
  check("google_play_sync_artifacts_size_check", sql.raw("expected_size_bytes IS NULL OR expected_size_bytes BETWEEN 1 AND 2147483648")),
  check("google_play_sync_artifacts_hash_check", sql.raw("sha256 IS NULL OR (length(sha256) = 64 AND sha256 !~ '[^a-f0-9]')")),
  check("google_play_sync_artifacts_object_check", sql.raw("(object_key IS NULL AND r2_upload_id IS NULL) OR (object_key LIKE 'quarantine/google-play/%' AND r2_upload_id IS NOT NULL)")),
  check("google_play_sync_artifacts_status_check", sql.raw("status IN ('pending','downloading','quarantined','failed')"))
]);

export const auditEvents = marketplace.table("audit_events", {
  id: uuid("id").primaryKey(),
  actorCanonicalUserId: uuid("actor_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  actorType: varchar("actor_type", { length: 24 }).notNull(),
  action: varchar("action", { length: 80 }).notNull(),
  targetType: varchar("target_type", { length: 40 }).notNull(),
  targetId: uuid("target_id").notNull(),
  reasonCode: varchar("reason_code", { length: 40 }),
  correlationId: varchar("correlation_id", { length: 100 }).notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("audit_events_target_created_idx").on(t.targetType, t.targetId, t.createdAt),
  index("audit_events_actor_created_idx").on(t.actorCanonicalUserId, t.createdAt),
  check("audit_events_actor_type_check", sql.raw("actor_type IN ('user','platform_operator','system')"))
]);

export const domainOutbox = marketplace.table("domain_outbox", {
  eventId: uuid("event_id").primaryKey(),
  eventType: varchar("event_type", { length: 80 }).notNull(),
  schemaVersion: integer("schema_version").notNull(),
  aggregateType: varchar("aggregate_type", { length: 40 }).notNull(),
  aggregateId: uuid("aggregate_id").notNull(),
  aggregateVersion: bigint("aggregate_version", { mode: "number" }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  invalidationTags: text("invalidation_tags").array().notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  leaseOwner: varchar("lease_owner", { length: 120 }),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  attemptCount: integer("attempt_count").notNull().default(0),
  lastErrorCode: varchar("last_error_code", { length: 80 }),
  dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("domain_outbox_pending_idx").on(t.availableAt, t.createdAt).where(sql.raw("dispatched_at IS NULL")),
  index("domain_outbox_aggregate_history_idx").on(t.aggregateType, t.aggregateId, t.aggregateVersion),
  check("domain_outbox_event_type_check", sql.raw("event_type IN ('app.projection.upsert.v1','app.projection.delete.v1','review.projection.upsert.v1','review.projection.delete.v1','listing.submitted.v1','artifact.upload.quarantined.v1','listing_media.upload.quarantined.v1')")),
  check("domain_outbox_versions_check", sql.raw("schema_version = 1 AND aggregate_version > 0")),
  check("domain_outbox_attempt_count_check", sql.raw("attempt_count >= 0")),
  check("domain_outbox_tags_count_check", sql.raw("cardinality(invalidation_tags) BETWEEN 1 AND 50")),
  check("domain_outbox_tags_format_check", sql.raw("marketplace.is_valid_invalidation_tags(invalidation_tags)")),
  check("domain_outbox_lease_check", sql.raw("(lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)"))
]);

export const projectionEventReceipts = marketplace.table("projection_event_receipts", {
  eventId: uuid("event_id").primaryKey().references(() => domainOutbox.eventId, { onDelete: "restrict" }),
  aggregateType: varchar("aggregate_type", { length: 40 }).notNull(),
  aggregateId: uuid("aggregate_id").notNull(),
  aggregateVersion: bigint("aggregate_version", { mode: "number" }).notNull(),
  outcome: varchar("outcome", { length: 16 }).notNull(),
  invalidationState: varchar("invalidation_state", { length: 16 }).notNull(),
  appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
  invalidationCompletedAt: timestamp("invalidation_completed_at", { withTimezone: true })
}, (t) => [
  index("projection_event_receipts_aggregate_idx").on(t.aggregateType, t.aggregateId, t.aggregateVersion),
  check("projection_event_receipts_outcome_check", sql.raw("outcome IN ('applied','stale','deleted','ignored')")),
  check("projection_event_receipts_invalidation_check", sql.raw("(invalidation_state = 'completed' AND invalidation_completed_at IS NOT NULL) OR (invalidation_state IN ('pending','not_required') AND invalidation_completed_at IS NULL)"))
]);

export const projectionAggregateWatermarks = marketplace.table("projection_aggregate_watermarks", {
  aggregateType: varchar("aggregate_type", { length: 40 }).notNull(),
  aggregateId: uuid("aggregate_id").notNull(),
  latestVersion: bigint("latest_version", { mode: "number" }).notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.aggregateType, t.aggregateId], name: "projection_aggregate_watermarks_pk" }),
  check("projection_aggregate_watermarks_version_check", sql.raw("latest_version > 0"))
]);

export const appListingSubmissions = marketplace.table("app_listing_submissions", {
  id: uuid("id").primaryKey(),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  submissionNumber: integer("submission_number").notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  submittedByCanonicalUserId: uuid("submitted_by_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 24 }).notNull().default("submitted"),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  snapshotChecksum: varchar("snapshot_checksum", { length: 64 }).notNull(),
  revisionCount: smallint("revision_count").notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedByCanonicalUserId: uuid("reviewed_by_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  reviewedByStaffPrincipalId: uuid("reviewed_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  decisionCode: varchar("decision_code", { length: 40 }),
  decisionNote: text("decision_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_listing_submissions_app_number_uidx").on(t.appId, t.submissionNumber),
  uniqueIndex("app_listing_submissions_app_idempotency_uidx").on(t.appId, t.idempotencyKey),
  uniqueIndex("app_listing_submissions_one_open_uidx").on(t.appId).where(sql.raw("status IN ('submitted','in_review')")),
  index("app_listing_submissions_app_status_created_idx").on(t.appId, t.status, t.createdAt),
  check("app_listing_submissions_number_check", sql.raw("submission_number > 0")),
  check("app_listing_submissions_status_check", sql.raw("status IN ('submitted','in_review','changes_requested','approved','rejected','withdrawn')")),
  check("app_listing_submissions_checksum_check", sql.raw("snapshot_checksum ~ '^[a-f0-9]{64}$'")),
  check("app_listing_submissions_revision_count_check", sql.raw("revision_count BETWEEN 1 AND 8")),
  check("app_listing_submissions_snapshot_shape_check", sql.raw("jsonb_typeof(snapshot) = 'object' AND snapshot ? 'revisions' AND jsonb_typeof(snapshot->'revisions') = 'array' AND jsonb_array_length(snapshot->'revisions') = revision_count")),
  check("app_listing_submissions_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("app_listing_submissions_staff_decision_identity_check", sql.raw("status NOT IN ('changes_requested','approved','rejected') OR (reviewed_by_staff_principal_id IS NOT NULL AND reviewed_by_canonical_user_id IS NULL)")),
]);

export const appListingAppeals = marketplace.table("app_listing_appeals", {
  id: uuid("id").primaryKey(),
  submissionId: uuid("submission_id").notNull().references(() => appListingSubmissions.id, { onDelete: "restrict" }),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  appellantCanonicalUserId: uuid("appellant_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  reason: text("reason").notNull(),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  status: varchar("status", { length: 16 }).notNull().default("open"),
  assignedToStaffPrincipalId: uuid("assigned_to_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  assignedAt: timestamp("assigned_at", { withTimezone: true }),
  decisionCode: varchar("decision_code", { length: 48 }),
  decisionNote: text("decision_note"),
  decidedByStaffPrincipalId: uuid("decided_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_listing_appeals_submission_uidx").on(t.submissionId),
  uniqueIndex("app_listing_appeals_idempotency_uidx").on(t.submissionId, t.idempotencyKey),
  index("app_listing_appeals_status_created_idx").on(t.status, t.createdAt),
  index("app_listing_appeals_assignee_status_idx").on(t.assignedToStaffPrincipalId, t.status, t.createdAt),
  index("app_listing_appeals_developer_created_idx").on(t.developerId, t.createdAt),
  check("app_listing_appeals_status_check", sql.raw("status IN ('open','upheld','overturned','withdrawn')")),
  check("app_listing_appeals_reason_check", sql.raw("length(btrim(reason)) BETWEEN 8 AND 5000")),
  check("app_listing_appeals_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("app_listing_appeals_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("app_listing_appeals_assignment_check", sql.raw("(assigned_to_staff_principal_id IS NULL AND assigned_at IS NULL) OR (assigned_to_staff_principal_id IS NOT NULL AND assigned_at IS NOT NULL)")),
  check("app_listing_appeals_decision_check", sql.raw("((status IN ('open','withdrawn') AND decision_code IS NULL AND decision_note IS NULL AND decided_by_staff_principal_id IS NULL AND decided_at IS NULL) OR (status IN ('upheld','overturned') AND decision_code IS NOT NULL AND decision_note IS NOT NULL AND length(btrim(decision_note)) BETWEEN 8 AND 10000 AND decided_by_staff_principal_id IS NOT NULL AND decided_at IS NOT NULL))"))
]);

export const appListingAppealEvents = marketplace.table("app_listing_appeal_events", {
  id: uuid("id").primaryKey(),
  appealId: uuid("appeal_id").notNull().references(() => appListingAppeals.id, { onDelete: "restrict" }),
  actorType: varchar("actor_type", { length: 16 }).notNull(),
  actorCanonicalUserId: uuid("actor_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 24 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  note: text("note"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("app_listing_appeal_events_appeal_created_idx").on(t.appealId, t.createdAt),
  uniqueIndex("app_listing_appeal_events_developer_idempotency_uidx").on(t.appealId, t.actorCanonicalUserId, t.idempotencyKey).where(sql.raw("actor_type = 'developer' AND idempotency_key IS NOT NULL")),
  uniqueIndex("app_listing_appeal_events_staff_idempotency_uidx").on(t.appealId, t.actorStaffPrincipalId, t.idempotencyKey).where(sql.raw("actor_type = 'staff' AND idempotency_key IS NOT NULL")),
  check("app_listing_appeal_events_actor_check", sql.raw("(actor_type = 'developer' AND actor_canonical_user_id IS NOT NULL AND actor_staff_principal_id IS NULL AND event_type IN ('opened','withdrawn')) OR (actor_type = 'staff' AND actor_canonical_user_id IS NULL AND actor_staff_principal_id IS NOT NULL AND event_type IN ('assigned','finding','decided'))")),
  check("app_listing_appeal_events_type_check", sql.raw("event_type IN ('opened','assigned','finding','decided','withdrawn')")),
  check("app_listing_appeal_events_reason_check", sql.raw("reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("app_listing_appeal_events_note_check", sql.raw("note IS NULL OR length(note) <= 10000")),
  check("app_listing_appeal_events_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("app_listing_appeal_events_idempotency_check", sql.raw("idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128"))
]);

export const appListingReports = marketplace.table("app_listing_reports", {
  id: uuid("id").primaryKey(),
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  revisionId: uuid("revision_id").references(() => appListingRevisions.id, { onDelete: "restrict" }),
  reporterCanonicalUserId: uuid("reporter_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  reportType: varchar("report_type", { length: 24 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }).notNull(),
  details: text("details").notNull(),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  copyrightNotice: jsonb("copyright_notice").$type<Record<string, unknown>>(),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("open"),
  assignedToStaffPrincipalId: uuid("assigned_to_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  decisionCode: varchar("decision_code", { length: 48 }),
  decisionNote: text("decision_note"),
  resolvedByStaffPrincipalId: uuid("resolved_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  takedownAt: timestamp("takedown_at", { withTimezone: true }),
  takedownByStaffPrincipalId: uuid("takedown_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  restoredAt: timestamp("restored_at", { withTimezone: true }),
  restoredByStaffPrincipalId: uuid("restored_by_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("app_listing_reports_reporter_idempotency_uidx").on(t.reporterCanonicalUserId, t.idempotencyKey),
  uniqueIndex("app_listing_reports_one_active_type_uidx").on(t.appId, t.reporterCanonicalUserId, t.reportType).where(sql.raw("status IN ('open','in_review')")),
  index("app_listing_reports_status_created_idx").on(t.status, t.createdAt),
  index("app_listing_reports_app_created_idx").on(t.appId, t.createdAt),
  index("app_listing_reports_reporter_created_idx").on(t.reporterCanonicalUserId, t.createdAt),
  check("app_listing_reports_type_check", sql.raw("report_type IN ('copyright','trademark','impersonation','privacy','security','policy','other')")),
  check("app_listing_reports_reason_check", sql.raw("reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("app_listing_reports_details_check", sql.raw("length(btrim(details)) BETWEEN 20 AND 10000")),
  check("app_listing_reports_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("app_listing_reports_idempotency_check", sql.raw("length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("app_listing_reports_copyright_check", sql.raw("report_type <> 'copyright' OR (copyright_notice IS NOT NULL AND jsonb_typeof(copyright_notice) = 'object' AND copyright_notice ?& ARRAY['claimantName','claimantEmail','claimantPhone','claimantAddress','copyrightedWork','infringingMaterial','goodFaithStatement','accuracyStatement','authorityStatement','electronicSignature'] AND COALESCE(length(btrim(copyright_notice->>'claimantName')) BETWEEN 2 AND 200, false) AND COALESCE(length(btrim(copyright_notice->>'claimantEmail')) BETWEEN 5 AND 320, false) AND COALESCE(length(btrim(copyright_notice->>'claimantPhone')) BETWEEN 5 AND 40, false) AND COALESCE(length(btrim(copyright_notice->>'claimantAddress')) BETWEEN 5 AND 2000, false) AND COALESCE(length(btrim(copyright_notice->>'copyrightedWork')) BETWEEN 10 AND 4000, false) AND COALESCE(length(btrim(copyright_notice->>'infringingMaterial')) BETWEEN 10 AND 4000, false) AND COALESCE(copyright_notice->>'goodFaithStatement' = 'true', false) AND COALESCE(copyright_notice->>'accuracyStatement' = 'true', false) AND COALESCE(copyright_notice->>'authorityStatement' = 'true', false) AND COALESCE(length(btrim(copyright_notice->>'electronicSignature')) BETWEEN 2 AND 200, false))")),
  check("app_listing_reports_status_check", sql.raw("status IN ('open','in_review','actioned','dismissed','withdrawn','restored','closed')")),
  check("app_listing_reports_resolution_check", sql.raw("((status IN ('open','in_review','withdrawn') AND resolved_by_staff_principal_id IS NULL AND resolved_at IS NULL AND decision_code IS NULL AND decision_note IS NULL) OR (status IN ('actioned','dismissed','restored','closed') AND resolved_by_staff_principal_id IS NOT NULL AND resolved_at IS NOT NULL AND decision_code IS NOT NULL AND decision_note IS NOT NULL AND length(btrim(decision_note)) BETWEEN 8 AND 10000))")),
  check("app_listing_reports_takedown_check", sql.raw("(takedown_at IS NULL AND takedown_by_staff_principal_id IS NULL AND restored_at IS NULL AND restored_by_staff_principal_id IS NULL) OR (takedown_at IS NOT NULL AND takedown_by_staff_principal_id IS NOT NULL AND ((restored_at IS NULL AND restored_by_staff_principal_id IS NULL) OR (restored_at >= takedown_at AND restored_by_staff_principal_id IS NOT NULL)))"))
]);

export const appListingReportEvents = marketplace.table("app_listing_report_events", {
  id: uuid("id").primaryKey(),
  reportId: uuid("report_id").notNull().references(() => appListingReports.id, { onDelete: "restrict" }),
  actorType: varchar("actor_type", { length: 16 }).notNull(),
  actorCanonicalUserId: uuid("actor_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 24 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  note: text("note"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("app_listing_report_events_report_created_idx").on(t.reportId, t.createdAt),
  uniqueIndex("app_listing_report_events_reporter_idempotency_uidx").on(t.reportId, t.actorCanonicalUserId, t.idempotencyKey).where(sql.raw("actor_type = 'reporter' AND idempotency_key IS NOT NULL")),
  uniqueIndex("app_listing_report_events_staff_idempotency_uidx").on(t.reportId, t.actorStaffPrincipalId, t.idempotencyKey).where(sql.raw("actor_type = 'staff' AND idempotency_key IS NOT NULL")),
  check("app_listing_report_events_actor_check", sql.raw("(actor_type = 'reporter' AND actor_canonical_user_id IS NOT NULL AND actor_staff_principal_id IS NULL AND event_type IN ('opened','withdrawn')) OR (actor_type = 'staff' AND actor_canonical_user_id IS NULL AND actor_staff_principal_id IS NOT NULL AND event_type IN ('assigned','finding','dismissed','takedown','restored'))")),
  check("app_listing_report_events_type_check", sql.raw("event_type IN ('opened','assigned','finding','dismissed','takedown','restored','withdrawn')")),
  check("app_listing_report_events_reason_check", sql.raw("reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("app_listing_report_events_note_check", sql.raw("note IS NULL OR length(note) <= 10000")),
  check("app_listing_report_events_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'")),
  check("app_listing_report_events_idempotency_check", sql.raw("idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128"))
]);

export const appListingReviewAssignments = marketplace.table("app_listing_review_assignments", {
  id: uuid("id").primaryKey(),
  submissionId: uuid("submission_id").notNull().references(() => appListingSubmissions.id, { onDelete: "restrict" }),
  reviewerStaffPrincipalId: uuid("reviewer_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  assignedByStaffPrincipalId: uuid("assigned_by_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 16 }).notNull().default("active"),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  reason: text("reason").notNull()
}, (t) => [
  uniqueIndex("app_listing_review_assignments_one_active_reviewer_uidx").on(t.submissionId, t.reviewerStaffPrincipalId).where(sql.raw("status = 'active'")),
  index("app_listing_review_assignments_reviewer_status_idx").on(t.reviewerStaffPrincipalId, t.status, t.assignedAt),
  check("app_listing_review_assignments_status_check", sql.raw("status IN ('active','completed','cancelled')")),
  check("app_listing_review_assignments_completion_check", sql.raw("(status = 'active' AND completed_at IS NULL) OR (status <> 'active' AND completed_at IS NOT NULL)")),
  check("app_listing_review_assignments_reason_check", sql.raw("length(btrim(reason)) BETWEEN 8 AND 1000")),
  check("app_listing_review_assignments_self_claim_check", sql.raw("reviewer_staff_principal_id = assigned_by_staff_principal_id"))
]);

export const appListingReviewEvents = marketplace.table("app_listing_review_events", {
  id: uuid("id").primaryKey(),
  submissionId: uuid("submission_id").notNull().references(() => appListingSubmissions.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 32 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  note: text("note"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("app_listing_review_events_submission_created_idx").on(t.submissionId, t.createdAt),
  uniqueIndex("app_listing_review_events_idempotency_uidx").on(t.submissionId, t.actorStaffPrincipalId, t.idempotencyKey).where(sql.raw("idempotency_key IS NOT NULL")),
  check("app_listing_review_events_idempotency_check", sql.raw("idempotency_key IS NULL OR length(btrim(idempotency_key)) BETWEEN 16 AND 128")),
  check("app_listing_review_events_type_check", sql.raw("event_type IN ('assigned','finding','changes_requested','approved','rejected','withdrawn','appeal_opened','appeal_decided')")),
  check("app_listing_review_events_reason_check", sql.raw("reason_code IS NULL OR reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("app_listing_review_events_note_check", sql.raw("note IS NULL OR length(note) <= 10000")),
  check("app_listing_review_events_evidence_check", sql.raw("jsonb_typeof(evidence) = 'object'"))
]);

export const appListingSubmissionRevisions = marketplace.table("app_listing_submission_revisions", {
  submissionId: uuid("submission_id").notNull().references(() => appListingSubmissions.id, { onDelete: "restrict" }),
  revisionId: uuid("revision_id").notNull().references(() => appListingRevisions.id, { onDelete: "restrict" }),
  contentLocale: varchar("content_locale", { length: 35 }).notNull(),
  revisionNumber: integer("revision_number").notNull(),
  metadataChecksum: varchar("metadata_checksum", { length: 64 }).notNull()
}, (t) => [
  primaryKey({ columns: [t.submissionId, t.revisionId], name: "app_listing_submission_revisions_pk" }),
  uniqueIndex("app_listing_submission_revisions_locale_uidx").on(t.submissionId, t.contentLocale),
  uniqueIndex("app_listing_submission_revisions_revision_uidx").on(t.revisionId),
  check("app_listing_submission_revisions_number_check", sql.raw("revision_number > 0")),
  check("app_listing_submission_revisions_checksum_check", sql.raw("metadata_checksum ~ '^[a-f0-9]{64}$'"))
]);


export const appBookmarks = marketplace.table("app_bookmarks", {
  appId: uuid("app_id").notNull().references(() => apps.id, { onDelete: "restrict" }),
  canonicalUserId: uuid("canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.appId, t.canonicalUserId], name: "app_bookmarks_pk" }),
  index("app_bookmarks_user_created_idx").on(t.canonicalUserId, t.createdAt),
  index("app_bookmarks_app_created_idx").on(t.appId, t.createdAt)
]);

export const developerFollows = marketplace.table("developer_follows", {
  developerId: uuid("developer_id").notNull().references(() => developers.id, { onDelete: "restrict" }),
  canonicalUserId: uuid("canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  primaryKey({ columns: [t.developerId, t.canonicalUserId], name: "developer_follows_pk" }),
  index("developer_follows_user_created_idx").on(t.canonicalUserId, t.createdAt),
  index("developer_follows_developer_created_idx").on(t.developerId, t.createdAt)
]);

/** Round 10 support operations. The matching SQL migration remains draft-only. */
/** Privacy-minimized, deduplicated marketplace analytics events. */
export const marketplaceAnalyticsEvents = marketplace.table("marketplace_analytics_events", {
  eventId: uuid("event_id").primaryKey(),
  eventName: varchar("event_name", { length: 40 }).notNull(),
  schemaVersion: smallint("schema_version").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  sessionId: varchar("session_id", { length: 128 }),
  canonicalUserId: uuid("canonical_user_id").references(() => canonicalUsers.id, { onDelete: "set null" }),
  appId: uuid("app_id").references(() => apps.id, { onDelete: "set null" }),
  appVersionId: uuid("app_version_id").references(() => appVersions.id, { onDelete: "set null" }),
  platform: varchar("platform", { length: 12 }).notNull(),
  locale: varchar("locale", { length: 35 }).notNull(),
  coarseRegion: varchar("coarse_region", { length: 2 }),
  sourceSurface: varchar("source_surface", { length: 24 }).notNull(),
  campaign: varchar("campaign", { length: 80 }),
  requestId: varchar("request_id", { length: 128 }),
  botClassification: varchar("bot_classification", { length: 12 }).notNull().default("unknown"),
  verificationEvidenceId: uuid("verification_evidence_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("marketplace_analytics_app_occurred_idx").on(t.appId, t.occurredAt),
  index("marketplace_analytics_name_occurred_idx").on(t.eventName, t.occurredAt),
  index("marketplace_analytics_user_occurred_idx").on(t.canonicalUserId, t.occurredAt),
  index("marketplace_analytics_received_idx").on(t.receivedAt),
  check("marketplace_analytics_event_name_check", sql.raw("event_name IN ('impression','detail_view','search','search_result_click','bookmark','follow_developer','outbound_store_click','download_authorized','download_started','download_completed','install_verified','review_submitted','report_submitted','release_published')")),
  check("marketplace_analytics_schema_version_check", sql.raw("schema_version = 1")),
  check("marketplace_analytics_platform_check", sql.raw("platform IN ('android','ios','web','unknown')")),
  check("marketplace_analytics_locale_check", sql.raw("locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'")),
  check("marketplace_analytics_region_check", sql.raw("coarse_region IS NULL OR coarse_region ~ '^[A-Z]{2}$'")),
  check("marketplace_analytics_surface_check", sql.raw("source_surface IN ('home','search','category','collection','app_detail','developer','external','unknown')")),
  check("marketplace_analytics_bot_check", sql.raw("bot_classification IN ('human','suspected','bot','unknown')")),
  check("marketplace_analytics_install_evidence_check", sql.raw("(event_name = 'install_verified' AND verification_evidence_id IS NOT NULL) OR (event_name <> 'install_verified' AND verification_evidence_id IS NULL)"))
]);

/** User-visible notifications and durable email delivery state. */
export const marketplaceNotificationPreferences = marketplace.table("notification_preferences", {
  canonicalUserId: uuid("canonical_user_id").primaryKey().references(() => canonicalUsers.id, { onDelete: "cascade" }),
  emailOptionalEnabled: boolean("email_optional_enabled").notNull().default(false),
  emailFrequency: varchar("email_frequency", { length: 16 }).notNull().default("immediate"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  check("notification_preferences_frequency_check", sql.raw("email_frequency IN ('immediate','daily','weekly')"))
]);

export const marketplaceNotifications = marketplace.table("notifications", {
  id: uuid("id").primaryKey(),
  recipientCanonicalUserId: uuid("recipient_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "cascade" }),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  category: varchar("category", { length: 24 }).notNull(),
  classification: varchar("classification", { length: 16 }).notNull(),
  title: varchar("title", { length: 180 }).notNull(),
  body: varchar("body", { length: 1000 }).notNull(),
  targetPath: varchar("target_path", { length: 500 }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true })
}, (t) => [
  index("marketplace_notifications_recipient_created_idx").on(t.recipientCanonicalUserId, t.createdAt, t.id),
  index("marketplace_notifications_recipient_unread_idx").on(t.recipientCanonicalUserId, t.createdAt).where(sql.raw("read_at IS NULL")),
  uniqueIndex("marketplace_notifications_idempotency_uidx").on(t.idempotencyKey),
  check("marketplace_notifications_event_type_check", sql.raw("event_type ~ '^[a-z][a-z0-9_.-]{1,63}$'")),
  check("marketplace_notifications_category_check", sql.raw("category IN ('security','account','app_update','review','policy','support')")),
  check("marketplace_notifications_classification_check", sql.raw("classification IN ('mandatory','optional')")),
  check("marketplace_notifications_content_check", sql.raw("length(btrim(title)) BETWEEN 1 AND 180 AND length(btrim(body)) BETWEEN 1 AND 1000")),
  check("marketplace_notifications_target_path_check", sql.raw("target_path IS NULL OR (left(target_path, 1) = '/' AND left(target_path, 2) <> '//' AND position('..' in target_path) = 0 AND position('#' in target_path) = 0)"))
]);

export const marketplaceNotificationDeliveries = marketplace.table("notification_deliveries", {
  id: uuid("id").primaryKey(),
  notificationId: uuid("notification_id").notNull().references(() => marketplaceNotifications.id, { onDelete: "cascade" }),
  channel: varchar("channel", { length: 16 }).notNull(),
  frequency: varchar("frequency", { length: 16 }).notNull().default("immediate"),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  attemptCount: integer("attempt_count").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  leaseOwner: varchar("lease_owner", { length: 120 }),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  idempotencyKey: varchar("idempotency_key", { length: 180 }).notNull(),
  providerMessageId: varchar("provider_message_id", { length: 120 }),
  lastErrorCode: varchar("last_error_code", { length: 80 }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("notification_deliveries_notification_channel_uidx").on(t.notificationId, t.channel),
  uniqueIndex("notification_deliveries_idempotency_uidx").on(t.idempotencyKey),
  index("notification_deliveries_pending_idx").on(t.nextAttemptAt, t.createdAt).where(sql.raw("status IN ('pending','processing')")),
  check("notification_deliveries_channel_check", sql.raw("channel IN ('email')")),
  check("notification_deliveries_frequency_check", sql.raw("frequency IN ('immediate','daily','weekly')")),
  check("notification_deliveries_status_check", sql.raw("status IN ('pending','processing','submitted','skipped','dead_letter')")),
  check("notification_deliveries_attempt_count_check", sql.raw("attempt_count >= 0")),
  check("notification_deliveries_lease_check", sql.raw("(status = 'processing' AND lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL) OR (status <> 'processing' AND lease_owner IS NULL AND lease_expires_at IS NULL)"))
]);

/** Staff-only incident command records and append-only incident events. */
export const marketplaceIncidents = marketplace.table("incidents", {
  id: uuid("id").primaryKey(),
  title: varchar("title", { length: 180 }).notNull(),
  summary: text("summary").notNull(),
  incidentType: varchar("incident_type", { length: 24 }).notNull(),
  severity: varchar("severity", { length: 8 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("investigating"),
  impactSummary: varchar("impact_summary", { length: 1000 }),
  commanderStaffPrincipalId: uuid("commander_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  createdByStaffPrincipalId: uuid("created_by_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("marketplace_incidents_idempotency_uidx").on(t.idempotencyKey),
  index("marketplace_incidents_status_severity_created_idx").on(t.status, t.severity, t.createdAt),
  check("marketplace_incidents_type_check", sql.raw("incident_type IN ('availability','security','data_integrity','provider','abuse','release','other')")),
  check("marketplace_incidents_severity_check", sql.raw("severity IN ('sev1','sev2','sev3','sev4')")),
  check("marketplace_incidents_status_check", sql.raw("status IN ('investigating','identified','monitoring','resolved','closed')")),
  check("marketplace_incidents_title_summary_check", sql.raw("length(btrim(title)) BETWEEN 1 AND 180 AND length(btrim(summary)) BETWEEN 8 AND 4000")),
  check("marketplace_incidents_impact_summary_check", sql.raw("impact_summary IS NULL OR length(impact_summary) <= 1000")),
  check("marketplace_incidents_version_check", sql.raw("version >= 1")),
  check("marketplace_incidents_resolved_check", sql.raw("(status IN ('resolved','closed') AND resolved_at IS NOT NULL) OR (status NOT IN ('resolved','closed') AND resolved_at IS NULL)")),
  check("marketplace_incidents_closed_check", sql.raw("(status = 'closed' AND closed_at IS NOT NULL) OR (status <> 'closed' AND closed_at IS NULL)"))
]);

export const marketplaceIncidentEvents = marketplace.table("incident_events", {
  id: uuid("id").primaryKey(),
  incidentId: uuid("incident_id").notNull().references(() => marketplaceIncidents.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").notNull().references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 24 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }).notNull(),
  note: varchar("note", { length: 2000 }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("marketplace_incident_events_incident_created_idx").on(t.incidentId, t.createdAt),
  uniqueIndex("marketplace_incident_events_idempotency_uidx").on(t.incidentId, t.actorStaffPrincipalId, t.idempotencyKey),
  check("marketplace_incident_events_type_check", sql.raw("event_type IN ('created','updated','note_added','resolved','closed')")),
  check("marketplace_incident_events_reason_check", sql.raw("reason_code ~ '^[a-z][a-z0-9_.-]{1,47}$'")),
  check("marketplace_incident_events_note_check", sql.raw("note IS NULL OR length(note) <= 2000")),
  check("marketplace_incident_events_metadata_check", sql.raw("jsonb_typeof(metadata) = 'object'"))
]);

export const supportCases = marketplace.table("support_cases", {
  id: uuid("id").primaryKey(),
  requesterCanonicalUserId: uuid("requester_canonical_user_id").notNull().references(() => canonicalUsers.id, { onDelete: "restrict" }),
  developerId: uuid("developer_id").references(() => developers.id, { onDelete: "restrict" }),
  appId: uuid("app_id").references(() => apps.id, { onDelete: "restrict" }),
  category: varchar("category", { length: 40 }).notNull(),
  priority: varchar("priority", { length: 16 }).notNull().default("normal"),
  status: varchar("status", { length: 20 }).notNull().default("open"),
  privacyClassification: varchar("privacy_classification", { length: 16 }).notNull().default("standard"),
  assignedStaffPrincipalId: uuid("assigned_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  slaDueAt: timestamp("sla_due_at", { withTimezone: true }),
  aggregateVersion: bigint("aggregate_version", { mode: "number" }).notNull().default(1),
  subject: varchar("subject", { length: 180 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true })
}, (t) => [
  index("support_cases_queue_idx").on(t.status, t.priority, t.slaDueAt, t.createdAt),
  index("support_cases_assignee_idx").on(t.assignedStaffPrincipalId, t.status, t.updatedAt),
  index("support_cases_requester_idx").on(t.requesterCanonicalUserId, t.createdAt),
  check("support_cases_priority_check", sql.raw("priority IN ('low','normal','high','urgent')")),
  check("support_cases_status_check", sql.raw("status IN ('open','in_progress','waiting_requester','waiting_internal','escalated','resolved','closed')")),
  check("support_cases_privacy_check", sql.raw("privacy_classification IN ('standard','restricted')")),
  check("support_cases_version_check", sql.raw("aggregate_version > 0")),
  check("support_cases_subject_check", sql.raw("length(trim(subject)) BETWEEN 1 AND 180")),
  check("support_cases_app_developer_scope_check", sql.raw("app_id IS NULL OR developer_id IS NOT NULL"))
]);

export const supportCaseMessages = marketplace.table("support_case_messages", {
  id: uuid("id").primaryKey(),
  caseId: uuid("case_id").notNull().references(() => supportCases.id, { onDelete: "restrict" }),
  authorKind: varchar("author_kind", { length: 12 }).notNull(),
  authorCanonicalUserId: uuid("author_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  authorStaffPrincipalId: uuid("author_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  visibility: varchar("visibility", { length: 12 }).notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  index("support_case_messages_case_created_idx").on(t.caseId, t.createdAt, t.id),
  check("support_case_messages_author_kind_check", sql.raw("author_kind IN ('requester','staff','system')")),
  check("support_case_messages_visibility_check", sql.raw("visibility IN ('requester','internal')")),
  check("support_case_messages_body_check", sql.raw("length(trim(body)) BETWEEN 1 AND 8000")),
  check("support_case_messages_author_check", sql.raw("(author_kind = 'requester' AND author_canonical_user_id IS NOT NULL AND author_staff_principal_id IS NULL AND visibility = 'requester') OR (author_kind = 'staff' AND author_staff_principal_id IS NOT NULL AND author_canonical_user_id IS NULL) OR (author_kind = 'system' AND author_canonical_user_id IS NULL AND author_staff_principal_id IS NULL)"))
]);

export const supportCaseEvents = marketplace.table("support_case_events", {
  id: uuid("id").primaryKey(),
  caseId: uuid("case_id").notNull().references(() => supportCases.id, { onDelete: "restrict" }),
  actorKind: varchar("actor_kind", { length: 12 }).notNull(),
  actorCanonicalUserId: uuid("actor_canonical_user_id").references(() => canonicalUsers.id, { onDelete: "restrict" }),
  actorStaffPrincipalId: uuid("actor_staff_principal_id").references(() => staffPrincipals.id, { onDelete: "restrict" }),
  eventType: varchar("event_type", { length: 40 }).notNull(),
  reasonCode: varchar("reason_code", { length: 48 }),
  requestId: varchar("request_id", { length: 128 }),
  idempotencyKey: varchar("idempotency_key", { length: 128 }),
  fromVersion: bigint("from_version", { mode: "number" }),
  toVersion: bigint("to_version", { mode: "number" }).notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (t) => [
  uniqueIndex("support_case_events_idempotency_uidx").on(t.caseId, t.idempotencyKey).where(sql.raw("idempotency_key IS NOT NULL")),
  uniqueIndex("support_case_events_requester_create_idempotency_uidx").on(t.actorCanonicalUserId, t.idempotencyKey).where(sql.raw("actor_kind = 'requester' AND event_type = 'case_created' AND idempotency_key IS NOT NULL")),
  index("support_case_events_case_created_idx").on(t.caseId, t.createdAt, t.id),
  check("support_case_events_version_check", sql.raw("to_version > 0 AND (from_version IS NULL OR to_version > from_version)"))
]);

export const marketplaceSchema = {
  googlePlayOAuthAttempts,
  googlePlayCredentials,
  developers,
  developerMemberships,
  developerInvitations,
  categories,
  categoryLocalizations,
  apps,
  appListingRevisions,
  appListingSubmissions,
  appListingReviewAssignments,
  appListingReviewEvents,
  appListingAppeals,
  appListingAppealEvents,
  appListingReports,
  appListingReportEvents,
  appListingSubmissionRevisions,
  appListingRevisionCategories,
  appListingRevisionMedia,
  listingMediaObjectVersions,
  listingMediaUploadSessions,
  listingMediaUploadParts,
  listingMediaScanEvidence,
  appListingPlatformTargets,
  appVersions,
  storageObjectVersions,
  appArtifactUploadSessions,
  appArtifactUploadParts,
  appArtifactScanRuns,
  appArtifactScanProviderJobs,
  appArtifactScanProviderEvidence,
  appArtifactScanProviderHealth,
  appArtifacts,
  distributionSources,
  reviews,
  reviewRevisions,
  reviewModerationAssignments,
  reviewModerationEvents,
  reviewAppeals,
  reviewAppealEvents,
  reviewEnforcementRequests,
  publisherResponses,
  publisherResponseRevisions,
  appBookmarks,
  developerFollows,
  reviewVotes,
  appRatingAggregates,
  moderationCases,
  auditEvents,
  domainOutbox,
  projectionEventReceipts,
  projectionAggregateWatermarks,
  marketplaceAnalyticsEvents,
  marketplaceNotificationPreferences,
  marketplaceNotifications,
  marketplaceNotificationDeliveries,
  marketplaceIncidents,
  marketplaceIncidentEvents,
  supportCases,
  supportCaseMessages,
  supportCaseEvents
};