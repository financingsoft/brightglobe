import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { supportCases, supportCaseEvents } from "./db/marketplace-schema.js";
import { createUuidV7 } from "./identity/ids.js";

const overdueStatuses = ["open", "in_progress", "waiting_requester", "waiting_internal"] as const;
const MAX_BATCH_SIZE = 100;

export function getSupportCaseSlaDueAt(createdAt: Date, slaHours = 24): Date {
  if (!Number.isFinite(createdAt.getTime()) || !Number.isFinite(slaHours) || slaHours < 1 || slaHours > 168) {
    throw new RangeError("Support case SLA must be between 1 and 168 hours from a valid creation time.");
  }
  return new Date(createdAt.getTime() + slaHours * 60 * 60 * 1000);
}

export function supportCaseSlaIdempotencyKey(caseId: string, fromVersion: number): string {
  return "sla-overdue-v1:" + caseId + ":" + fromVersion;
}

/**
 * Escalates overdue cases using an optimistic version compare-and-set.
 * Multiple cron invocations may overlap safely: only one transaction can
 * advance a case version and append its corresponding immutable event.
 */
export async function escalateOverdueSupportCases(db: Database, input: {
  now?: Date;
  batchSize?: number;
}) {
  const now = input.now ?? new Date();
  const batchSize = input.batchSize ?? 50;
  if (!Number.isFinite(now.getTime()) || !Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
    throw new RangeError("A valid sweep time and batch size between 1 and 100 are required.");
  }

  return db.transaction(async (tx) => {
    const candidates = await tx.select({
      id: supportCases.id,
      status: supportCases.status,
      aggregateVersion: supportCases.aggregateVersion,
      slaDueAt: supportCases.slaDueAt
    }).from(supportCases)
      .where(and(
        lte(supportCases.slaDueAt, now),
        inArray(supportCases.status, [...overdueStatuses])
      ))
      .orderBy(asc(supportCases.slaDueAt), asc(supportCases.createdAt), asc(supportCases.id))
      .limit(batchSize);

    let escalated = 0;
    for (const candidate of candidates) {
      const [updated] = await tx.update(supportCases).set({
        status: "escalated",
        aggregateVersion: candidate.aggregateVersion + 1,
        updatedAt: now
      }).where(and(
        eq(supportCases.id, candidate.id),
        eq(supportCases.aggregateVersion, candidate.aggregateVersion),
        eq(supportCases.status, candidate.status),
        lte(supportCases.slaDueAt, now),
        inArray(supportCases.status, [...overdueStatuses])
      )).returning({
        id: supportCases.id,
        aggregateVersion: supportCases.aggregateVersion
      });
      if (!updated) continue;

      await tx.insert(supportCaseEvents).values({
        id: createUuidV7(),
        caseId: updated.id,
        actorKind: "system",
        actorCanonicalUserId: null,
        actorStaffPrincipalId: null,
        eventType: "sla_escalated",
        reasonCode: "sla_overdue",
        requestId: null,
        idempotencyKey: supportCaseSlaIdempotencyKey(candidate.id, candidate.aggregateVersion),
        fromVersion: candidate.aggregateVersion,
        toVersion: updated.aggregateVersion,
        metadata: {
          fromStatus: candidate.status,
          toStatus: "escalated",
          slaDueAt: candidate.slaDueAt?.toISOString() ?? null
        },
        createdAt: now
      });
      escalated += 1;
    }
    return { examined: candidates.length, escalated, batchSize };
  });
}
