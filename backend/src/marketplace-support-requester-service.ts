import { and, desc, eq, lt, sql } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { apps, developers, supportCases, supportCaseEvents, supportCaseMessages } from "./db/marketplace-schema.js";
import { createUuidV7 } from "./identity/ids.js";
import { SupportCaseServiceError } from "./marketplace-support-case-service.js";
import { getSupportCaseSlaDueAt } from "./marketplace-support-sla-service.js";

const validIdempotencyKey = (value: string) => /^[A-Za-z0-9._:-]{16,128}$/.test(value);
const categories = ["account_access", "listing_correction", "download_issue", "safety_report", "privacy_request", "copyright_complaint", "developer_dispute", "other"] as const;

export async function createRequesterSupportCase(db: Database, input: {
  canonicalUserId: string; category: typeof categories[number]; subject: string; body: string;
  developerId?: string; appId?: string; idempotencyKey: string; requestId?: string;
}) {
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (!validIdempotencyKey(input.idempotencyKey) || !categories.includes(input.category) ||
      subject.length < 1 || subject.length > 180 || body.length < 1 || body.length > 8000 ||
      (input.appId && !input.developerId)) {
    throw new SupportCaseServiceError("INVALID_INPUT", "A valid idempotency key, category, subject and message are required.");
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.canonical_user_id', ${input.canonicalUserId}, true)`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.canonicalUserId}), hashtext(${input.idempotencyKey}))`);
    const [existing] = await tx.select().from(supportCaseEvents).where(and(
      eq(supportCaseEvents.actorCanonicalUserId, input.canonicalUserId),
      eq(supportCaseEvents.eventType, "case_created"),
      eq(supportCaseEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (existing) {
      const [record] = await tx.select().from(supportCases).where(and(
        eq(supportCases.id, existing.caseId),
        eq(supportCases.requesterCanonicalUserId, input.canonicalUserId)
      )).limit(1);
      const [message] = await tx.select().from(supportCaseMessages).where(and(
        eq(supportCaseMessages.caseId, existing.caseId),
        eq(supportCaseMessages.authorCanonicalUserId, input.canonicalUserId)
      )).limit(1);
      if (!record || record.subject !== subject || record.category !== input.category || !message || message.body !== body) {
        throw new SupportCaseServiceError("IDEMPOTENCY_CONFLICT", "The idempotency key was already used for a different support request.");
      }
      return { case: record, replayed: true };
    }
    if (input.developerId) {
      const [developer] = await tx.select({ id: developers.id }).from(developers).where(eq(developers.id, input.developerId)).limit(1);
      if (!developer) throw new SupportCaseServiceError("NOT_FOUND", "The selected developer organization does not exist.");
    }
    if (input.appId) {
      const [app] = await tx.select({ id: apps.id }).from(apps).where(and(eq(apps.id, input.appId), eq(apps.developerId, input.developerId!))).limit(1);
      if (!app) throw new SupportCaseServiceError("NOT_FOUND", "The selected app does not belong to that developer organization.");
    }
    const now = new Date();
    const caseId = createUuidV7();
    const privacyClassification = ["safety_report", "privacy_request", "copyright_complaint", "developer_dispute"].includes(input.category) ? "restricted" : "standard";
    const slaDueAt = getSupportCaseSlaDueAt(now);
    const record = {
      id: caseId, requesterCanonicalUserId: input.canonicalUserId,
      developerId: input.developerId ?? null, appId: input.appId ?? null,
      category: input.category, priority: "normal", status: "open",
      privacyClassification, assignedStaffPrincipalId: null, slaDueAt,
      aggregateVersion: 1, subject, createdAt: now, updatedAt: now, closedAt: null
    };
    await tx.insert(supportCases).values({ id: caseId, requesterCanonicalUserId: input.canonicalUserId, developerId: input.developerId ?? null, appId: input.appId ?? null, category: input.category, privacyClassification, slaDueAt, subject, createdAt: now, updatedAt: now });
    const messageId = createUuidV7();
    await tx.insert(supportCaseMessages).values({
      id: messageId, caseId, authorKind: "requester", authorCanonicalUserId: input.canonicalUserId,
      visibility: "requester", body, createdAt: now
    });
    await tx.insert(supportCaseEvents).values({
      id: createUuidV7(), caseId, actorKind: "requester", actorCanonicalUserId: input.canonicalUserId,
      eventType: "case_created", reasonCode: input.category,
      requestId: input.requestId ?? null, idempotencyKey: input.idempotencyKey,
      fromVersion: null, toVersion: 1, metadata: { messageId, slaDueAt: slaDueAt.toISOString() }, createdAt: now
    });
    return { case: record, replayed: false };
  });
}

export async function listRequesterSupportCases(db: Database, input: { canonicalUserId: string; limit?: number; before?: Date }) {
  const limit = Math.max(1, Math.min(input.limit ?? 20, 50));
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.canonical_user_id', ${input.canonicalUserId}, true)`);
    return tx.select().from(supportCases).where(and(
      eq(supportCases.requesterCanonicalUserId, input.canonicalUserId),
      ...(input.before ? [lt(supportCases.createdAt, input.before)] : [])
    )).orderBy(desc(supportCases.createdAt), desc(supportCases.id)).limit(limit);
  });
}

export async function getRequesterSupportCase(db: Database, input: { caseId: string; canonicalUserId: string }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.canonical_user_id', ${input.canonicalUserId}, true)`);
    const [record] = await tx.select().from(supportCases).where(and(
      eq(supportCases.id, input.caseId),
      eq(supportCases.requesterCanonicalUserId, input.canonicalUserId)
    )).limit(1);
    if (!record) throw new SupportCaseServiceError("NOT_FOUND", "The support case does not exist.");
    const messages = await tx.select({
    id: supportCaseMessages.id, authorKind: supportCaseMessages.authorKind,
    visibility: supportCaseMessages.visibility, body: supportCaseMessages.body,
    createdAt: supportCaseMessages.createdAt
    }).from(supportCaseMessages).where(and(
      eq(supportCaseMessages.caseId, input.caseId),
      eq(supportCaseMessages.visibility, "requester")
    )).orderBy(supportCaseMessages.createdAt, supportCaseMessages.id);
    return { ...record, messages };
  });
}

export async function appendRequesterSupportMessage(db: Database, input: {
  caseId: string; canonicalUserId: string; body: string; idempotencyKey: string; requestId?: string;
}) {
  const body = input.body.trim();
  if (!validIdempotencyKey(input.idempotencyKey) || body.length < 1 || body.length > 8000) {
    throw new SupportCaseServiceError("INVALID_INPUT", "A valid idempotency key and message body are required.");
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.canonical_user_id', ${input.canonicalUserId}, true)`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.caseId}), hashtext(${input.idempotencyKey}))`);
    const [existing] = await tx.select().from(supportCaseEvents).where(and(
      eq(supportCaseEvents.caseId, input.caseId),
      eq(supportCaseEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    if (existing) {
      const messageId = typeof existing.metadata === "object" && existing.metadata !== null && "messageId" in existing.metadata
        ? String(existing.metadata.messageId) : "";
      const [message] = messageId ? await tx.select().from(supportCaseMessages).where(and(
        eq(supportCaseMessages.id, messageId),
        eq(supportCaseMessages.caseId, input.caseId),
        eq(supportCaseMessages.authorCanonicalUserId, input.canonicalUserId)
      )).limit(1) : [];
      if (!message || message.body !== body || existing.actorCanonicalUserId !== input.canonicalUserId || existing.eventType !== "message_added") {
        throw new SupportCaseServiceError("IDEMPOTENCY_CONFLICT", "The idempotency key was already used for a different request.");
      }
      return { message, replayed: true };
    }
    const [record] = await tx.select().from(supportCases).where(and(
      eq(supportCases.id, input.caseId),
      eq(supportCases.requesterCanonicalUserId, input.canonicalUserId)
    )).limit(1);
    if (!record) throw new SupportCaseServiceError("NOT_FOUND", "The support case does not exist.");
    if (record.status === "closed") throw new SupportCaseServiceError("CONFLICT", "Closed support cases cannot receive messages.");
    const now = new Date();
    const message = {
      id: createUuidV7(), caseId: input.caseId, authorKind: "requester" as const,
      authorCanonicalUserId: input.canonicalUserId,
      visibility: "requester" as const, body, createdAt: now
    };
    await tx.insert(supportCaseMessages).values(message);
    await tx.insert(supportCaseEvents).values({
      id: createUuidV7(), caseId: input.caseId, actorKind: "requester",
      actorCanonicalUserId: input.canonicalUserId,
      eventType: "message_added", reasonCode: "requester_reply", requestId: input.requestId ?? null,
      idempotencyKey: input.idempotencyKey, fromVersion: record.aggregateVersion,
      toVersion: record.aggregateVersion, metadata: { messageId: message.id }, createdAt: now
    });
    return { message, replayed: false };
  });
}
