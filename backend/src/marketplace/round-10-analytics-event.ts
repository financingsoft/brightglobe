import { z } from "zod";

export const MARKETPLACE_ANALYTICS_EVENT_NAMES = [
  "impression",
  "detail_view",
  "search",
  "search_result_click",
  "bookmark",
  "follow_developer",
  "outbound_store_click",
  "download_authorized",
  "download_started",
  "download_completed",
  "install_verified",
  "review_submitted",
  "report_submitted",
  "release_published"
] as const;

export const marketplaceAnalyticsEventSchema = z.object({
  eventId: z.string().uuid(),
  schemaVersion: z.literal(1),
  eventName: z.enum(MARKETPLACE_ANALYTICS_EVENT_NAMES),
  occurredAt: z.string().datetime({ offset: true }),
  receivedAt: z.string().datetime({ offset: true }),
  sessionId: z.string().min(8).max(128).nullable(),
  canonicalUserId: z.string().uuid().nullable(),
  appId: z.string().uuid().nullable(),
  appVersionId: z.string().uuid().nullable(),
  platform: z.enum(["android", "ios", "web", "unknown"]),
  locale: z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).max(35),
  coarseRegion: z.string().regex(/^[A-Z]{2}$/).nullable(),
  sourceSurface: z.enum(["home", "search", "category", "collection", "app_detail", "developer", "external", "unknown"]),
  campaign: z.string().max(80).nullable(),
  requestId: z.string().min(8).max(128).nullable(),
  botClassification: z.enum(["human", "suspected", "bot", "unknown"]),
  verificationEvidenceId: z.string().uuid().nullable()
}).strict().superRefine((event, context) => {
  if (event.eventName === "install_verified" && !event.verificationEvidenceId) {
    context.addIssue({
      code: "custom",
      path: ["verificationEvidenceId"],
      message: "Verified install events require a trusted evidence reference."
    });
  }
  if (event.eventName !== "install_verified" && event.verificationEvidenceId) {
    context.addIssue({
      code: "custom",
      path: ["verificationEvidenceId"],
      message: "Install evidence is only valid for verified install events."
    });
  }
  if (Date.parse(event.occurredAt) > Date.parse(event.receivedAt) + 5 * 60 * 1000) {
    context.addIssue({
      code: "custom",
      path: ["occurredAt"],
      message: "Event occurrence time is too far in the future."
    });
  }
});

export type MarketplaceAnalyticsEvent = z.infer<typeof marketplaceAnalyticsEventSchema>;

export type MarketplaceTrustedAnalyticsEventName = Extract<
  MarketplaceAnalyticsEvent["eventName"],
  "bookmark" | "follow_developer" | "review_submitted" | "report_submitted"
>;

export function buildTrustedMarketplaceAnalyticsEvent(input: {
  eventId: string;
  eventName: MarketplaceTrustedAnalyticsEventName;
  occurredAt: Date;
  canonicalUserId: string;
  appId: string | null;
}) {
  const timestamp = input.occurredAt.toISOString();
  const parsed = marketplaceAnalyticsEventSchema.parse({
    eventId: input.eventId,
    schemaVersion: 1,
    eventName: input.eventName,
    occurredAt: timestamp,
    receivedAt: timestamp,
    sessionId: null,
    canonicalUserId: input.canonicalUserId,
    appId: input.appId,
    appVersionId: null,
    platform: "unknown",
    locale: "und",
    coarseRegion: null,
    sourceSurface: "unknown",
    campaign: null,
    requestId: null,
    botClassification: "unknown",
    verificationEvidenceId: null
  });
  return { ...parsed, occurredAt: input.occurredAt, receivedAt: input.occurredAt };
}

export type MarketplaceBotClassification = "human" | "suspected" | "bot" | "unknown";

/**
 * Classify only from the transient User-Agent header. The raw header is never
 * persisted. Known crawler signatures are excluded from primary metrics;
 * common command-line/headless clients are marked suspected for conservative
 * exclusion without treating the signal as an authorization decision.
 */
export function classifyMarketplaceAnalyticsUserAgent(
  userAgent: string | null | undefined
): MarketplaceBotClassification {
  if (!userAgent?.trim()) return "unknown";
  if (/\b(?:googlebot|bingbot|duckduckbot|baiduspider|yandexbot|slurp|crawler|spider|facebookexternalhit|twitterbot|linkedinbot|semrushbot|ahrefsbot)\b/i.test(userAgent)) {
    return "bot";
  }
  if (/\b(?:curl|wget|python-requests|python-urllib|go-http-client|httpie|headlesschrome|phantomjs|selenium|playwright|puppeteer)\b/i.test(userAgent)) {
    return "suspected";
  }
  return "human";
}

export type MarketplaceMetric =
  | "impression"
  | "detail_view"
  | "outbound_click"
  | "download_authorized"
  | "download_started"
  | "download_completed"
  | "verified_install"
  | "not_a_metric";

export function classifyMarketplaceMetric(
  event: Pick<MarketplaceAnalyticsEvent, "eventName" | "verificationEvidenceId" | "botClassification">
): MarketplaceMetric {
  if (event.botClassification === "bot" || event.botClassification === "suspected") return "not_a_metric";
  switch (event.eventName) {
    case "impression": return "impression";
    case "detail_view": return "detail_view";
    case "outbound_store_click":
    case "search_result_click": return "outbound_click";
    case "download_authorized": return "download_authorized";
    case "download_started": return "download_started";
    case "download_completed": return "download_completed";
    case "install_verified":
      return event.verificationEvidenceId ? "verified_install" : "not_a_metric";
    default: return "not_a_metric";
  }
}
