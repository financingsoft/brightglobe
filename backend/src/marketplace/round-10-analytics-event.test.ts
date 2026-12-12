import assert from "node:assert/strict";
import test from "node:test";
import { buildTrustedMarketplaceAnalyticsEvent, classifyMarketplaceAnalyticsUserAgent, classifyMarketplaceMetric, marketplaceAnalyticsEventSchema } from "./round-10-analytics-event.js";
import { MarketplaceAnalyticsIngestionError, prepareMarketplaceAnalyticsEvent } from "../marketplace-analytics-ingestion-service.js";

const base = {
  eventId: "018f0000-0000-7000-8000-000000000001",
  schemaVersion: 1 as const,
  eventName: "detail_view" as const,
  occurredAt: "2026-12-10T10:00:00.000Z",
  receivedAt: "2026-12-10T10:00:01.000Z",
  sessionId: "session-12345678",
  canonicalUserId: null,
  appId: "018f0000-0000-7000-8000-000000000002",
  appVersionId: null,
  platform: "web" as const,
  locale: "en-US",
  coarseRegion: "US",
  sourceSurface: "search" as const,
  campaign: null,
  requestId: "request-12345678",
  botClassification: "human" as const,
  verificationEvidenceId: null
};

test("analytics event accepts the bounded versioned envelope", () => {
  assert.equal(marketplaceAnalyticsEventSchema.safeParse(base).success, true);
});

test("analytics event rejects undeclared precise location and device fingerprint fields", () => {
  assert.equal(marketplaceAnalyticsEventSchema.safeParse({
    ...base,
    preciseLatitude: 33.4,
    deviceFingerprint: "persistent-device-id"
  }).success, false);
});

test("trusted domain events are server-built with minimal fields and canonical identity", () => {
  const now = new Date("2026-12-12T10:00:00.000Z");
  const event = buildTrustedMarketplaceAnalyticsEvent({
    eventId: "018f0000-0000-7000-8000-000000000010",
    eventName: "review_submitted",
    occurredAt: now,
    canonicalUserId: "018f0000-0000-7000-8000-000000000011",
    appId: "018f0000-0000-7000-8000-000000000012"
  });
  assert.equal(event.eventName, "review_submitted");
  assert.equal(event.canonicalUserId, "018f0000-0000-7000-8000-000000000011");
  assert.equal(event.appId, "018f0000-0000-7000-8000-000000000012");
  assert.equal(event.occurredAt, now);
  assert.equal(event.receivedAt, now);
  assert.equal(event.locale, "und");
  assert.equal(event.platform, "unknown");
  assert.equal(event.sessionId, null);
  assert.equal(event.verificationEvidenceId, null);
  assert.equal("details" in event, false);
  assert.equal("evidence" in event, false);
});

test("trusted domain events reject malformed canonical identifiers", () => {
  assert.throws(() => buildTrustedMarketplaceAnalyticsEvent({
    eventId: "018f0000-0000-7000-8000-000000000010",
    eventName: "bookmark",
    occurredAt: new Date("2026-12-12T10:00:00.000Z"),
    canonicalUserId: "not-a-uuid",
    appId: null
  }));
});

test("verified install requires a trusted evidence reference", () => {
  assert.equal(marketplaceAnalyticsEventSchema.safeParse({
    ...base,
    eventName: "install_verified",
    verificationEvidenceId: null
  }).success, false);
  assert.equal(marketplaceAnalyticsEventSchema.safeParse({
    ...base,
    eventName: "install_verified",
    verificationEvidenceId: "018f0000-0000-7000-8000-000000000003"
  }).success, true);
});

test("download completion is never classified as a verified install", () => {
  assert.equal(classifyMarketplaceMetric({
    eventName: "download_completed",
    verificationEvidenceId: null,
    botClassification: "human"
  }), "download_completed");
});

test("bot traffic is excluded from analytics metric counts", () => {
  assert.equal(classifyMarketplaceMetric({
    eventName: "impression",
    verificationEvidenceId: null,
    botClassification: "bot"
  }), "not_a_metric");
});

test("server classifies known crawlers and automation from transient User-Agent only", () => {
  assert.equal(classifyMarketplaceAnalyticsUserAgent("Googlebot/2.1 (+http://www.google.com/bot.html)"), "bot");
  assert.equal(classifyMarketplaceAnalyticsUserAgent("curl/8.4.0"), "suspected");
  assert.equal(classifyMarketplaceAnalyticsUserAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"), "human");
  assert.equal(classifyMarketplaceAnalyticsUserAgent(null), "unknown");
});

test("suspected automation is excluded from primary metric counts", () => {
  assert.equal(classifyMarketplaceMetric({
    eventName: "impression",
    verificationEvidenceId: null,
    botClassification: "suspected"
  }), "not_a_metric");
});

test("server-derived bot classification overrides client-supplied values", () => {
  const prepared = prepareMarketplaceAnalyticsEvent(
    { ...base, botClassification: "human" },
    "018f0000-0000-7000-8000-000000000004",
    new Date("2026-12-10T11:00:00.000Z"),
    classifyMarketplaceAnalyticsUserAgent("Googlebot/2.1")
  );
  assert.equal(prepared.botClassification, "bot");
});

test("future-dated events outside the tolerance are rejected", () => {
  assert.equal(marketplaceAnalyticsEventSchema.safeParse({
    ...base,
    occurredAt: "2027-01-01T00:00:00.000Z"
  }).success, false);
});

test("client ingestion overwrites identity, receipt time and bot classification", () => {
  const receivedAt = new Date("2026-12-10T11:00:00.000Z");
  const prepared = prepareMarketplaceAnalyticsEvent({
    ...base,
    receivedAt: "2020-01-01T00:00:00.000Z",
    canonicalUserId: "018f0000-0000-7000-8000-000000000099",
    botClassification: "human"
  }, "018f0000-0000-7000-8000-000000000004", receivedAt);
  assert.equal(prepared.receivedAt, receivedAt.toISOString());
  assert.equal(prepared.canonicalUserId, "018f0000-0000-7000-8000-000000000004");
  assert.equal(prepared.botClassification, "unknown");
});

test("client ingestion rejects verified installs and domain-owned lifecycle events", () => {
  assert.throws(() => prepareMarketplaceAnalyticsEvent({
    ...base,
    eventName: "install_verified",
    verificationEvidenceId: "018f0000-0000-7000-8000-000000000003"
  }, "018f0000-0000-7000-8000-000000000004"), (error: unknown) =>
    error instanceof MarketplaceAnalyticsIngestionError && error.code === "FORBIDDEN");
  assert.throws(() => prepareMarketplaceAnalyticsEvent({
    ...base,
    eventName: "download_completed"
  }, "018f0000-0000-7000-8000-000000000004"), (error: unknown) =>
    error instanceof MarketplaceAnalyticsIngestionError && error.code === "FORBIDDEN");
});

test("client ingestion rejects undeclared personal-data fields", () => {
  assert.throws(() => prepareMarketplaceAnalyticsEvent({
    ...base,
    preciseLatitude: 33.4,
    deviceFingerprint: "persistent-device-id"
  }, "018f0000-0000-7000-8000-000000000004"), (error: unknown) =>
    error instanceof MarketplaceAnalyticsIngestionError && error.code === "INVALID_INPUT");
});
