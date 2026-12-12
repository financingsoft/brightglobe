import { and, desc, eq, gt, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appListingReportEvents,
  appListingReports,
  appListingRevisions,
  appListingRevisionCategories,
  apps,
  categories,
  developers,
  domainOutbox,
  marketplaceAnalyticsEvents
} from "../db/marketplace-schema.js";
import { canonicalUsers, staffAuditEvents } from "../db/schema.js";
import { appendTamperEvidentStaffAuditEvent, type StaffAuditKeyring } from "../staff-audit-chain.js";
import { createUuidV7, isUuidV7 } from "../identity/ids.js";
import { buildTrustedMarketplaceAnalyticsEvent } from "../marketplace/round-10-analytics-event.js";

export type MarketplaceListingReportType =
  | "copyright" | "trademark" | "impersonation" | "privacy" | "security" | "policy" | "other";

export interface CopyrightNoticeInput {
  [key: string]: unknown;
  claimantName: string;
  claimantEmail: string;
  claimantPhone: string;
  claimantAddress: string;
  copyrightedWork: string;
  infringingMaterial: string;
  goodFaithStatement: boolean;
  accuracyStatement: boolean;
  authorityStatement: boolean;
  electronicSignature: string;
}

export type MarketplaceReportErrorCode =
  | "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT"
  | "IDEMPOTENCY_CONFLICT" | "ALREADY_ASSIGNED" | "NOT_ASSIGNED"
  | "INVALID_STATE" | "FOUR_EYES_REQUIRED" | "RATE_LIMITED";

export class MarketplaceReportError extends Error {
  constructor(readonly code: MarketplaceReportErrorCode, message: string) {
    super(message);
    this.name = "MarketplaceReportError";
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + stableJson(item)).join(",") + "}";
  }
  return JSON.stringify(value);
}

function normalizedText(value: unknown, min: number, max: number): string {
  if (typeof value !== "string") throw new MarketplaceReportError("INVALID_INPUT", "A required text field is missing.");
  const result = value.trim();
  if (result.length < min || result.length > max) {
    throw new MarketplaceReportError("INVALID_INPUT", "A text field is outside its supported length.");
  }
  return result;
}

function validateCopyrightNotice(value: unknown): CopyrightNoticeInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MarketplaceReportError("INVALID_INPUT", "A complete copyright notice is required for copyright reports.");
  }
  const notice = value as Record<string, unknown>;
  if (notice.goodFaithStatement !== true || notice.accuracyStatement !== true || notice.authorityStatement !== true) {
    throw new MarketplaceReportError("INVALID_INPUT", "Copyright notices require the good-faith, accuracy and authority declarations.");
  }
  const claimantEmail = normalizedText(notice.claimantEmail, 5, 320);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claimantEmail)) {
    throw new MarketplaceReportError("INVALID_INPUT", "A valid claimant contact email is required.");
  }
  return {
    claimantName: normalizedText(notice.claimantName, 2, 200),
    claimantEmail,
    claimantPhone: normalizedText(notice.claimantPhone, 5, 40),
    claimantAddress: normalizedText(notice.claimantAddress, 5, 2000),
    copyrightedWork: normalizedText(notice.copyrightedWork, 10, 4000),
    infringingMaterial: normalizedText(notice.infringingMaterial, 10, 4000),
    goodFaithStatement: true,
    accuracyStatement: true,
    authorityStatement: true,
    electronicSignature: normalizedText(notice.electronicSignature, 2, 200)
  };
}

function validateEvidence(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MarketplaceReportError("INVALID_INPUT", "Evidence must be a JSON object.");
  }
  const result = value as Record<string, unknown>;
  if (new TextEncoder().encode(stableJson(result)).byteLength > 16 * 1024) {
    throw new MarketplaceReportError("INVALID_INPUT", "Evidence metadata exceeds the 16 KiB limit.");
  }
  return result;
}

function validateIdempotencyKey(value: string): string {
  const key = value.trim();
  if (key.length < 16 || key.length > 128) {
    throw new MarketplaceReportError("INVALID_INPUT", "A 16–128 character Idempotency-Key is required.");
  }
  return key;
}

function validateReasonCode(value: string): string {
  const code = value.trim();
  if (!/^[a-z][a-z0-9_.-]{1,47}$/.test(code)) {
    throw new MarketplaceReportError("INVALID_INPUT", "The report reason code is invalid.");
  }
  return code;
}

export async function submitMarketplaceListingReport(
  db: Database,
  input: {
    appId: string;
    revisionId?: string | null;
    reporterCanonicalUserId: string;
    reportType: MarketplaceListingReportType;
    reasonCode: string;
    details: string;
    evidence?: Record<string, unknown>;
    copyrightNotice?: CopyrightNoticeInput;
    idempotencyKey: string;
    now?: Date;
  }
): Promise<{ reportId: string; status: string; replayed: boolean }> {
  const now = input.now ?? new Date();
  if (!isUuidV7(input.appId) || !isUuidV7(input.reporterCanonicalUserId) ||
      (input.revisionId !== undefined && input.revisionId !== null && !isUuidV7(input.revisionId)) ||
      Number.isNaN(now.getTime()) ||
      !["copyright", "trademark", "impersonation", "privacy", "security", "policy", "other"].includes(input.reportType)) {
    throw new MarketplaceReportError("INVALID_INPUT", "A valid app, reporter, report type and timestamp are required.");
  }
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  const reasonCode = validateReasonCode(input.reasonCode);
  const details = normalizedText(input.details, 20, 10000);
  const evidence = validateEvidence(input.evidence);
  const copyrightNotice = input.reportType === "copyright"
    ? validateCopyrightNotice(input.copyrightNotice)
    : null;
  if (input.reportType !== "copyright" && input.copyrightNotice !== undefined) {
    throw new MarketplaceReportError("INVALID_INPUT", "Copyright notice fields are accepted only for copyright reports.");
  }

  return db.transaction(async (tx) => {
    const [reporter] = await tx.select({ id: canonicalUsers.id, status: canonicalUsers.status }).from(canonicalUsers)
      .where(eq(canonicalUsers.id, input.reporterCanonicalUserId))
      .for("update")
      .limit(1);
    if (!reporter || reporter.status !== "active") throw new MarketplaceReportError("FORBIDDEN", "The reporter identity is not active.");

    const [existing] = await tx.select().from(appListingReports)
      .where(and(
        eq(appListingReports.reporterCanonicalUserId, input.reporterCanonicalUserId),
        eq(appListingReports.idempotencyKey, idempotencyKey)
      )).limit(1);
    if (existing) {
      const same = existing.appId === input.appId &&
        existing.revisionId === (input.revisionId ?? null) &&
        existing.reportType === input.reportType &&
        existing.reasonCode === reasonCode &&
        existing.details === details &&
        stableJson(existing.evidence) === stableJson(evidence) &&
        stableJson(existing.copyrightNotice) === stableJson(copyrightNotice);
      if (!same) throw new MarketplaceReportError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different report.");
      return { reportId: existing.id, status: existing.status, replayed: true };
    }

    const recentReports = await tx.select({ id: appListingReports.id }).from(appListingReports)
      .where(and(
        eq(appListingReports.reporterCanonicalUserId, input.reporterCanonicalUserId),
        gt(appListingReports.createdAt, new Date(now.getTime() - 24 * 60 * 60 * 1000))
      )).limit(10);
    if (recentReports.length >= 10) {
      throw new MarketplaceReportError("RATE_LIMITED", "The daily report submission limit has been reached.");
    }

    const [app] = await tx.select({ id: apps.id, status: apps.status })
      .from(apps).where(eq(apps.id, input.appId)).limit(1);
    if (!app || app.status !== "published") {
      throw new MarketplaceReportError("NOT_FOUND", "Only a currently published app can be reported.");
    }
    if (input.revisionId) {
      const [revision] = await tx.select({ id: appListingRevisions.id }).from(appListingRevisions)
        .where(and(
          eq(appListingRevisions.id, input.revisionId),
          eq(appListingRevisions.appId, input.appId),
          eq(appListingRevisions.status, "published")
        )).limit(1);
      if (!revision) throw new MarketplaceReportError("NOT_FOUND", "The published listing revision was not found.");
    }

    const [active] = await tx.select({ id: appListingReports.id }).from(appListingReports)
      .where(and(
        eq(appListingReports.appId, input.appId),
        eq(appListingReports.reporterCanonicalUserId, input.reporterCanonicalUserId),
        eq(appListingReports.reportType, input.reportType),
        inArray(appListingReports.status, ["open", "in_review"])
      )).limit(1);
    if (active) throw new MarketplaceReportError("CONFLICT", "An active report of this type already exists for this app.");

    const reportId = createUuidV7(now.getTime());
    await tx.insert(appListingReports).values({
      id: reportId,
      appId: input.appId,
      revisionId: input.revisionId ?? null,
      reporterCanonicalUserId: input.reporterCanonicalUserId,
      reportType: input.reportType,
      reasonCode,
      details,
      evidence,
      copyrightNotice,
      idempotencyKey,
      status: "open",
      createdAt: now,
      updatedAt: now
    });
    await tx.insert(appListingReportEvents).values({
      id: createUuidV7(now.getTime() + 1),
      reportId,
      actorType: "reporter",
      actorCanonicalUserId: input.reporterCanonicalUserId,
      eventType: "opened",
      reasonCode,
      note: details,
      evidence: { reportType: input.reportType },
      idempotencyKey,
      createdAt: now
    });
    await tx.insert(marketplaceAnalyticsEvents).values(buildTrustedMarketplaceAnalyticsEvent({
      eventId: createUuidV7(now.getTime() + 2),
      eventName: "report_submitted",
      occurredAt: now,
      canonicalUserId: input.reporterCanonicalUserId,
      appId: input.appId
    }));
    return { reportId, status: "open", replayed: false };
  });
}

export async function getMarketplaceListingReportForReporter(
  db: Database,
  input: { reportId: string; reporterCanonicalUserId: string }
) {
  if (!isUuidV7(input.reportId) || !isUuidV7(input.reporterCanonicalUserId)) {
    throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
  }
  const [report] = await db.select({
    id: appListingReports.id,
    appId: appListingReports.appId,
    revisionId: appListingReports.revisionId,
    reportType: appListingReports.reportType,
    reasonCode: appListingReports.reasonCode,
    status: appListingReports.status,
    assignedToStaffPrincipalId: appListingReports.assignedToStaffPrincipalId,
    decisionCode: appListingReports.decisionCode,
    createdAt: appListingReports.createdAt,
    resolvedAt: appListingReports.resolvedAt
  }).from(appListingReports).where(and(
    eq(appListingReports.id, input.reportId),
    eq(appListingReports.reporterCanonicalUserId, input.reporterCanonicalUserId)
  )).limit(1);
  if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
  return report;
}

function validateStaffInput(reportId: string, staffPrincipalId: string, now: Date) {
  if (!isUuidV7(reportId) || !isUuidV7(staffPrincipalId) || Number.isNaN(now.getTime())) {
    throw new MarketplaceReportError("INVALID_INPUT", "A valid report, staff principal and timestamp are required.");
  }
}

function validateDecisionInput(idempotencyKey: string, reasonCode: string, note: string) {
  return {
    idempotencyKey: validateIdempotencyKey(idempotencyKey),
    reasonCode: validateReasonCode(reasonCode),
    note: normalizedText(note, 8, 10000)
  };
}

async function replayStaffEvent(tx: Parameters<Parameters<Database["transaction"]>[0]>[0], reportId: string, staffPrincipalId: string, idempotencyKey: string, eventType: string, reasonCode: string, note: string) {
  const [event] = await tx.select().from(appListingReportEvents).where(and(
    eq(appListingReportEvents.reportId, reportId),
    eq(appListingReportEvents.actorStaffPrincipalId, staffPrincipalId),
    eq(appListingReportEvents.idempotencyKey, idempotencyKey)
  )).limit(1);
  if (!event) return null;
  if (event.eventType !== eventType || event.reasonCode !== reasonCode || event.note !== note) {
    throw new MarketplaceReportError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different report action.");
  }
  return event;
}

async function requireReportFinding(
  tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
  reportId: string,
  reviewerStaffPrincipalId: string
) {
  const [finding] = await tx.select({ id: appListingReportEvents.id }).from(appListingReportEvents)
    .where(and(
      eq(appListingReportEvents.reportId, reportId),
      eq(appListingReportEvents.actorStaffPrincipalId, reviewerStaffPrincipalId),
      eq(appListingReportEvents.eventType, "finding")
    )).limit(1);
  if (!finding) {
    throw new MarketplaceReportError("INVALID_STATE", "The assigned reviewer must record at least one finding before a report can be resolved.");
  }
}

async function appendStaffAudit(tx: unknown, input: {
  staffPrincipalId: string; action: string; reportId: string; appId: string; reason: string; now: Date;
}, keyring: StaffAuditKeyring) {
  await appendTamperEvidentStaffAuditEvent(tx, keyring, {
    actorStaffId: input.staffPrincipalId,
    action: input.action,
    reason: input.reason,
    metadata: { reportId: input.reportId, appId: input.appId },
    now: input.now
  });
}

export async function claimMarketplaceListingReport(
  db: Database,
  input: { reportId: string; staffPrincipalId: string; idempotencyKey: string; now?: Date; auditKeyring: StaffAuditKeyring }
) {
  const now = input.now ?? new Date();
  validateStaffInput(input.reportId, input.staffPrincipalId, now);
  const idempotencyKey = validateIdempotencyKey(input.idempotencyKey);
  return db.transaction(async (tx) => {
    const [report] = await tx.select().from(appListingReports).where(eq(appListingReports.id, input.reportId))
      .limit(1).for("update");
    if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
    const replay = await replayStaffEvent(tx, report.id, input.staffPrincipalId, idempotencyKey, "assigned", "report.claimed", "Report claimed for independent review.");
    if (replay) return { reportId: report.id, status: report.status, assignedToStaffPrincipalId: report.assignedToStaffPrincipalId ?? input.staffPrincipalId, replayed: true };
    if (report.status !== "open") throw new MarketplaceReportError("ALREADY_ASSIGNED", "The report is no longer available to claim.");
    await tx.update(appListingReports).set({
      status: "in_review",
      assignedToStaffPrincipalId: input.staffPrincipalId,
      updatedAt: now
    }).where(eq(appListingReports.id, report.id));
    await tx.insert(appListingReportEvents).values({
      id: createUuidV7(now.getTime()),
      reportId: report.id,
      actorType: "staff",
      actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "assigned",
      reasonCode: "report.claimed",
      note: "Report claimed for independent review.",
      evidence: {},
      idempotencyKey,
      createdAt: now
    });
    await appendStaffAudit(tx, {
      staffPrincipalId: input.staffPrincipalId, action: "globe.play.report.claim",
      reportId: report.id, appId: report.appId, reason: "Claimed a Globe Play user report.", now
    }, input.auditKeyring);
    return { reportId: report.id, status: "in_review" as const, assignedToStaffPrincipalId: input.staffPrincipalId, replayed: false };
  });
}

export async function recordMarketplaceListingReportFinding(
  db: Database,
  input: { reportId: string; staffPrincipalId: string; idempotencyKey: string; reasonCode: string; note: string; evidence?: Record<string, unknown>; now?: Date; auditKeyring: StaffAuditKeyring }
) {
  const now = input.now ?? new Date();
  validateStaffInput(input.reportId, input.staffPrincipalId, now);
  const decision = validateDecisionInput(input.idempotencyKey, input.reasonCode, input.note);
  const evidence = validateEvidence(input.evidence);
  return db.transaction(async (tx) => {
    const [report] = await tx.select().from(appListingReports).where(eq(appListingReports.id, input.reportId))
      .limit(1).for("update");
    if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
    const replay = await replayStaffEvent(tx, report.id, input.staffPrincipalId, decision.idempotencyKey, "finding", decision.reasonCode, decision.note);
    if (replay) return { reportId: report.id, eventId: replay.id, replayed: true };
    if (report.status !== "in_review" || report.assignedToStaffPrincipalId !== input.staffPrincipalId) {
      throw new MarketplaceReportError("NOT_ASSIGNED", "Only the assigned reviewer may append findings.");
    }
    const eventId = createUuidV7(now.getTime());
    await tx.insert(appListingReportEvents).values({
      id: eventId, reportId: report.id, actorType: "staff", actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "finding", reasonCode: decision.reasonCode, note: decision.note, evidence, idempotencyKey: decision.idempotencyKey, createdAt: now
    });
    await appendStaffAudit(tx, {
      staffPrincipalId: input.staffPrincipalId, action: "globe.play.report.finding",
      reportId: report.id, appId: report.appId, reason: decision.note, now
    }, input.auditKeyring);
    return { reportId: report.id, eventId, replayed: false };
  });
}

export async function dismissMarketplaceListingReport(
  db: Database,
  input: { reportId: string; staffPrincipalId: string; idempotencyKey: string; reasonCode: string; note: string; now?: Date; auditKeyring: StaffAuditKeyring }
) {
  const now = input.now ?? new Date();
  validateStaffInput(input.reportId, input.staffPrincipalId, now);
  const decision = validateDecisionInput(input.idempotencyKey, input.reasonCode, input.note);
  return db.transaction(async (tx) => {
    const [report] = await tx.select().from(appListingReports).where(eq(appListingReports.id, input.reportId))
      .limit(1).for("update");
    if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
    const replay = await replayStaffEvent(tx, report.id, input.staffPrincipalId, decision.idempotencyKey, "dismissed", decision.reasonCode, decision.note);
    if (replay) return { reportId: report.id, status: "dismissed" as const, replayed: true };
    if (report.status !== "in_review" || report.assignedToStaffPrincipalId !== input.staffPrincipalId) {
      throw new MarketplaceReportError("NOT_ASSIGNED", "Only the assigned reviewer may dismiss this report.");
    }
    await requireReportFinding(tx, report.id, input.staffPrincipalId);
    await tx.update(appListingReports).set({
      status: "dismissed", decisionCode: decision.reasonCode, decisionNote: decision.note,
      resolvedByStaffPrincipalId: input.staffPrincipalId, resolvedAt: now, updatedAt: now
    }).where(eq(appListingReports.id, report.id));
    await tx.insert(appListingReportEvents).values({
      id: createUuidV7(now.getTime()), reportId: report.id, actorType: "staff",
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "dismissed",
      reasonCode: decision.reasonCode, note: decision.note, evidence: {}, idempotencyKey: decision.idempotencyKey, createdAt: now
    });
    await appendStaffAudit(tx, {
      staffPrincipalId: input.staffPrincipalId, action: "globe.play.report.dismiss",
      reportId: report.id, appId: report.appId, reason: decision.note, now
    }, input.auditKeyring);
    return { reportId: report.id, status: "dismissed" as const, replayed: false };
  });
}

export async function executeMarketplaceListingTakedown(
  db: Database,
  input: { reportId: string; staffPrincipalId: string; idempotencyKey: string; reasonCode: string; note: string; now?: Date; auditKeyring: StaffAuditKeyring }
) {
  const now = input.now ?? new Date();
  validateStaffInput(input.reportId, input.staffPrincipalId, now);
  const decision = validateDecisionInput(input.idempotencyKey, input.reasonCode, input.note);
  return db.transaction(async (tx) => {
    const [report] = await tx.select().from(appListingReports).where(eq(appListingReports.id, input.reportId))
      .limit(1).for("update");
    if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
    const replay = await replayStaffEvent(tx, report.id, input.staffPrincipalId, decision.idempotencyKey, "takedown", decision.reasonCode, decision.note);
    if (replay) return { reportId: report.id, status: "actioned" as const, replayed: true };
    if (report.status !== "in_review") throw new MarketplaceReportError("INVALID_STATE", "Only an actively reviewed report can trigger takedown.");
    if (!report.assignedToStaffPrincipalId || report.assignedToStaffPrincipalId === input.staffPrincipalId) {
      throw new MarketplaceReportError("FOUR_EYES_REQUIRED", "The takedown approver must differ from the assigned report reviewer.");
    }
    await requireReportFinding(tx, report.id, report.assignedToStaffPrincipalId);
    const [app] = await tx.select().from(apps).where(eq(apps.id, report.appId)).limit(1).for("update");
    if (!app || app.status !== "published" || app.takedownReportId !== null) {
      throw new MarketplaceReportError("INVALID_STATE", "The app is not in a state that permits this takedown.");
    }
    const [publisher] = await tx.select({ slug: developers.slug }).from(developers)
      .where(eq(developers.id, app.developerId)).limit(1);
    const publishedRevisions = await tx.select({
      id: appListingRevisions.id,
      contentLocale: appListingRevisions.contentLocale
    }).from(appListingRevisions).where(and(
      eq(appListingRevisions.appId, app.id),
      eq(appListingRevisions.status, "published")
    ));
    if (!publisher || publishedRevisions.length === 0 ||
        publishedRevisions.some((revision) => !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(revision.contentLocale))) {
      throw new MarketplaceReportError("INVALID_STATE", "The published listing projection identity or locale is incomplete.");
    }
    const categoryRows = await tx.select({ slug: categories.slug })
      .from(appListingRevisionCategories)
      .innerJoin(categories, eq(appListingRevisionCategories.categoryId, categories.id))
      .where(inArray(appListingRevisionCategories.revisionId, publishedRevisions.map((revision) => revision.id)));
    const locale = publishedRevisions[0]!.contentLocale;
    const invalidationTags = [...new Set([
      "app:" + app.slug,
      "app:" + app.slug + ":reviews",
      "app:" + app.slug + ":rating",
      ...publishedRevisions.map((revision) => "locale:" + revision.contentLocale.toLowerCase()),
      "developer:" + publisher.slug,
      ...categoryRows.map((category) => "category:" + category.slug)
    ])];
    await tx.update(appListingReports).set({
      status: "actioned", decisionCode: decision.reasonCode, decisionNote: decision.note,
      resolvedByStaffPrincipalId: input.staffPrincipalId, resolvedAt: now,
      takedownAt: now, takedownByStaffPrincipalId: input.staffPrincipalId, updatedAt: now
    }).where(eq(appListingReports.id, report.id));
    const nextVersion = app.aggregateVersion + 1;
    await tx.update(apps).set({
      status: "suspended", takedownReportId: report.id, aggregateVersion: nextVersion, updatedAt: now
    }).where(eq(apps.id, app.id));
    const eventId = createUuidV7(now.getTime() + 1);
    await tx.insert(domainOutbox).values({
      eventId, eventType: "app.projection.delete.v1", schemaVersion: 1,
      aggregateType: "app", aggregateId: app.id, aggregateVersion: nextVersion,
      payload: { slug: app.slug, locale },
      invalidationTags,
      occurredAt: now, availableAt: now, createdAt: now
    });
    await tx.insert(appListingReportEvents).values({
      id: createUuidV7(now.getTime() + 2), reportId: report.id, actorType: "staff",
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "takedown",
      reasonCode: decision.reasonCode, note: decision.note, evidence: { appId: app.id, aggregateVersion: nextVersion },
      idempotencyKey: decision.idempotencyKey, createdAt: now
    });
    await appendStaffAudit(tx, {
      staffPrincipalId: input.staffPrincipalId, action: "globe.play.listing.takedown",
      reportId: report.id, appId: app.id, reason: decision.note, now
    }, input.auditKeyring);
    return { reportId: report.id, appId: app.id, status: "actioned" as const, aggregateVersion: nextVersion, replayed: false };
  });
}

export type MarketplaceListingReportQueue = "reports" | "copyright" | "takedowns";

export async function listMarketplaceListingReports(
  db: Database,
  limit = 50,
  queue: MarketplaceListingReportQueue = "reports",
  assignment: "all" | "mine" | "assigned" | "unassigned" = "all",
  staffPrincipalId?: string
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new MarketplaceReportError("INVALID_INPUT", "Limit must be an integer between 1 and 100.");
  }
  if (!["reports", "copyright", "takedowns"].includes(queue)) {
    throw new MarketplaceReportError("INVALID_INPUT", "The report queue is invalid.");
  }
  if (!["all", "mine", "assigned", "unassigned"].includes(assignment) ||
      (assignment === "mine" && (typeof staffPrincipalId !== "string" || !isUuidV7(staffPrincipalId)))) {
    throw new MarketplaceReportError("INVALID_INPUT", "The assignment filter is invalid.");
  }
  const assignmentCondition = assignment === "mine"
    ? eq(appListingReports.assignedToStaffPrincipalId, staffPrincipalId!)
    : assignment === "assigned"
      ? isNotNull(appListingReports.assignedToStaffPrincipalId)
      : assignment === "unassigned"
        ? isNull(appListingReports.assignedToStaffPrincipalId)
        : undefined;
  const queueCondition = queue === "takedowns"
    ? and(eq(appListingReports.status, "actioned"), isNotNull(appListingReports.takedownAt))
    : and(
        inArray(appListingReports.status, ["open", "in_review"]),
        queue === "copyright"
          ? eq(appListingReports.reportType, "copyright")
          : ne(appListingReports.reportType, "copyright")
      );
  const rows = await db.select({
    id: appListingReports.id, appId: appListingReports.appId, revisionId: appListingReports.revisionId,
    reportType: appListingReports.reportType, reasonCode: appListingReports.reasonCode,
    status: appListingReports.status, assignedToStaffPrincipalId: appListingReports.assignedToStaffPrincipalId,
    createdAt: appListingReports.createdAt, takedownAt: appListingReports.takedownAt
  }).from(appListingReports)
    .where(and(queueCondition, assignmentCondition))
    .orderBy(desc(appListingReports.createdAt), desc(appListingReports.id)).limit(limit);
  return rows.map(({ assignedToStaffPrincipalId, ...report }) => ({
    ...report,
    assigned: assignedToStaffPrincipalId !== null
  }));
}

export async function isMarketplaceListingReportAssignedToStaff(
  db: Database,
  reportId: string,
  staffPrincipalId: string
): Promise<boolean> {
  if (!isUuidV7(reportId) || !isUuidV7(staffPrincipalId)) return false;
  const [assignment] = await db.select({ id: appListingReports.id })
    .from(appListingReports)
    .where(and(
      eq(appListingReports.id, reportId),
      eq(appListingReports.assignedToStaffPrincipalId, staffPrincipalId),
      inArray(appListingReports.status, ["open", "in_review"])
    ))
    .limit(1);
  return Boolean(assignment);
}

export async function getMarketplaceListingReportForStaff(
  db: Database,
  reportId: string,
  access: {
    includeEvidence: boolean;
    includeCopyrightNotice: boolean;
    staffPrincipalId: string;
  }
) {
  if (!isUuidV7(reportId)) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
  const [report] = await db.select({
    id: appListingReports.id,
    appId: appListingReports.appId,
    revisionId: appListingReports.revisionId,
    reportType: appListingReports.reportType,
    reasonCode: appListingReports.reasonCode,
    details: appListingReports.details,
    ...(access.includeEvidence ? { evidence: appListingReports.evidence } : {}),
    ...(access.includeCopyrightNotice ? { copyrightNotice: appListingReports.copyrightNotice } : {}),
    status: appListingReports.status,
    assignedToStaffPrincipalId: appListingReports.assignedToStaffPrincipalId,
    decisionCode: appListingReports.decisionCode,
    decisionNote: appListingReports.decisionNote,
    resolvedAt: appListingReports.resolvedAt,
    takedownAt: appListingReports.takedownAt,
    restoredAt: appListingReports.restoredAt,
    createdAt: appListingReports.createdAt,
    updatedAt: appListingReports.updatedAt
  }).from(appListingReports).where(eq(appListingReports.id, reportId)).limit(1);
  if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
  const events = await db.select({
    id: appListingReportEvents.id,
    eventType: appListingReportEvents.eventType,
    reasonCode: appListingReportEvents.reasonCode,
    note: appListingReportEvents.note,
    ...(access.includeEvidence ? { evidence: appListingReportEvents.evidence } : {}),
    createdAt: appListingReportEvents.createdAt
  }).from(appListingReportEvents)
    .where(eq(appListingReportEvents.reportId, reportId))
    .orderBy(desc(appListingReportEvents.createdAt)).limit(100);
  const { assignedToStaffPrincipalId, ...safeReport } = report;
  return {
    ...safeReport,
    assigned: assignedToStaffPrincipalId !== null,
    assignedToCurrentStaff: assignedToStaffPrincipalId === access.staffPrincipalId,
    events
  };
}
