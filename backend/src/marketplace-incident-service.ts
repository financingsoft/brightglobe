import { and, count, desc, eq, lt, notInArray } from "drizzle-orm";
import type { Database } from "./db/client.js";
import {
  marketplaceIncidentEvents,
  marketplaceIncidents,
  marketplaceNotificationDeliveries,
  supportCases
} from "./db/marketplace-schema.js";
import { createUuidV7, isUuidV7 } from "./identity/ids.js";
import { staffPrincipals } from "./db/schema.js";
import { appendTamperEvidentStaffAuditEvent, type StaffAuditKeyring } from "./staff-audit-chain.js";

export type MarketplaceIncidentType = "availability" | "security" | "data_integrity" | "provider" | "abuse" | "release" | "other";
export type MarketplaceIncidentSeverity = "sev1" | "sev2" | "sev3" | "sev4";
export type MarketplaceIncidentStatus = "investigating" | "identified" | "monitoring" | "resolved" | "closed";

export class MarketplaceIncidentError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "CONFLICT" | "INVALID_TRANSITION" | "AUDIT_SIGNING_UNAVAILABLE") {
    super(code);
    this.name = "MarketplaceIncidentError";
  }
}

const incidentTypes: MarketplaceIncidentType[] = ["availability", "security", "data_integrity", "provider", "abuse", "release", "other"];
const incidentSeverities: MarketplaceIncidentSeverity[] = ["sev1", "sev2", "sev3", "sev4"];
const incidentStatuses: MarketplaceIncidentStatus[] = ["investigating", "identified", "monitoring", "resolved", "closed"];

export function canTransitionMarketplaceIncident(from: MarketplaceIncidentStatus, to: MarketplaceIncidentStatus): boolean {
  if (from === to) return true;
  const allowed: Record<MarketplaceIncidentStatus, MarketplaceIncidentStatus[]> = {
    investigating: ["identified"],
    identified: ["monitoring"],
    monitoring: ["resolved"],
    resolved: ["closed"],
    closed: []
  };
  return allowed[from].includes(to);
}

function validateCommon(input: {
  title?: string;
  summary?: string;
  incidentType?: string;
  severity?: string;
  impactSummary?: string | null;
  reasonCode?: string;
  note?: string | null;
  idempotencyKey?: string;
  status?: string;
}) {
  if (input.title !== undefined && (input.title.trim().length < 1 || input.title.trim().length > 180)) throw new MarketplaceIncidentError("INVALID_INPUT");
  if (input.summary !== undefined && (input.summary.trim().length < 8 || input.summary.trim().length > 4000)) throw new MarketplaceIncidentError("INVALID_INPUT");
  if (input.incidentType !== undefined && !incidentTypes.includes(input.incidentType as MarketplaceIncidentType)) throw new MarketplaceIncidentError("INVALID_INPUT");
  if (input.severity !== undefined && !incidentSeverities.includes(input.severity as MarketplaceIncidentSeverity)) throw new MarketplaceIncidentError("INVALID_INPUT");
  if (input.status !== undefined && !incidentStatuses.includes(input.status as MarketplaceIncidentStatus)) throw new MarketplaceIncidentError("INVALID_INPUT");
  if (input.impactSummary !== undefined && input.impactSummary !== null && input.impactSummary.length > 1000) throw new MarketplaceIncidentError("INVALID_INPUT");
  if (input.reasonCode !== undefined && !/^[a-z][a-z0-9_.-]{1,47}$/.test(input.reasonCode)) throw new MarketplaceIncidentError("INVALID_INPUT");
  if (input.note !== undefined && input.note !== null && input.note.length > 2000) throw new MarketplaceIncidentError("INVALID_INPUT");
  if (input.idempotencyKey !== undefined && !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey)) throw new MarketplaceIncidentError("INVALID_INPUT");
}

async function fingerprintHash(value: Record<string, unknown>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function requireAuditKeyring(keyring: StaffAuditKeyring | null | undefined): asserts keyring is StaffAuditKeyring {
  if (!keyring) throw new MarketplaceIncidentError("AUDIT_SIGNING_UNAVAILABLE");
}

export async function createMarketplaceIncident(db: Database, input: {
  actorStaffPrincipalId: string;
  commanderStaffPrincipalId?: string;
  title: string;
  summary: string;
  incidentType: MarketplaceIncidentType;
  severity: MarketplaceIncidentSeverity;
  impactSummary?: string | null;
  reasonCode: string;
  note?: string | null;
  idempotencyKey: string;
  requestId?: string;
  auditKeyring: StaffAuditKeyring | null;
  now?: Date;
}) {
  const auditKeyring = input.auditKeyring;
  requireAuditKeyring(auditKeyring);
  validateCommon(input);
  if (!isUuidV7(input.actorStaffPrincipalId) ||
      (input.commanderStaffPrincipalId !== undefined && !isUuidV7(input.commanderStaffPrincipalId))) {
    throw new MarketplaceIncidentError("INVALID_INPUT");
  }
  const now = input.now ?? new Date();
  const commanderStaffPrincipalId = input.commanderStaffPrincipalId ?? input.actorStaffPrincipalId;
  const createFingerprintHash = await fingerprintHash({
    actorStaffPrincipalId: input.actorStaffPrincipalId,
    commanderStaffPrincipalId,
    title: input.title.trim(),
    summary: input.summary.trim(),
    incidentType: input.incidentType,
    severity: input.severity,
    impactSummary: input.impactSummary?.trim() || null,
    reasonCode: input.reasonCode,
    note: input.note?.trim() || null
  });
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(marketplaceIncidents)
      .where(eq(marketplaceIncidents.idempotencyKey, input.idempotencyKey)).limit(1);
    if (existing) {
      const [createEvent] = await tx.select({ metadata: marketplaceIncidentEvents.metadata })
        .from(marketplaceIncidentEvents).where(and(
          eq(marketplaceIncidentEvents.incidentId, existing.id),
          eq(marketplaceIncidentEvents.actorStaffPrincipalId, input.actorStaffPrincipalId),
          eq(marketplaceIncidentEvents.idempotencyKey, input.idempotencyKey)
        )).limit(1);
      const recordedHash = (createEvent?.metadata as Record<string, unknown> | undefined)?.requestFingerprintHash;
      if (recordedHash !== createFingerprintHash) throw new MarketplaceIncidentError("CONFLICT");
      return { incident: existing, replayed: true };
    }

    const [commander] = await tx.select({ status: staffPrincipals.status }).from(staffPrincipals)
      .where(eq(staffPrincipals.id, commanderStaffPrincipalId)).limit(1);
    if (!commander || commander.status !== "active") throw new MarketplaceIncidentError("INVALID_INPUT");

    const incidentId = createUuidV7(now.getTime());
    const [incident] = await tx.insert(marketplaceIncidents).values({
      id: incidentId,
      title: input.title.trim(),
      summary: input.summary.trim(),
      incidentType: input.incidentType,
      severity: input.severity,
      status: "investigating",
      impactSummary: input.impactSummary?.trim() || null,
      commanderStaffPrincipalId,
      createdByStaffPrincipalId: input.actorStaffPrincipalId,
      idempotencyKey: input.idempotencyKey,
      detectedAt: now,
      acknowledgedAt: now,
      version: 1,
      createdAt: now,
      updatedAt: now
    }).onConflictDoNothing({ target: marketplaceIncidents.idempotencyKey }).returning();
    if (!incident) {
      const [raced] = await tx.select().from(marketplaceIncidents)
        .where(eq(marketplaceIncidents.idempotencyKey, input.idempotencyKey)).limit(1);
      const [raceEvent] = raced ? await tx.select({ metadata: marketplaceIncidentEvents.metadata })
        .from(marketplaceIncidentEvents).where(and(
          eq(marketplaceIncidentEvents.incidentId, raced.id),
          eq(marketplaceIncidentEvents.actorStaffPrincipalId, input.actorStaffPrincipalId),
          eq(marketplaceIncidentEvents.idempotencyKey, input.idempotencyKey)
        )).limit(1) : [];
      const recordedHash = (raceEvent?.metadata as Record<string, unknown> | undefined)?.requestFingerprintHash;
      if (!raced || recordedHash !== createFingerprintHash) throw new MarketplaceIncidentError("CONFLICT");
      return { incident: raced, replayed: true };
    }
    await tx.insert(marketplaceIncidentEvents).values({
      id: createUuidV7(now.getTime() + 1),
      incidentId,
      actorStaffPrincipalId: input.actorStaffPrincipalId,
      eventType: "created",
      reasonCode: input.reasonCode,
      note: input.note?.trim() || null,
      metadata: { severity: input.severity, incidentType: input.incidentType, commanderStaffPrincipalId, requestFingerprintHash: createFingerprintHash },
      idempotencyKey: input.idempotencyKey,
      createdAt: now
    });
    await appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
      actorStaffId: input.actorStaffPrincipalId,
      action: "globe.play.incident.created",
      reason: input.reasonCode,
      requestId: input.requestId,
      metadata: { incidentId, severity: input.severity, incidentType: input.incidentType },
      now
    });
    return { incident, replayed: false };
  });
}
export async function listMarketplaceIncidents(db: Database, input: {
  limit?: number;
  status?: MarketplaceIncidentStatus;
  severity?: MarketplaceIncidentSeverity;
  before?: Date;
}) {
  const limit = Math.max(1, Math.min(input.limit ?? 50, 100));
  const filters = [
    ...(input.status ? [eq(marketplaceIncidents.status, input.status)] : []),
    ...(input.severity ? [eq(marketplaceIncidents.severity, input.severity)] : []),
    ...(input.before ? [lt(marketplaceIncidents.createdAt, input.before)] : [])
  ];
  return db.select().from(marketplaceIncidents)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(marketplaceIncidents.createdAt), desc(marketplaceIncidents.id))
    .limit(limit);
}

export async function getMarketplaceIncident(db: Database, incidentId: string) {
  const [incident] = await db.select().from(marketplaceIncidents)
    .where(eq(marketplaceIncidents.id, incidentId)).limit(1);
  if (!incident) throw new MarketplaceIncidentError("NOT_FOUND");
  const events = await db.select().from(marketplaceIncidentEvents)
    .where(eq(marketplaceIncidentEvents.incidentId, incidentId))
    .orderBy(desc(marketplaceIncidentEvents.createdAt), desc(marketplaceIncidentEvents.id))
    .limit(100);
  return { ...incident, events };
}

export async function updateMarketplaceIncident(db: Database, input: {
  incidentId: string;
  actorStaffPrincipalId: string;
  expectedVersion: number;
  status?: MarketplaceIncidentStatus;
  severity?: MarketplaceIncidentSeverity;
  commanderStaffPrincipalId?: string;
  title?: string;
  summary?: string;
  impactSummary?: string | null;
  reasonCode: string;
  note?: string | null;
  idempotencyKey: string;
  requestId?: string;
  auditKeyring: StaffAuditKeyring | null;
  now?: Date;
}) {
  const auditKeyring = input.auditKeyring;
  requireAuditKeyring(auditKeyring);
  validateCommon(input);
  if (!isUuidV7(input.incidentId) || !isUuidV7(input.actorStaffPrincipalId) ||
      (input.commanderStaffPrincipalId !== undefined && !isUuidV7(input.commanderStaffPrincipalId)) ||
      !Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw new MarketplaceIncidentError("INVALID_INPUT");
  }
  const now = input.now ?? new Date();
  const requestFingerprint = {
    expectedVersion: input.expectedVersion,
    status: input.status ?? null,
    severity: input.severity ?? null,
    commanderStaffPrincipalId: input.commanderStaffPrincipalId ?? null,
    title: input.title?.trim() ?? null,
    summary: input.summary?.trim() ?? null,
    impactSummary: input.impactSummary === undefined ? "unchanged" : input.impactSummary?.trim() || null,
    reasonCode: input.reasonCode,
    note: input.note?.trim() || null
  };
  const requestFingerprintHash = await fingerprintHash(requestFingerprint);
  return db.transaction(async (tx) => {
    const [existingEvent] = await tx.select({
      id: marketplaceIncidentEvents.id,
      reasonCode: marketplaceIncidentEvents.reasonCode,
      note: marketplaceIncidentEvents.note,
      metadata: marketplaceIncidentEvents.metadata
    }).from(marketplaceIncidentEvents).where(and(
      eq(marketplaceIncidentEvents.incidentId, input.incidentId),
      eq(marketplaceIncidentEvents.actorStaffPrincipalId, input.actorStaffPrincipalId),
      eq(marketplaceIncidentEvents.idempotencyKey, input.idempotencyKey)
    )).limit(1);
    const [current] = await tx.select().from(marketplaceIncidents)
      .where(eq(marketplaceIncidents.id, input.incidentId)).limit(1);
    if (!current) throw new MarketplaceIncidentError("NOT_FOUND");
    if (existingEvent) {
      const recordedHash = (existingEvent.metadata as Record<string, unknown>).requestFingerprintHash;
      if (existingEvent.reasonCode !== input.reasonCode || existingEvent.note !== (input.note?.trim() || null) ||
          recordedHash !== requestFingerprintHash) throw new MarketplaceIncidentError("CONFLICT");
      return { incident: current, replayed: true };
    }
    if (current.version !== input.expectedVersion) throw new MarketplaceIncidentError("CONFLICT");
    if (current.status === "closed") throw new MarketplaceIncidentError("INVALID_TRANSITION");

    const nextStatus = input.status ?? current.status as MarketplaceIncidentStatus;
    if (!canTransitionMarketplaceIncident(current.status as MarketplaceIncidentStatus, nextStatus)) {
      throw new MarketplaceIncidentError("INVALID_TRANSITION");
    }
    const nextSeverity = input.severity ?? current.severity as MarketplaceIncidentSeverity;
    const nextCommander = input.commanderStaffPrincipalId ?? current.commanderStaffPrincipalId;
    if (nextCommander !== current.commanderStaffPrincipalId) {
      const [commander] = await tx.select({ status: staffPrincipals.status }).from(staffPrincipals)
        .where(eq(staffPrincipals.id, nextCommander)).limit(1);
      if (!commander || commander.status !== "active") throw new MarketplaceIncidentError("INVALID_INPUT");
    }
    const title = input.title?.trim() ?? current.title;
    const summary = input.summary?.trim() ?? current.summary;
    const impactSummary = input.impactSummary === undefined ? current.impactSummary : input.impactSummary?.trim() || null;
    const changed = nextStatus !== current.status || nextSeverity !== current.severity ||
      nextCommander !== current.commanderStaffPrincipalId || title !== current.title ||
      summary !== current.summary || impactSummary !== current.impactSummary || Boolean(input.note?.trim());
    if (!changed) throw new MarketplaceIncidentError("INVALID_INPUT");

    const statusChanged = nextStatus !== current.status;
    const resolvedAt = statusChanged && nextStatus === "resolved" ? now : current.resolvedAt;
    const closedAt = statusChanged && nextStatus === "closed" ? now : current.closedAt;
    const [incident] = await tx.update(marketplaceIncidents).set({
      status: nextStatus,
      severity: nextSeverity,
      commanderStaffPrincipalId: nextCommander,
      title,
      summary,
      impactSummary,
      resolvedAt,
      closedAt,
      version: current.version + 1,
      updatedAt: now
    }).where(and(
      eq(marketplaceIncidents.id, input.incidentId),
      eq(marketplaceIncidents.version, input.expectedVersion)
    )).returning();
    if (!incident) {
      const [racedEvent] = await tx.select({
        reasonCode: marketplaceIncidentEvents.reasonCode,
        note: marketplaceIncidentEvents.note,
        metadata: marketplaceIncidentEvents.metadata
      }).from(marketplaceIncidentEvents).where(and(
        eq(marketplaceIncidentEvents.incidentId, input.incidentId),
        eq(marketplaceIncidentEvents.actorStaffPrincipalId, input.actorStaffPrincipalId),
        eq(marketplaceIncidentEvents.idempotencyKey, input.idempotencyKey)
      )).limit(1);
      const racedHash = (racedEvent?.metadata as Record<string, unknown> | undefined)?.requestFingerprintHash;
      if (racedEvent && racedEvent.reasonCode === input.reasonCode &&
          racedEvent.note === (input.note?.trim() || null) && racedHash === requestFingerprintHash) {
        const [latest] = await tx.select().from(marketplaceIncidents)
          .where(eq(marketplaceIncidents.id, input.incidentId)).limit(1);
        if (latest) return { incident: latest, replayed: true };
      }
      throw new MarketplaceIncidentError("CONFLICT");
    }

    const eventType = statusChanged && nextStatus === "closed" ? "closed" : statusChanged && nextStatus === "resolved" ? "resolved" :
      (input.note?.trim() && nextStatus === current.status && nextSeverity === current.severity &&
       nextCommander === current.commanderStaffPrincipalId && title === current.title &&
       summary === current.summary && impactSummary === current.impactSummary) ? "note_added" : "updated";
    const metadata = {
      fromStatus: current.status, toStatus: nextStatus,
      fromSeverity: current.severity, toSeverity: nextSeverity,
      commanderChanged: nextCommander !== current.commanderStaffPrincipalId,
      version: incident.version
    };
    await tx.insert(marketplaceIncidentEvents).values({
      id: createUuidV7(now.getTime() + 1),
      incidentId: input.incidentId,
      actorStaffPrincipalId: input.actorStaffPrincipalId,
      eventType,
      reasonCode: input.reasonCode,
      note: input.note?.trim() || null,
      metadata: { ...metadata, requestFingerprintHash },
      idempotencyKey: input.idempotencyKey,
      createdAt: now
    });
    const action = eventType === "closed" ? "globe.play.incident.closed" :
      eventType === "resolved" ? "globe.play.incident.resolved" :
      eventType === "note_added" ? "globe.play.incident.note.added" : "globe.play.incident.updated";
    await appendTamperEvidentStaffAuditEvent(tx, auditKeyring, {
      actorStaffId: input.actorStaffPrincipalId,
      action,
      reason: input.reasonCode,
      requestId: input.requestId,
      metadata: { incidentId: input.incidentId, ...metadata },
      now
    });
    return { incident, replayed: false };
  });
}

export async function getMarketplaceOperationsHealth(db: Database, now = new Date()) {
  const [incidentRows, deadLetterRows, stuckLeaseRows, supportRows, overdueSupportRows] = await Promise.all([
    db.select({ severity: marketplaceIncidents.severity, value: count() })
      .from(marketplaceIncidents)
      .where(notInArray(marketplaceIncidents.status, ["resolved", "closed"]))
      .groupBy(marketplaceIncidents.severity),
    db.select({ value: count() }).from(marketplaceNotificationDeliveries)
      .where(eq(marketplaceNotificationDeliveries.status, "dead_letter")),
    db.select({ value: count() }).from(marketplaceNotificationDeliveries)
      .where(and(
        eq(marketplaceNotificationDeliveries.status, "processing"),
        lt(marketplaceNotificationDeliveries.leaseExpiresAt, now)
      )),
    db.select({ status: supportCases.status, value: count() }).from(supportCases)
      .where(notInArray(supportCases.status, ["resolved", "closed"]))
      .groupBy(supportCases.status),
    db.select({ value: count() }).from(supportCases)
      .where(and(
        notInArray(supportCases.status, ["resolved", "closed"]),
        lt(supportCases.slaDueAt, now)
      ))
  ]);
  const incidentsBySeverity = { sev1: 0, sev2: 0, sev3: 0, sev4: 0 };
  for (const row of incidentRows) {
    if (row.severity in incidentsBySeverity) incidentsBySeverity[row.severity as keyof typeof incidentsBySeverity] = Number(row.value);
  }
  const openIncidents = Object.values(incidentsBySeverity).reduce((sum, value) => sum + value, 0);
  const openSupportCases = supportRows.reduce((sum, row) => sum + Number(row.value), 0);
  const escalatedSupportCases = Number(supportRows.find((row) => row.status === "escalated")?.value ?? 0);
  const overdueSupportCases = Number(overdueSupportRows[0]?.value ?? 0);
  const deadLetterNotifications = Number(deadLetterRows[0]?.value ?? 0);
  const expiredNotificationLeases = Number(stuckLeaseRows[0]?.value ?? 0);
  const status = incidentsBySeverity.sev1 > 0 ? "critical" :
    incidentsBySeverity.sev2 > 0 || deadLetterNotifications > 0 || expiredNotificationLeases > 0 || escalatedSupportCases > 0 || overdueSupportCases > 0 ? "degraded" : "healthy";
  return {
    status,
    generatedAt: now.toISOString(),
    signals: {
      openIncidents,
      incidentsBySeverity,
      openSupportCases,
      escalatedSupportCases,
      overdueSupportCases,
      deadLetterNotifications,
      expiredNotificationLeases
    }
  };
}
