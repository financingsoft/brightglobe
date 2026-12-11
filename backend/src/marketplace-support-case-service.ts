import { and, desc, eq, lt, ne } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { supportCases, supportCaseEvents, supportCaseMessages } from "./db/marketplace-schema.js";
import { staffPrincipals } from "./db/schema.js";
import { createUuidV7 } from "./identity/ids.js";
import { transitionSupportCase, type SupportCaseAction, type SupportCaseStatus } from "./marketplace/support-case-policy.js";
import { getSupportCaseSlaDueAt } from "./marketplace-support-sla-service.js";
import { appendTamperEvidentStaffAuditEvent, type StaffAuditKeyring } from "./staff-audit-chain.js";
import { createMarketplaceNotificationInTransaction } from "./marketplace-notification-service.js";

export class SupportCaseServiceError extends Error {
  constructor(readonly code: "NOT_FOUND" | "INVALID_INPUT" | "CONFLICT" | "IDEMPOTENCY_CONFLICT" | "FORBIDDEN", message: string) {
    super(message);
    this.name = "SupportCaseServiceError";
  }
}

const validIdempotencyKey = (value: string) => /^[A-Za-z0-9._:-]{16,128}$/.test(value);

export async function listStaffSupportCases(db: Database, input: {
  status?: SupportCaseStatus;
  limit?: number;
  before?: Date;
  canReadRestricted?: boolean;
}) {
  const limit = Math.max(1, Math.min(input.limit ?? 50, 100));
  const filters = [
    ...(input.status ? [eq(supportCases.status, input.status)] : []),
    ...(!input.canReadRestricted ? [ne(supportCases.privacyClassification, "restricted")] : [])
  ];
  const rows = await db.select().from(supportCases)
    .where(and(...filters, ...(input.before ? [lt(supportCases.createdAt, input.before)] : [])))
    .orderBy(desc(supportCases.createdAt), desc(supportCases.id))
    .limit(limit);
  return rows;
}

export async function getStaffSupportCase(db: Database, caseId: string, input: {
  canReadRestricted: boolean;
  staffPrincipalId: string;
  auditKeyring: StaffAuditKeyring;
  requestId?: string;
}) {
  return db.transaction(async (tx) => {
    const [record] = await tx.select().from(supportCases).where(eq(supportCases.id, caseId)).limit(1);
    if (!record) throw new SupportCaseServiceError("NOT_FOUND", "The support case does not exist.");
    if (record.privacyClassification === "restricted" && !input.canReadRestricted) throw new SupportCaseServiceError("FORBIDDEN", "Restricted support case access requires evidence permission.");
    const messages = await tx.select().from(supportCaseMessages)
      .where(eq(supportCaseMessages.caseId, caseId))
      .orderBy(supportCaseMessages.createdAt, supportCaseMessages.id);
    const events = await tx.select({
      id: supportCaseEvents.id, eventType: supportCaseEvents.eventType,
      reasonCode: supportCaseEvents.reasonCode, fromVersion: supportCaseEvents.fromVersion,
      toVersion: supportCaseEvents.toVersion, createdAt: supportCaseEvents.createdAt
    }).from(supportCaseEvents).where(eq(supportCaseEvents.caseId, caseId))
      .orderBy(supportCaseEvents.createdAt, supportCaseEvents.id);
    if (record.privacyClassification === "restricted") {
      await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {
        actorStaffId: input.staffPrincipalId,
        action: "globe.play.support.restricted_case.read",
        reason: "Read restricted support case details and internal history.",
        requestId: input.requestId,
        metadata: { caseId },
        now: new Date()
      });
    }
    return { ...record, messages, events };
  });
}

export async function appendStaffSupportMessage(db: Database, input: {
  caseId: string; staffPrincipalId: string; body: string; visibility: "requester" | "internal";
  idempotencyKey: string; requestId?: string; canReadRestricted?: boolean; auditKeyring: StaffAuditKeyring;
}) {
  const body = input.body.trim();
  if (!validIdempotencyKey(input.idempotencyKey) || body.length < 1 || body.length > 8000) {
    throw new SupportCaseServiceError("INVALID_INPUT", "A valid idempotency key and message body are required.");
  }
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(supportCaseEvents)
      .where(and(eq(supportCaseEvents.caseId, input.caseId), eq(supportCaseEvents.idempotencyKey, input.idempotencyKey))).limit(1);
    if (existing) {
      const messageId = typeof existing.metadata === "object" && existing.metadata !== null && "messageId" in existing.metadata
        ? String(existing.metadata.messageId) : "";
      const [message] = messageId ? await tx.select().from(supportCaseMessages)
        .where(and(eq(supportCaseMessages.id, messageId), eq(supportCaseMessages.caseId, input.caseId), eq(supportCaseMessages.authorStaffPrincipalId, input.staffPrincipalId))).limit(1) : [];
      if (!message || message.body !== body || message.visibility !== input.visibility) {
        throw new SupportCaseServiceError("IDEMPOTENCY_CONFLICT", "The idempotency key was already used for a different request.");
      }
      return { message, replayed: true };
    }
    const [record] = await tx.select().from(supportCases).where(eq(supportCases.id, input.caseId)).limit(1);
    if (!record) throw new SupportCaseServiceError("NOT_FOUND", "The support case does not exist.");
    if (record.privacyClassification === "restricted" && !input.canReadRestricted) throw new SupportCaseServiceError("FORBIDDEN", "Restricted support case access requires evidence permission.");
    if (record.status === "closed") throw new SupportCaseServiceError("CONFLICT", "Closed support cases cannot receive messages.");
    const now = new Date();
    const messageId = createUuidV7();
    const message = {
      id: messageId, caseId: input.caseId, authorKind: "staff" as const,
      authorCanonicalUserId: null, authorStaffPrincipalId: input.staffPrincipalId,
      visibility: input.visibility, body, createdAt: now
    };
    await tx.insert(supportCaseMessages).values(message);
    await tx.insert(supportCaseEvents).values({
      id: createUuidV7(), caseId: input.caseId, actorKind: "staff",
      actorCanonicalUserId: null, actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "message_added", reasonCode: null, requestId: input.requestId ?? null,
      idempotencyKey: input.idempotencyKey, fromVersion: record.aggregateVersion,
      toVersion: record.aggregateVersion, metadata: { visibility: input.visibility, messageId }, createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {
      actorStaffId: input.staffPrincipalId,
      action: "globe.play.support.message.added",
      reason: input.visibility === "internal" ? "Staff-only support note added." : "Requester-visible support response added.",
      requestId: input.requestId,
      metadata: { caseId: input.caseId, messageId, visibility: input.visibility },
      now
    });
    if (input.visibility === "requester") {
      await createMarketplaceNotificationInTransaction(tx, {
        recipientCanonicalUserId: record.requesterCanonicalUserId,
        eventType: "support.case.response",
        category: "support",
        classification: "optional",
        title: "Your support case has a new response",
        body: "A support agent has replied to your case. Open the support center to view the response.",
        idempotencyKey: "support-response:" + input.caseId + ":" + messageId,
        now
      });
    }
    return { message, replayed: false };
  });
}

export async function transitionStaffSupportCase(db: Database, input: {
  caseId: string; staffPrincipalId: string; action: SupportCaseAction; expectedVersion: number;
  permissions: ReadonlySet<string>; reasonCode: string; idempotencyKey: string; requestId?: string; canReadRestricted?: boolean; auditKeyring: StaffAuditKeyring;
}) {
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 ||
      !validIdempotencyKey(input.idempotencyKey) || !/^[a-z][a-z0-9_.-]{1,47}$/.test(input.reasonCode)) {
    throw new SupportCaseServiceError("INVALID_INPUT", "A valid expected version, reason code and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(supportCaseEvents)
      .where(and(eq(supportCaseEvents.caseId, input.caseId), eq(supportCaseEvents.idempotencyKey, input.idempotencyKey))).limit(1);
    if (existing) {
      if (existing.eventType !== input.action || existing.reasonCode !== input.reasonCode || existing.actorStaffPrincipalId !== input.staffPrincipalId) {
        throw new SupportCaseServiceError("IDEMPOTENCY_CONFLICT", "The idempotency key was already used for a different action.");
      }
      const [record] = await tx.select().from(supportCases).where(eq(supportCases.id, input.caseId)).limit(1);
      if (!record) throw new SupportCaseServiceError("NOT_FOUND", "The support case does not exist.");
      return { case: record, replayed: true };
    }
    const [record] = await tx.select().from(supportCases).where(eq(supportCases.id, input.caseId)).limit(1);
    if (!record) throw new SupportCaseServiceError("NOT_FOUND", "The support case does not exist.");
    if (record.privacyClassification === "restricted" && !input.canReadRestricted) throw new SupportCaseServiceError("FORBIDDEN", "Restricted support case access requires evidence permission.");
    if (record.aggregateVersion !== input.expectedVersion) throw new SupportCaseServiceError("CONFLICT", "The support case changed; reload before retrying.");
    const nextStatus = transitionSupportCase(record.status as SupportCaseStatus, input.action, input.permissions);
    if (!nextStatus) throw new SupportCaseServiceError("FORBIDDEN", "The staff role cannot perform this transition.");
    const now = new Date();
    const slaDueAt = input.action === "wait_for_requester" || input.action === "resolve" || input.action === "close" || input.action === "escalate"
      ? null
      : input.action === "reopen" || (input.action === "start" && (record.status === "waiting_requester" || record.status === "escalated"))
        ? getSupportCaseSlaDueAt(now)
        : record.slaDueAt;
    const [updated] = await tx.update(supportCases).set({
      status: nextStatus, aggregateVersion: record.aggregateVersion + 1,
      slaDueAt, updatedAt: now, closedAt: nextStatus === "closed" ? now : null
    }).where(and(eq(supportCases.id, input.caseId), eq(supportCases.aggregateVersion, input.expectedVersion)))
      .returning();
    if (!updated) throw new SupportCaseServiceError("CONFLICT", "The support case changed; reload before retrying.");
    await tx.insert(supportCaseEvents).values({
      id: createUuidV7(), caseId: input.caseId, actorKind: "staff",
      actorCanonicalUserId: null, actorStaffPrincipalId: input.staffPrincipalId,
      eventType: input.action, reasonCode: input.reasonCode, requestId: input.requestId ?? null,
      idempotencyKey: input.idempotencyKey, fromVersion: record.aggregateVersion,
      toVersion: updated.aggregateVersion, metadata: { fromStatus: record.status, toStatus: nextStatus }, createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {
      actorStaffId: input.staffPrincipalId,
      action: "globe.play.support.case.transitioned",
      reason: input.reasonCode,
      requestId: input.requestId,
      metadata: { caseId: input.caseId, fromStatus: record.status, toStatus: nextStatus, action: input.action },
      now
    });
    return { case: updated, replayed: false };
  });
}


export async function assignStaffSupportCase(db: Database, input: {
  caseId: string; staffPrincipalId: string; assigneeStaffPrincipalId: string;
  expectedVersion: number; idempotencyKey: string; requestId?: string; canReadRestricted?: boolean; auditKeyring: StaffAuditKeyring;
}) {
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 ||
      !validIdempotencyKey(input.idempotencyKey)) {
    throw new SupportCaseServiceError("INVALID_INPUT", "A valid expected version and idempotency key are required.");
  }
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(supportCaseEvents)
      .where(and(eq(supportCaseEvents.caseId, input.caseId), eq(supportCaseEvents.idempotencyKey, input.idempotencyKey))).limit(1);
    if (existing) {
      if (existing.eventType !== "assigned" || existing.actorStaffPrincipalId !== input.staffPrincipalId ||
          existing.metadata.assigneeStaffPrincipalId !== input.assigneeStaffPrincipalId) {
        throw new SupportCaseServiceError("IDEMPOTENCY_CONFLICT", "The idempotency key was already used for a different assignment.");
      }
      const [record] = await tx.select().from(supportCases).where(eq(supportCases.id, input.caseId)).limit(1);
      if (!record) throw new SupportCaseServiceError("NOT_FOUND", "The support case does not exist.");
      return { case: record, replayed: true };
    }
    const [record] = await tx.select().from(supportCases).where(eq(supportCases.id, input.caseId)).limit(1);
    if (!record) throw new SupportCaseServiceError("NOT_FOUND", "The support case does not exist.");
    if (record.privacyClassification === "restricted" && !input.canReadRestricted) throw new SupportCaseServiceError("FORBIDDEN", "Restricted support case access requires evidence permission.");
    if (record.status === "closed") throw new SupportCaseServiceError("CONFLICT", "Closed support cases cannot be assigned.");
    if (record.aggregateVersion !== input.expectedVersion) throw new SupportCaseServiceError("CONFLICT", "The support case changed; reload before retrying.");
    const [assignee] = await tx.select({ id: staffPrincipals.id }).from(staffPrincipals)
      .where(and(eq(staffPrincipals.id, input.assigneeStaffPrincipalId), eq(staffPrincipals.status, "active"))).limit(1);
    if (!assignee) throw new SupportCaseServiceError("INVALID_INPUT", "The assignee must be an active staff principal.");
    const now = new Date();
    const [updated] = await tx.update(supportCases).set({
      assignedStaffPrincipalId: input.assigneeStaffPrincipalId,
      aggregateVersion: record.aggregateVersion + 1, updatedAt: now
    }).where(and(eq(supportCases.id, input.caseId), eq(supportCases.aggregateVersion, input.expectedVersion))).returning();
    if (!updated) throw new SupportCaseServiceError("CONFLICT", "The support case changed; reload before retrying.");
    await tx.insert(supportCaseEvents).values({
      id: createUuidV7(), caseId: input.caseId, actorKind: "staff",
      actorCanonicalUserId: null, actorStaffPrincipalId: input.staffPrincipalId,
      eventType: "assigned", reasonCode: "staff_assignment", requestId: input.requestId ?? null,
      idempotencyKey: input.idempotencyKey, fromVersion: record.aggregateVersion,
      toVersion: updated.aggregateVersion,
      metadata: { previousAssigneeStaffPrincipalId: record.assignedStaffPrincipalId, assigneeStaffPrincipalId: input.assigneeStaffPrincipalId },
      createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, input.auditKeyring, {
      actorStaffId: input.staffPrincipalId,
      subjectStaffId: input.assigneeStaffPrincipalId,
      action: "globe.play.support.case.assigned",
      reason: "Staff support case assignment changed.",
      requestId: input.requestId,
      metadata: { caseId: input.caseId, previousAssigneeStaffPrincipalId: record.assignedStaffPrincipalId, assigneeStaffPrincipalId: input.assigneeStaffPrincipalId },
      now
    });
    return { case: updated, replayed: false };
  });
}
