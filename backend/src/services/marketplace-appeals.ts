import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appListingAppealEvents,
  appListingAppeals,
  appListingPlatformTargets,
  appListingRevisionCategories,
  appListingRevisionMedia,
  appListingRevisions,
  appListingReviewEvents,
  appListingSubmissions,
  appListingSubmissionRevisions,
  apps,
  developerMemberships
} from "../db/marketplace-schema.js";
import { auditEvents } from "../db/marketplace-schema.js";
import { staffAuditEvents } from "../db/schema.js";
import { appendTamperEvidentStaffAuditEvent, type StaffAuditKeyring } from "../staff-audit-chain.js";
import { createUuidV7, isUuidV7 } from "../identity/ids.js";
import { createMarketplaceNotificationInTransaction } from "../marketplace-notification-service.js";

export class MarketplaceAppealError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN" | "INVALID_STATE" | "CONFLICT" | "IDEMPOTENCY_CONFLICT" | "FOUR_EYES_REQUIRED", message: string) {
    super(message);
    this.name = "MarketplaceAppealError";
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + stableJson(item)).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

function validateAppealInput(input: {
  developerId: string; appId: string; submissionId: string; appellantCanonicalUserId: string;
  idempotencyKey: string; reason: string; evidence?: Record<string, unknown>; now?: Date;
}) {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  const evidence = input.evidence ?? {};
  let evidenceJson = "";
  try { evidenceJson = stableJson(evidence); } catch { evidenceJson = ""; }
  if (![input.developerId, input.appId, input.submissionId, input.appellantCanonicalUserId].every(isUuidV7) ||
      key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key) ||
      reason.length < 8 || reason.length > 5000 ||
      !evidence || typeof evidence !== "object" || Array.isArray(evidence) ||
      !evidenceJson || new TextEncoder().encode(evidenceJson).byteLength > 16384 ||
      Number.isNaN(now.getTime())) {
    throw new MarketplaceAppealError("INVALID_INPUT", "A valid appeal identity, idempotency key, reason and bounded evidence object are required.");
  }
  return { now, key, reason, evidence };
}

export async function submitMarketplaceListingAppeal(
  db: Database,
  input: {
    developerId: string; appId: string; submissionId: string; appellantCanonicalUserId: string;
    idempotencyKey: string; reason: string; evidence?: Record<string, unknown>; now?: Date;
  }
): Promise<{ appealId: string; submissionId: string; status: "open" | "upheld" | "overturned" | "withdrawn"; replayed: boolean }> {
  const { now, key, reason, evidence } = validateAppealInput(input);
  return db.transaction(async (tx) => {
    const [submission] = await tx.select({
      id: appListingSubmissions.id,
      appId: appListingSubmissions.appId,
      status: appListingSubmissions.status
    }).from(appListingSubmissions)
      .where(eq(appListingSubmissions.id, input.submissionId))
      .limit(1)
      .for("update");
    if (!submission || submission.appId !== input.appId) {
      throw new MarketplaceAppealError("NOT_FOUND", "The rejected listing submission was not found.");
    }
    const [app] = await tx.select({
      id: apps.id,
      developerId: apps.developerId
    }).from(apps).where(eq(apps.id, input.appId)).limit(1);
    if (!app || app.developerId !== input.developerId) {
      throw new MarketplaceAppealError("NOT_FOUND", "The listing app was not found.");
    }
    const [membership] = await tx.select({
      role: developerMemberships.role,
      status: developerMemberships.status
    }).from(developerMemberships).where(and(
      eq(developerMemberships.developerId, input.developerId),
      eq(developerMemberships.canonicalUserId, input.appellantCanonicalUserId),
      eq(developerMemberships.status, "active")
    )).limit(1);
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      throw new MarketplaceAppealError("FORBIDDEN", "Only an active developer owner or admin may appeal a rejected listing.");
    }
    if (submission.status !== "rejected") {
      throw new MarketplaceAppealError("INVALID_STATE", "Only a rejected listing submission can be appealed.");
    }

    const [existing] = await tx.select({
      id: appListingAppeals.id,
      status: appListingAppeals.status,
      idempotencyKey: appListingAppeals.idempotencyKey,
      appellantCanonicalUserId: appListingAppeals.appellantCanonicalUserId,
      reason: appListingAppeals.reason,
      evidence: appListingAppeals.evidence
    }).from(appListingAppeals)
      .where(eq(appListingAppeals.submissionId, submission.id))
      .limit(1);
    if (existing) {
      if (existing.idempotencyKey === key) {
        if (existing.appellantCanonicalUserId !== input.appellantCanonicalUserId ||
            existing.reason !== reason || stableJson(existing.evidence) !== stableJson(evidence)) {
          throw new MarketplaceAppealError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for another appeal request.");
        }
        return { appealId: existing.id, submissionId: submission.id, status: existing.status as "open" | "upheld" | "overturned" | "withdrawn", replayed: true };
      }
      throw new MarketplaceAppealError("CONFLICT", "This rejected submission already has an appeal record.");
    }

    const appealId = createUuidV7(now.getTime());
    const eventId = createUuidV7(now.getTime() + 1);
    await tx.insert(appListingAppeals).values({
      id: appealId,
      submissionId: submission.id,
      appId: input.appId,
      developerId: input.developerId,
      appellantCanonicalUserId: input.appellantCanonicalUserId,
      idempotencyKey: key,
      reason,
      evidence,
      status: "open",
      createdAt: now,
      updatedAt: now
    });
    await tx.insert(appListingAppealEvents).values({
      id: eventId,
      appealId,
      actorType: "developer",
      actorCanonicalUserId: input.appellantCanonicalUserId,
      actorStaffPrincipalId: null,
      eventType: "opened",
      note: reason,
      evidence,
      idempotencyKey: key,
      createdAt: now
    });
    await tx.insert(auditEvents).values({
      id: createUuidV7(now.getTime() + 2),
      actorCanonicalUserId: input.appellantCanonicalUserId,
      actorType: "user",
      action: "listing.appeal.opened",
      targetType: "app_listing_submission",
      targetId: submission.id,
      correlationId: appealId,
      metadata: { appealId, appId: input.appId, developerId: input.developerId },
      createdAt: now
    });
    return { appealId, submissionId: submission.id, status: "open", replayed: false };
  });
}

export async function getMarketplaceListingAppeal(
  db: Database,
  input: { developerId: string; appId: string; submissionId: string; actorCanonicalUserId: string }
) {
  if (![input.developerId, input.appId, input.submissionId, input.actorCanonicalUserId].every(isUuidV7)) {
    throw new MarketplaceAppealError("NOT_FOUND", "The listing appeal was not found.");
  }
  const [membership] = await db.select({ role: developerMemberships.role })
    .from(developerMemberships).where(and(
      eq(developerMemberships.developerId, input.developerId),
      eq(developerMemberships.canonicalUserId, input.actorCanonicalUserId),
      eq(developerMemberships.status, "active")
    )).limit(1);
  if (!membership || !["owner", "admin", "release_manager", "analyst", "support_readonly"].includes(membership.role)) {
    throw new MarketplaceAppealError("NOT_FOUND", "The listing appeal was not found.");
  }
  const [appeal] = await db.select({
    id: appListingAppeals.id,
    submissionId: appListingAppeals.submissionId,
    appId: appListingAppeals.appId,
    status: appListingAppeals.status,
    reason: appListingAppeals.reason,
    decisionCode: appListingAppeals.decisionCode,
    decisionNote: appListingAppeals.decisionNote,
    decidedAt: appListingAppeals.decidedAt,
    createdAt: appListingAppeals.createdAt,
    updatedAt: appListingAppeals.updatedAt
  }).from(appListingAppeals).where(and(
    eq(appListingAppeals.developerId, input.developerId),
    eq(appListingAppeals.appId, input.appId),
    eq(appListingAppeals.submissionId, input.submissionId)
  )).limit(1);
  if (!appeal) throw new MarketplaceAppealError("NOT_FOUND", "The listing appeal was not found.");
  return appeal;
}

export async function claimMarketplaceListingAppeal(
  db: Database,
  input: { appealId: string; staffPrincipalId: string; idempotencyKey: string; reason: string; now?: Date; auditKeyring: StaffAuditKeyring }
): Promise<{ appealId: string; assignedToStaffPrincipalId: string; replayed: boolean }> {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (!isUuidV7(input.appealId) || !isUuidV7(input.staffPrincipalId) ||
      key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key) ||
      reason.length < 8 || reason.length > 1000 || Number.isNaN(now.getTime())) {
    throw new MarketplaceAppealError("INVALID_INPUT", "A valid appeal, staff principal, idempotency key and claim reason are required.");
  }

  return db.transaction(async (tx) => {
    const [appeal] = await tx.select({
      id: appListingAppeals.id,
      submissionId: appListingAppeals.submissionId,
      status: appListingAppeals.status,
      assignedToStaffPrincipalId: appListingAppeals.assignedToStaffPrincipalId
    }).from(appListingAppeals).where(eq(appListingAppeals.id, input.appealId)).limit(1).for("update");
    if (!appeal) throw new MarketplaceAppealError("NOT_FOUND", "The listing appeal was not found.");

    const [originalReviewerConflict] = await tx.select({ id: appListingReviewEvents.id }).from(appListingReviewEvents).where(and(
      eq(appListingReviewEvents.submissionId, appeal.submissionId),
      eq(appListingReviewEvents.actorStaffPrincipalId, input.staffPrincipalId),
      inArray(appListingReviewEvents.eventType, ["finding", "approved", "rejected"])
    )).limit(1);
    if (originalReviewerConflict) {
      throw new MarketplaceAppealError("FOUR_EYES_REQUIRED", "The original listing finding authors and decision-maker cannot review this appeal.");
    }
    const [prior] = await tx.select({
      id: appListingAppealEvents.id,
      eventType: appListingAppealEvents.eventType,
      note: appListingAppealEvents.note
    }).from(appListingAppealEvents).where(and(
      eq(appListingAppealEvents.appealId, appeal.id),
      eq(appListingAppealEvents.actorType, "staff"),
      eq(appListingAppealEvents.actorStaffPrincipalId, input.staffPrincipalId),
      eq(appListingAppealEvents.idempotencyKey, key)
    )).limit(1);
    if (prior) {
      if (prior.eventType !== "assigned" || prior.note !== reason) {
        throw new MarketplaceAppealError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for another appeal action.");
      }
      return { appealId: appeal.id, assignedToStaffPrincipalId: input.staffPrincipalId, replayed: true };
    }
    if (appeal.status !== "open") throw new MarketplaceAppealError("INVALID_STATE", "Only an open appeal can be claimed.");
    if (appeal.assignedToStaffPrincipalId) {
      if (appeal.assignedToStaffPrincipalId === input.staffPrincipalId) {
        return { appealId: appeal.id, assignedToStaffPrincipalId: input.staffPrincipalId, replayed: true };
      }
      throw new MarketplaceAppealError("CONFLICT", "This appeal is already assigned to another reviewer.");
    }

    await tx.update(appListingAppeals).set({
      assignedToStaffPrincipalId: input.staffPrincipalId,
      assignedAt: now,
      updatedAt: now
    }).where(eq(appListingAppeals.id, appeal.id));
    await tx.insert(appListingAppealEvents).values({
      id: createUuidV7(now.getTime()),
      appealId: appeal.id,
      actorType: "staff",
      actorCanonicalUserId: null,
      actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "assigned",
      reasonCode: null,
      note: reason,
      evidence: {},
      idempotencyKey: key,
      createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.staffPrincipalId,
      subjectStaffId: null,
      action: "globe.play.listing.appeal_claimed",
      reason,
      metadata: { appealId: appeal.id },
      now: now
    });
    return { appealId: appeal.id, assignedToStaffPrincipalId: input.staffPrincipalId, replayed: false };
  });
}

export async function recordMarketplaceListingAppealFinding(
  db: Database,
  input: {
    appealId: string; staffPrincipalId: string; idempotencyKey: string;
    reasonCode: string; note: string; evidence?: Record<string, unknown>; now?: Date; auditKeyring: StaffAuditKeyring;
  }
): Promise<{ appealId: string; eventId: string; replayed: boolean }> {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reasonCode = typeof input.reasonCode === "string" ? input.reasonCode.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  const evidence = input.evidence ?? {};
  let evidenceJson = "";
  try { evidenceJson = stableJson(evidence); } catch { evidenceJson = ""; }
  if (!isUuidV7(input.appealId) || !isUuidV7(input.staffPrincipalId) ||
      key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key) ||
      !/^[a-z][a-z0-9_.-]{1,47}$/.test(reasonCode) ||
      note.length < 8 || note.length > 10000 ||
      !evidence || typeof evidence !== "object" || Array.isArray(evidence) ||
      !evidenceJson || new TextEncoder().encode(evidenceJson).byteLength > 16384 ||
      Number.isNaN(now.getTime())) {
    throw new MarketplaceAppealError("INVALID_INPUT", "A valid appeal finding, idempotency key and bounded evidence object are required.");
  }

  return db.transaction(async (tx) => {
    const [appeal] = await tx.select({
      id: appListingAppeals.id,
      submissionId: appListingAppeals.submissionId,
      status: appListingAppeals.status,
      assignedToStaffPrincipalId: appListingAppeals.assignedToStaffPrincipalId
    }).from(appListingAppeals).where(eq(appListingAppeals.id, input.appealId)).limit(1).for("update");
    if (!appeal) throw new MarketplaceAppealError("NOT_FOUND", "The listing appeal was not found.");
    const [originalReviewerConflict] = await tx.select({ id: appListingReviewEvents.id }).from(appListingReviewEvents).where(and(
      eq(appListingReviewEvents.submissionId, appeal.submissionId),
      eq(appListingReviewEvents.actorStaffPrincipalId, input.staffPrincipalId),
      inArray(appListingReviewEvents.eventType, ["finding", "approved", "rejected"])
    )).limit(1);
    if (originalReviewerConflict) {
      throw new MarketplaceAppealError("FOUR_EYES_REQUIRED", "The original listing finding authors and decision-maker cannot review this appeal.");
    }
    const [prior] = await tx.select({
      id: appListingAppealEvents.id,
      eventType: appListingAppealEvents.eventType,
      reasonCode: appListingAppealEvents.reasonCode,
      note: appListingAppealEvents.note,
      evidence: appListingAppealEvents.evidence
    }).from(appListingAppealEvents).where(and(
      eq(appListingAppealEvents.appealId, appeal.id),
      eq(appListingAppealEvents.actorType, "staff"),
      eq(appListingAppealEvents.actorStaffPrincipalId, input.staffPrincipalId),
      eq(appListingAppealEvents.idempotencyKey, key)
    )).limit(1);
    if (prior) {
      if (prior.eventType !== "finding" || prior.reasonCode !== reasonCode || prior.note !== note ||
          stableJson(prior.evidence) !== evidenceJson) {
        throw new MarketplaceAppealError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for another appeal action.");
      }
      return { appealId: appeal.id, eventId: prior.id, replayed: true };
    }
    if (appeal.status !== "open") throw new MarketplaceAppealError("INVALID_STATE", "Only an open appeal can receive a finding.");
    if (appeal.assignedToStaffPrincipalId !== input.staffPrincipalId) {
      throw new MarketplaceAppealError("FORBIDDEN", "Only the assigned appeal reviewer can record findings.");
    }

    const eventId = createUuidV7(now.getTime());
    await tx.insert(appListingAppealEvents).values({
      id: eventId,
      appealId: appeal.id,
      actorType: "staff",
      actorCanonicalUserId: null,
      actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "finding",
      reasonCode,
      note,
      evidence,
      idempotencyKey: key,
      createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.staffPrincipalId,
      subjectStaffId: null,
      action: "globe.play.listing.appeal_finding_recorded",
      reason: note.slice(0, 1000),
      metadata: { appealId: appeal.id, reasonCode },
      now: now
    });
    return { appealId: appeal.id, eventId, replayed: false };
  });
}

export async function decideMarketplaceListingAppeal(
  db: Database,
  input: {
    appealId: string; staffPrincipalId: string; idempotencyKey: string;
    outcome: "upheld" | "overturned"; reasonCode: string; note: string; now?: Date; auditKeyring: StaffAuditKeyring;
  }
): Promise<{ appealId: string; submissionId: string; status: "upheld" | "overturned"; draftRevisionIds: string[]; replayed: boolean }> {
  const now = input.now ?? new Date();
  const key = typeof input.idempotencyKey === "string" ? input.idempotencyKey.trim() : "";
  const reasonCode = typeof input.reasonCode === "string" ? input.reasonCode.trim() : "";
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (!isUuidV7(input.appealId) || !isUuidV7(input.staffPrincipalId) ||
      key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key) ||
      (input.outcome !== "upheld" && input.outcome !== "overturned") ||
      !/^[a-z][a-z0-9_.-]{1,47}$/.test(reasonCode) ||
      note.length < 8 || note.length > 10000 || Number.isNaN(now.getTime())) {
    throw new MarketplaceAppealError("INVALID_INPUT", "A valid appeal decision, idempotency key, reason code and note are required.");
  }

  return db.transaction(async (tx) => {
    const [appeal] = await tx.select().from(appListingAppeals)
      .where(eq(appListingAppeals.id, input.appealId)).limit(1).for("update");
    if (!appeal) throw new MarketplaceAppealError("NOT_FOUND", "The listing appeal was not found.");
    const [prior] = await tx.select({
      id: appListingAppealEvents.id,
      eventType: appListingAppealEvents.eventType,
      reasonCode: appListingAppealEvents.reasonCode,
      note: appListingAppealEvents.note,
      evidence: appListingAppealEvents.evidence
    }).from(appListingAppealEvents).where(and(
      eq(appListingAppealEvents.appealId, appeal.id),
      eq(appListingAppealEvents.actorType, "staff"),
      eq(appListingAppealEvents.actorStaffPrincipalId, input.staffPrincipalId),
      eq(appListingAppealEvents.idempotencyKey, key)
    )).limit(1);
    if (prior) {
      if (prior.eventType !== "decided" || prior.reasonCode !== reasonCode || prior.note !== note ||
          prior.evidence?.outcome !== input.outcome) {
        throw new MarketplaceAppealError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used for another appeal decision.");
      }
      const draftRevisionIds = Array.isArray(prior.evidence?.draftRevisionIds)
        ? prior.evidence.draftRevisionIds.filter((value): value is string => typeof value === "string")
        : [];
      return { appealId: appeal.id, submissionId: appeal.submissionId, status: input.outcome, draftRevisionIds, replayed: true };
    }
    if (appeal.status !== "open") throw new MarketplaceAppealError("INVALID_STATE", "Only an open appeal can receive a decision.");
    if (!appeal.assignedToStaffPrincipalId) throw new MarketplaceAppealError("INVALID_STATE", "The appeal must be claimed and reviewed before a decision.");
    const [assignedReviewerConflict] = await tx.select({ id: appListingReviewEvents.id }).from(appListingReviewEvents).where(and(
      eq(appListingReviewEvents.submissionId, appeal.submissionId),
      eq(appListingReviewEvents.actorStaffPrincipalId, appeal.assignedToStaffPrincipalId),
      inArray(appListingReviewEvents.eventType, ["finding", "approved", "rejected"])
    )).limit(1);
    if (assignedReviewerConflict) {
      throw new MarketplaceAppealError("FOUR_EYES_REQUIRED", "The assigned appeal reviewer must be independent of the original listing review.");
    }
    if (appeal.assignedToStaffPrincipalId === input.staffPrincipalId) {
      throw new MarketplaceAppealError("FOUR_EYES_REQUIRED", "The appeal decision-maker must differ from the assigned appeal reviewer.");
    }
    const [appealFinding] = await tx.select({ id: appListingAppealEvents.id }).from(appListingAppealEvents).where(and(
      eq(appListingAppealEvents.appealId, appeal.id),
      eq(appListingAppealEvents.actorType, "staff"),
      eq(appListingAppealEvents.actorStaffPrincipalId, appeal.assignedToStaffPrincipalId),
      eq(appListingAppealEvents.eventType, "finding")
    )).limit(1);
    if (!appealFinding) throw new MarketplaceAppealError("INVALID_STATE", "An assigned appeal reviewer finding is required before the independent decision.");

    const [submission] = await tx.select({
      id: appListingSubmissions.id,
      appId: appListingSubmissions.appId,
      status: appListingSubmissions.status
    }).from(appListingSubmissions)
      .where(eq(appListingSubmissions.id, appeal.submissionId)).limit(1).for("update");
    if (!submission || submission.status !== "rejected") {
      throw new MarketplaceAppealError("INVALID_STATE", "The appealed submission is no longer in a rejected state.");
    }
    const priorReviewEvents = await tx.select({
      actorStaffPrincipalId: appListingReviewEvents.actorStaffPrincipalId,
      eventType: appListingReviewEvents.eventType
    }).from(appListingReviewEvents).where(and(
      eq(appListingReviewEvents.submissionId, submission.id),
      inArray(appListingReviewEvents.eventType, ["finding", "rejected"])
    ));
    if (priorReviewEvents.some((event) => event.actorStaffPrincipalId === input.staffPrincipalId)) {
      throw new MarketplaceAppealError("FOUR_EYES_REQUIRED", "The appeal reviewer must differ from every reviewer and the original decision-maker.");
    }

    const draftRevisionIds: string[] = [];
    if (input.outcome === "overturned") {
      const [app] = await tx.select({ id: apps.id }).from(apps)
        .where(eq(apps.id, appeal.appId)).limit(1).for("update");
      if (!app) throw new MarketplaceAppealError("NOT_FOUND", "The listing app was not found.");
      const memberships = await tx.select({
        revisionId: appListingSubmissionRevisions.revisionId
      }).from(appListingSubmissionRevisions).where(eq(appListingSubmissionRevisions.submissionId, submission.id));
      if (memberships.length === 0 || memberships.length > 8) {
        throw new MarketplaceAppealError("INVALID_STATE", "The immutable submitted revision set is incomplete.");
      }
      const oldIds = memberships.map((row) => row.revisionId);
      const oldRevisions = await tx.select().from(appListingRevisions).where(inArray(appListingRevisions.id, oldIds));
      if (oldRevisions.length !== memberships.length) {
        throw new MarketplaceAppealError("INVALID_STATE", "The submitted revision set could not be reconstructed.");
      }
      const locales = oldRevisions.map((revision) => revision.contentLocale);
      const existingDrafts = await tx.select({ id: appListingRevisions.id }).from(appListingRevisions)
        .where(and(eq(appListingRevisions.appId, appeal.appId), eq(appListingRevisions.status, "draft"), inArray(appListingRevisions.contentLocale, locales)));
      if (existingDrafts.length) throw new MarketplaceAppealError("CONFLICT", "An editable draft already exists; the appeal cannot overwrite developer work.");
      const oldCategories = await tx.select().from(appListingRevisionCategories).where(inArray(appListingRevisionCategories.revisionId, oldIds));
      const oldMedia = await tx.select().from(appListingRevisionMedia).where(inArray(appListingRevisionMedia.revisionId, oldIds));
      const oldTargets = await tx.select().from(appListingPlatformTargets).where(inArray(appListingPlatformTargets.revisionId, oldIds));
      const draftIdByOldId = new Map<string, string>();
      for (const old of oldRevisions) {
        const [latest] = await tx.select({ revisionNumber: appListingRevisions.revisionNumber }).from(appListingRevisions)
          .where(and(eq(appListingRevisions.appId, appeal.appId), eq(appListingRevisions.contentLocale, old.contentLocale)))
          .orderBy(desc(appListingRevisions.revisionNumber)).limit(1);
        const draftId = createUuidV7(now.getTime() + draftRevisionIds.length);
        draftIdByOldId.set(old.id, draftId);
        draftRevisionIds.push(draftId);
        await tx.insert(appListingRevisions).values({
          id: draftId, appId: old.appId, revisionNumber: (latest?.revisionNumber ?? old.revisionNumber) + 1,
          contentLocale: old.contentLocale, name: old.name, tagline: old.tagline, description: old.description,
          websiteUrl: old.websiteUrl, privacyPolicyUrl: old.privacyPolicyUrl, supportUrl: old.supportUrl,
          contentRating: old.contentRating, privacyDisclosure: old.privacyDisclosure, rightsConfirmed: old.rightsConfirmed,
          metadataChecksum: old.metadataChecksum, status: "draft", submittedByCanonicalUserId: null,
          reviewedByCanonicalUserId: null, decisionCode: null, decisionNote: null,
          submittedAt: null, reviewedAt: null, publishedAt: null, createdAt: now, updatedAt: now
        });
      }
      if (oldCategories.length) await tx.insert(appListingRevisionCategories).values(oldCategories.map((row) => ({
        revisionId: draftIdByOldId.get(row.revisionId)!, categoryId: row.categoryId
      })));
      if (oldMedia.length) await tx.insert(appListingRevisionMedia).values(oldMedia.map((row, index) => ({
        id: createUuidV7(now.getTime() + 20 + index), revisionId: draftIdByOldId.get(row.revisionId)!,
        mediaType: row.mediaType, objectVersionId: row.objectVersionId, altText: row.altText, sortOrder: row.sortOrder, createdAt: now
      })));
      if (oldTargets.length) await tx.insert(appListingPlatformTargets).values(oldTargets.map((row, index) => ({
        id: createUuidV7(now.getTime() + 40 + index), revisionId: draftIdByOldId.get(row.revisionId)!,
        platform: row.platform, architecture: row.architecture, minimumOsVersion: row.minimumOsVersion,
        maximumOsVersion: row.maximumOsVersion, availabilityStatus: row.availabilityStatus,
        regionAllowlist: row.regionAllowlist, deviceFamilies: row.deviceFamilies
      })));
    }

    await tx.update(appListingAppeals).set({
      status: input.outcome,
      decisionCode: reasonCode,
      decisionNote: note,
      decidedByStaffPrincipalId: input.staffPrincipalId,
      decidedAt: now,
      updatedAt: now
    }).where(eq(appListingAppeals.id, appeal.id));

    if (input.outcome === "overturned") {
      await tx.update(appListingSubmissions).set({
        status: "changes_requested",
        reviewedByStaffPrincipalId: input.staffPrincipalId,
        reviewedAt: now,
        decisionCode: "appeal_overturned",
        decisionNote: note,
        updatedAt: now
      }).where(eq(appListingSubmissions.id, submission.id));
    }

    const evidence = { outcome: input.outcome, draftRevisionIds };
    await tx.insert(appListingAppealEvents).values({
      id: createUuidV7(now.getTime()),
      appealId: appeal.id,
      actorType: "staff",
      actorCanonicalUserId: null,
      actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "decided",
      reasonCode,
      note,
      evidence,
      idempotencyKey: key,
      createdAt: now
    });
    await tx.insert(appListingReviewEvents).values({
      id: createUuidV7(now.getTime() + 1),
      submissionId: submission.id,
      actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "appeal_decided",
      reasonCode,
      note,
      evidence: { appealId: appeal.id, ...evidence },
      idempotencyKey: null,
      createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {actorStaffId: input.staffPrincipalId,
      subjectStaffId: null,
      action: "globe.play.listing.appeal_decided",
      reason: note.slice(0, 1000),
      metadata: { appealId: appeal.id, submissionId: submission.id, outcome: input.outcome, reasonCode, draftRevisionIds },
      now: now
    });
    await createMarketplaceNotificationInTransaction(tx, {
      recipientCanonicalUserId: appeal.appellantCanonicalUserId,
      eventType: "listing.appeal.decided",
      category: "review",
      classification: "optional",
      title: "Your listing appeal has been decided",
      body: "The review of your listing appeal is complete. Open the developer console to see the decision and next steps.",
      idempotencyKey: "listing-appeal-decision:" + appeal.id,
      now
    });
    return { appealId: appeal.id, submissionId: submission.id, status: input.outcome, draftRevisionIds, replayed: false };
  });
}
