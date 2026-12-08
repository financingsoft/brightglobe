import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appListingReportEvents,
  appListingReports,
  appListingRevisions,
  apps,
  domainOutbox
} from "../db/marketplace-schema.js";
import { canonicalUsers, staffAuditEvents } from "../db/schema.js";
import { createUuidV7, isUuidV7 } from "../identity/ids.js";

export type MarketplaceListingReportType =
  | "copyright" | "trademark" | "impersonation" | "privacy" | "security" | "policy" | "other";

export interface CopyrightNoticeInput {
  claimantName: string;
  claimantEmail: string;
  claimantPhone: string;
  claimantAddress: string;
  copyrightedWork: string;
  infringingMaterial: string;
  goodFaithStatement: true;
  accuracyStatement: true;
  authorityStatement: true;
  electronicSignature: string;
}

export type MarketplaceReportErrorCode =
  | "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT"
  | "IDEMPOTENCY_CONFLICT" | "ALREADY_ASSIGNED" | "NOT_ASSIGNED"
  | "INVALID_STATE" | "FOUR_EYES_REQUIRED";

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
  return {
    claimantName: normalizedText(notice.claimantName, 2, 200),
    claimantEmail: normalizedText(notice.claimantEmail, 5, 320),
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
    const [reporter] = await tx.select({ id: canonicalUsers.id }).from(canonicalUsers)
      .where(eq(canonicalUsers.id, input.reporterCanonicalUserId))
      .for("update")
      .limit(1);
    if (!reporter) throw new MarketplaceReportError("FORBIDDEN", "The reporter identity is not active.");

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

    const reportId = createUuidV7(now.getTime());
    try {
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
    } catch (error) {
      const [active] = await tx.select({ id: appListingReports.id }).from(appListingReports)
        .where(and(
          eq(appListingReports.appId, input.appId),
          eq(appListingReports.reporterCanonicalUserId, input.reporterCanonicalUserId),
          eq(appListingReports.reportType, input.reportType),
          inArray(appListingReports.status, ["open", "in_review"])
        )).limit(1);
      if (active) throw new MarketplaceReportError("CONFLICT", "An active report of this type already exists for this app.");
      throw error;
    }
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
    decisionCode: appListingReports.decisionCode,
    decisionNote: appListingReports.decisionNote,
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
    eq(appListingReportEvents.idempotencyKey, idempotencyKey),
    eq(appListingReportEvents.eventType, eventType)
  )).limit(1);
  if (!event) return null;
  if (event.reasonCode !== reasonCode || event.note !== note) {
    throw new MarketplaceReportError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different report action.");
  }
  return event;
}

async function appendStaffAudit(tx: Parameters<Parameters<Database["transaction"]>[0]>[0], input: {
  staffPrincipalId: string; action: string; reportId: string; appId: string; reason: string; now: Date;
}) {
  await tx.insert(staffAuditEvents).values({
    id: createUuidV7(input.now.getTime() + 2),
    actorStaffId: input.staffPrincipalId,
    action: input.action,
    reason: input.reason,
    metadata: { reportId: input.reportId, appId: input.appId },
    createdAt: input.now
  });
}

export async function claimMarketplaceListingReport(
  db: Database,
  input: { reportId: string; staffPrincipalId: string; now?: Date }
) {
  const now = input.now ?? new Date();
  validateStaffInput(input.reportId, input.staffPrincipalId, now);
  return db.transaction(async (tx) => {
    const [report] = await tx.select().from(appListingReports).where(eq(appListingReports.id, input.reportId))
      .for("update").limit(1);
    if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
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
      createdAt: now
    });
    await appendStaffAudit(tx, {
      staffPrincipalId: input.staffPrincipalId, action: "globe.play.report.claim",
      reportId: report.id, appId: report.appId, reason: "Claimed a Globe Play user report.", now
    });
    return { reportId: report.id, status: "in_review" as const, assignedToStaffPrincipalId: input.staffPrincipalId };
  });
}

export async function recordMarketplaceListingReportFinding(
  db: Database,
  input: { reportId: string; staffPrincipalId: string; idempotencyKey: string; reasonCode: string; note: string; evidence?: Record<string, unknown>; now?: Date }
) {
  const now = input.now ?? new Date();
  validateStaffInput(input.reportId, input.staffPrincipalId, now);
  const decision = validateDecisionInput(input.idempotencyKey, input.reasonCode, input.note);
  const evidence = validateEvidence(input.evidence);
  return db.transaction(async (tx) => {
    const [report] = await tx.select().from(appListingReports).where(eq(appListingReports.id, input.reportId))
      .for("update").limit(1);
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
    });
    return { reportId: report.id, eventId, replayed: false };
  });
}

export async function dismissMarketplaceListingReport(
  db: Database,
  input: { reportId: string; staffPrincipalId: string; idempotencyKey: string; reasonCode: string; note: string; now?: Date }
) {
  const now = input.now ?? new Date();
  validateStaffInput(input.reportId, input.staffPrincipalId, now);
  const decision = validateDecisionInput(input.idempotencyKey, input.reasonCode, input.note);
  return db.transaction(async (tx) => {
    const [report] = await tx.select().from(appListingReports).where(eq(appListingReports.id, input.reportId))
      .for("update").limit(1);
    if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
    const replay = await replayStaffEvent(tx, report.id, input.staffPrincipalId, decision.idempotencyKey, "dismissed", decision.reasonCode, decision.note);
    if (replay) return { reportId: report.id, status: "dismissed" as const, replayed: true };
    if (report.status !== "in_review" || report.assignedToStaffPrincipalId !== input.staffPrincipalId) {
      throw new MarketplaceReportError("NOT_ASSIGNED", "Only the assigned reviewer may dismiss this report.");
    }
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
    });
    return { reportId: report.id, status: "dismissed" as const, replayed: false };
  });
}

export async function executeMarketplaceListingTakedown(
  db: Database,
  input: { reportId: string; staffPrincipalId: string; idempotencyKey: string; reasonCode: string; note: string; now?: Date }
) {
  const now = input.now ?? new Date();
  validateStaffInput(input.reportId, input.staffPrincipalId, now);
  const decision = validateDecisionInput(input.idempotencyKey, input.reasonCode, input.note);
  return db.transaction(async (tx) => {
    const [report] = await tx.select().from(appListingReports).where(eq(appListingReports.id, input.reportId))
      .for("update").limit(1);
    if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
    const replay = await replayStaffEvent(tx, report.id, input.staffPrincipalId, decision.idempotencyKey, "takedown", decision.reasonCode, decision.note);
    if (replay) return { reportId: report.id, status: "actioned" as const, replayed: true };
    if (report.status !== "in_review") throw new MarketplaceReportError("INVALID_STATE", "Only an actively reviewed report can trigger takedown.");
    if (!report.assignedToStaffPrincipalId || report.assignedToStaffPrincipalId === input.staffPrincipalId) {
      throw new MarketplaceReportError("FOUR_EYES_REQUIRED", "The takedown approver must differ from the assigned report reviewer.");
    }
    const [app] = await tx.select().from(apps).where(eq(apps.id, report.appId)).for("update").limit(1);
    if (!app || app.status !== "published" || app.takedownReportId !== null) {
      throw new MarketplaceReportError("INVALID_STATE", "The app is not in a state that permits this takedown.");
    }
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
      payload: { appId: app.id, slug: app.slug, reportId: report.id, reasonCode: decision.reasonCode, action: "takedown" },
      invalidationTags: ["app:" + app.slug, "developer", "category", "locale"],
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
    });
    return { reportId: report.id, appId: app.id, status: "actioned" as const, aggregateVersion: nextVersion, replayed: false };
  });
}

export async function restoreMarketplaceListingTakedown(
  db: Database,
  input: { reportId: string; staffPrincipalId: string; idempotencyKey: string; reasonCode: string; note: string; now?: Date }
) {
  const now = input.now ?? new Date();
  validateStaffInput(input.reportId, input.staffPrincipalId, now);
  const decision = validateDecisionInput(input.idempotencyKey, input.reasonCode, input.note);
  return db.transaction(async (tx) => {
    const [report] = await tx.select().from(appListingReports).where(eq(appListingReports.id, input.reportId))
      .for("update").limit(1);
    if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
    const replay = await replayStaffEvent(tx, report.id, input.staffPrincipalId, decision.idempotencyKey, "restored", decision.reasonCode, decision.note);
    if (replay) return { reportId: report.id, status: "restored" as const, replayed: true };
    if (report.status !== "actioned" || !report.assignedToStaffPrincipalId ||
        report.assignedToStaffPrincipalId === input.staffPrincipalId) {
      throw new MarketplaceReportError("FOUR_EYES_REQUIRED", "Restoration requires a distinct approver from the original report reviewer.");
    }
    const [app] = await tx.select().from(apps).where(eq(apps.id, report.appId)).for("update").limit(1);
    if (!app || app.status !== "suspended" || app.takedownReportId !== report.id) {
      throw new MarketplaceReportError("INVALID_STATE", "The app is not suspended by this report.");
    }
    await tx.update(appListingReports).set({
      status: "restored", decisionCode: decision.reasonCode, decisionNote: decision.note,
      resolvedByStaffPrincipalId: input.staffPrincipalId, resolvedAt: now,
      restoredAt: now, restoredByStaffPrincipalId: input.staffPrincipalId, updatedAt: now
    }).where(eq(appListingReports.id, report.id));
    const nextVersion = app.aggregateVersion + 1;
    await tx.update(apps).set({
      status: "published", takedownReportId: null, aggregateVersion: nextVersion, updatedAt: now
    }).where(eq(apps.id, app.id));
    const eventId = createUuidV7(now.getTime() + 1);
    await tx.insert(domainOutbox).values({
      eventId, eventType: "app.projection.upsert.v1", schemaVersion: 1,
      aggregateType: "app", aggregateId: app.id, aggregateVersion: nextVersion,
      payload: { appId: app.id, slug: app.slug, reportId: report.id, action: "restored" },
      invalidationTags: ["app:" + app.slug, "developer", "category", "locale"],
      occurredAt: now, availableAt: now, createdAt: now
    });
    await tx.insert(appListingReportEvents).values({
      id: createUuidV7(now.getTime() + 2), reportId: report.id, actorType: "staff",
      actorStaffPrincipalId: input.staffPrincipalId, eventType: "restored",
      reasonCode: decision.reasonCode, note: decision.note, evidence: { appId: app.id, aggregateVersion: nextVersion },
      idempotencyKey: decision.idempotencyKey, createdAt: now
    });
    await appendStaffAudit(tx, {
      staffPrincipalId: input.staffPrincipalId, action: "globe.play.listing.restore",
      reportId: report.id, appId: app.id, reason: decision.note, now
    });
    return { reportId: report.id, appId: app.id, status: "restored" as const, aggregateVersion: nextVersion, replayed: false };
  });
}

export async function listMarketplaceListingReports(db: Database, limit = 50) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new MarketplaceReportError("INVALID_INPUT", "Limit must be an integer between 1 and 100.");
  }
  return db.select({
    id: appListingReports.id, appId: appListingReports.appId, revisionId: appListingReports.revisionId,
    reporterCanonicalUserId: appListingReports.reporterCanonicalUserId, reportType: appListingReports.reportType,
    reasonCode: appListingReports.reasonCode, status: appListingReports.status,
    assignedToStaffPrincipalId: appListingReports.assignedToStaffPrincipalId,
    createdAt: appListingReports.createdAt
  }).from(appListingReports)
    .where(inArray(appListingReports.status, ["open", "in_review"]))
    .orderBy(desc(appListingReports.createdAt), desc(appListingReports.id)).limit(limit);
}

export async function getMarketplaceListingReportForStaff(db: Database, reportId: string) {
  if (!isUuidV7(reportId)) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
  const [report] = await db.select().from(appListingReports).where(eq(appListingReports.id, reportId)).limit(1);
  if (!report) throw new MarketplaceReportError("NOT_FOUND", "The report was not found.");
  const events = await db.select().from(appListingReportEvents)
    .where(eq(appListingReportEvents.reportId, reportId))
    .orderBy(desc(appListingReportEvents.createdAt)).limit(100);
  return { ...report, events };
}
