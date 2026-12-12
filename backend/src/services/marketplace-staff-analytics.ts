import { and, asc, count, countDistinct, gte, inArray, lt, notInArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { marketplaceAnalyticsEvents } from "../db/marketplace-schema.js";
import { applyAnalyticsCohortThreshold } from "./marketplace-developer-analytics.js";

export const STAFF_MARKETPLACE_ANALYTICS_AVAILABLE_METRICS = [
  "impression",
  "detail_view",
  "search_result_click",
  "outbound_store_click",
  "bookmark",
  "follow_developer",
  "review_submitted",
  "report_submitted"
] as const;

export const STAFF_MARKETPLACE_ANALYTICS_UNAVAILABLE_METRICS = [
  "download_authorized",
  "download_started",
  "download_completed",
  "install_verified",
  "release_published"
] as const;

export type StaffMarketplaceAnalyticsMetric =
  | typeof STAFF_MARKETPLACE_ANALYTICS_AVAILABLE_METRICS[number]
  | typeof STAFF_MARKETPLACE_ANALYTICS_UNAVAILABLE_METRICS[number];

export type StaffMarketplaceAnalyticsResult = {
  from: string;
  to: string;
  toExclusive: string;
  minimumCohortSize: 5;
  unavailableMetrics: readonly string[];
  totals: Record<StaffMarketplaceAnalyticsMetric, number | null>;
  daily: Array<{ date: string } & Record<StaffMarketplaceAnalyticsMetric, number | null>>;
};

const unavailableMetricSet = new Set<string>(STAFF_MARKETPLACE_ANALYTICS_UNAVAILABLE_METRICS);

function emptyMetrics(): Record<StaffMarketplaceAnalyticsMetric, number | null> {
  return Object.fromEntries([
    ...STAFF_MARKETPLACE_ANALYTICS_AVAILABLE_METRICS.map((key) => [key, 0]),
    ...STAFF_MARKETPLACE_ANALYTICS_UNAVAILABLE_METRICS.map((key) => [key, null])
  ]) as Record<StaffMarketplaceAnalyticsMetric, number | null>;
}

export async function getStaffMarketplaceAnalytics(
  db: Pick<Database, "select">,
  input: { from: Date; to: Date; toExclusive: Date }
): Promise<StaffMarketplaceAnalyticsResult> {
  const range = and(
    gte(marketplaceAnalyticsEvents.occurredAt, input.from),
    lt(marketplaceAnalyticsEvents.occurredAt, input.toExclusive),
    notInArray(marketplaceAnalyticsEvents.botClassification, ["bot", "suspected"]),
    inArray(marketplaceAnalyticsEvents.eventName, [...STAFF_MARKETPLACE_ANALYTICS_AVAILABLE_METRICS])
  );
  const totalsRows = await db.select({
    eventName: marketplaceAnalyticsEvents.eventName,
    eventCount: count(),
    distinctUsers: countDistinct(marketplaceAnalyticsEvents.canonicalUserId)
  }).from(marketplaceAnalyticsEvents).where(range).groupBy(marketplaceAnalyticsEvents.eventName);

  const totals = emptyMetrics();
  for (const row of totalsRows) {
    if (unavailableMetricSet.has(row.eventName)) continue;
    totals[row.eventName as StaffMarketplaceAnalyticsMetric] =
      applyAnalyticsCohortThreshold(Number(row.eventCount), Number(row.distinctUsers));
  }

  const dayBucket = sql<string>`to_char(date_trunc('day', ${marketplaceAnalyticsEvents.occurredAt} AT TIME ZONE 'UTC'), 'YYYY-MM-DD')`;
  const dailyRows = await db.select({
    date: dayBucket,
    eventName: marketplaceAnalyticsEvents.eventName,
    eventCount: count(),
    distinctUsers: countDistinct(marketplaceAnalyticsEvents.canonicalUserId)
  }).from(marketplaceAnalyticsEvents).where(range)
    .groupBy(dayBucket, marketplaceAnalyticsEvents.eventName)
    .orderBy(asc(dayBucket), asc(marketplaceAnalyticsEvents.eventName));

  const dailyByDate = new Map<string, { date: string } & Record<StaffMarketplaceAnalyticsMetric, number | null>>();
  for (const row of dailyRows) {
    let day = dailyByDate.get(row.date);
    if (!day) {
      day = { date: row.date, ...emptyMetrics() };
      dailyByDate.set(row.date, day);
    }
    if (unavailableMetricSet.has(row.eventName)) continue;
    day[row.eventName as StaffMarketplaceAnalyticsMetric] =
      applyAnalyticsCohortThreshold(Number(row.eventCount), Number(row.distinctUsers));
  }

  return {
    from: input.from.toISOString().slice(0, 10),
    to: input.to.toISOString().slice(0, 10),
    toExclusive: input.toExclusive.toISOString(),
    minimumCohortSize: 5,
    unavailableMetrics: STAFF_MARKETPLACE_ANALYTICS_UNAVAILABLE_METRICS,
    totals,
    daily: [...dailyByDate.values()]
  };
}

function csvCell(value: string | number) {
  const raw = String(value);
  const safe = /^[\u0000-\u0020]*[=+\-@]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function serializeStaffMarketplaceAnalyticsCsv(data: StaffMarketplaceAnalyticsResult) {
  const keys = [
    ...STAFF_MARKETPLACE_ANALYTICS_AVAILABLE_METRICS,
    ...STAFF_MARKETPLACE_ANALYTICS_UNAVAILABLE_METRICS
  ];
  const metricValue = (key: StaffMarketplaceAnalyticsMetric, value: number | null) => {
    if (unavailableMetricSet.has(key)) return "NOT_INSTRUMENTED";
    return value === null ? "SUPPRESSED" : value;
  };
  const rows: Array<Array<string | number>> = [
    ["Globe Play staff platform analytics"],
    ["UTC range", data.from, data.to],
    ["Scope", "All tenants and apps; aggregate only"],
    [],
    ["scope", "date_utc", ...keys],
    ["total", data.from + "/" + data.to, ...keys.map((key) => metricValue(key, data.totals[key]))],
    ...data.daily.map((day) => [
      "daily",
      day.date,
      ...keys.map((key) => metricValue(key, day[key]))
    ])
  ];
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}
