import { and, count, eq, gte, lt, notInArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { developerMemberships, apps, marketplaceAnalyticsEvents } from "../db/marketplace-schema.js";

export class DeveloperAnalyticsError extends Error {
  constructor(readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN", message: string) {
    super(message);
    this.name = "DeveloperAnalyticsError";
  }
}

export interface DeveloperAnalyticsInput {
  developerId: string;
  actorCanonicalUserId: string;
  from: Date;
  toExclusive: Date;
  appId?: string;
}

const METRICS = [
  "impression", "detail_view", "search_result_click", "outbound_store_click",
  "download_authorized", "download_started", "download_completed", "install_verified"
] as const;

type MetricName = typeof METRICS[number];

export const MINIMUM_ANALYTICS_COHORT_SIZE = 5;

export function applyAnalyticsCohortThreshold(eventCount: number, distinctUsers: number): number | null {
  return distinctUsers >= MINIMUM_ANALYTICS_COHORT_SIZE ? eventCount : null;
}

function emptyMetrics(): Record<MetricName, number | null> {
  return {
    impression: 0, detail_view: 0, search_result_click: 0, outbound_store_click: 0,
    download_authorized: 0, download_started: 0, download_completed: 0, install_verified: 0
  };
}

/**
 * Returns aggregate-only analytics for an active developer member.
 * No user/session identifiers or raw event rows leave this service.
 */
export async function getDeveloperAnalytics(db: Database, input: DeveloperAnalyticsInput) {
  if (!Number.isFinite(input.from.getTime()) || !Number.isFinite(input.toExclusive.getTime()) ||
      input.toExclusive <= input.from || input.toExclusive.getTime() - input.from.getTime() > 90 * 24 * 60 * 60 * 1000) {
    throw new DeveloperAnalyticsError("INVALID_INPUT", "Analytics date range must be between one and 90 days.");
  }

  const [membership] = await db.select({ role: developerMemberships.role })
    .from(developerMemberships)
    .where(and(
      eq(developerMemberships.developerId, input.developerId),
      eq(developerMemberships.canonicalUserId, input.actorCanonicalUserId),
      eq(developerMemberships.status, "active")
    )).limit(1);

  if (!membership) throw new DeveloperAnalyticsError("NOT_FOUND", "Developer organization was not found.");
  if (!["owner", "admin", "analyst"].includes(membership.role)) {
    throw new DeveloperAnalyticsError("FORBIDDEN", "You do not have permission to view developer analytics.");
  }

  if (input.appId) {
    const [ownedApp] = await db.select({ id: apps.id }).from(apps)
      .where(and(eq(apps.id, input.appId), eq(apps.developerId, input.developerId))).limit(1);
    if (!ownedApp) throw new DeveloperAnalyticsError("NOT_FOUND", "The requested app was not found.");
  }

  const predicates = [
    eq(apps.developerId, input.developerId),
    gte(marketplaceAnalyticsEvents.occurredAt, input.from),
    lt(marketplaceAnalyticsEvents.occurredAt, input.toExclusive),
    notInArray(marketplaceAnalyticsEvents.botClassification, ["bot", "suspected"])
  ];
  if (input.appId) predicates.push(eq(marketplaceAnalyticsEvents.appId, input.appId));

  const where = and(...predicates);
  const byEvent = await db.select({
    eventName: marketplaceAnalyticsEvents.eventName,
    total: count(),
    distinctUsers: sql<number>`count(distinct ${marketplaceAnalyticsEvents.canonicalUserId})::int`
  }).from(marketplaceAnalyticsEvents)
    .innerJoin(apps, eq(apps.id, marketplaceAnalyticsEvents.appId))
    .where(where)
    .groupBy(marketplaceAnalyticsEvents.eventName);

  const dayKey = sql<string>`to_char(date_trunc('day', ${marketplaceAnalyticsEvents.occurredAt} AT TIME ZONE 'UTC'), 'YYYY-MM-DD')`;
  const byDay = await db.select({
    date: dayKey,
    eventName: marketplaceAnalyticsEvents.eventName,
    total: count(),
    distinctUsers: sql<number>`count(distinct ${marketplaceAnalyticsEvents.canonicalUserId})::int`
  }).from(marketplaceAnalyticsEvents)
    .innerJoin(apps, eq(apps.id, marketplaceAnalyticsEvents.appId))
    .where(where)
    .groupBy(dayKey, marketplaceAnalyticsEvents.eventName)
    .orderBy(dayKey);

  const totals = emptyMetrics();
  for (const row of byEvent) {
    if ((METRICS as readonly string[]).includes(row.eventName)) totals[row.eventName as MetricName] = applyAnalyticsCohortThreshold(row.total, row.distinctUsers);
  }
  const daily = new Map<string, Record<MetricName, number | null>>();
  for (const row of byDay) {
    if (!(METRICS as readonly string[]).includes(row.eventName)) continue;
    const values = daily.get(row.date) ?? emptyMetrics();
    values[row.eventName as MetricName] = applyAnalyticsCohortThreshold(row.total, row.distinctUsers);
    daily.set(row.date, values);
  }

  return {
    from: input.from.toISOString(),
    toExclusive: input.toExclusive.toISOString(),
    appId: input.appId ?? null,
    totals,
    daily: [...daily.entries()].map(([date, metrics]) => ({ date, ...metrics }))
  };
}
