import assert from "node:assert/strict";
import test from "node:test";
import { projectionOutboxEventSchema, projectionQueueMessageSchema } from "./projection-events.js";

const app = {
  id: "018f47b2-5c20-7a00-8000-000000000001",
  slug: "sample-app",
  name: "Sample App",
  tagline: null,
  description: "Published description",
  appType: "app",
  contentLocale: "en",
  publisher: { slug: "sample-publisher", name: "Sample Publisher", verificationStatus: "verified", websiteUrl: null },
  categories: [],
  media: [],
  platforms: [],
  latestVersions: [],
  privacyPolicyUrl: null,
  supportUrl: null,
  websiteUrl: null,
  publishedAt: "2026-11-10T12:00:00.000Z",
  updatedAt: "2026-11-10T12:00:00.000Z"
};

test("accepts a sanitized app projection event with matching identity", () => {
  const parsed = projectionOutboxEventSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-8000-000000000010",
    schemaVersion: 1,
    aggregateVersion: 3,
    occurredAt: "2026-11-10T12:00:00.000Z",
    eventType: "app.projection.upsert.v1",
    aggregate: { type: "app", id: app.id, slug: app.slug },
    locale: "en",
    invalidationTags: ["app:sample-app", "app:sample-app:reviews", "app:sample-app:rating", "developer:sample-publisher", "locale:en"],
    projection: app
  });
  assert.equal(parsed.success, true);
});

test("rejects an app projection whose slug or locale differs from its event envelope", () => {
  const parsed = projectionOutboxEventSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-8000-000000000010",
    schemaVersion: 1,
    aggregateVersion: 3,
    occurredAt: "2026-11-10T12:00:00.000Z",
    eventType: "app.projection.upsert.v1",
    aggregate: { type: "app", id: app.id, slug: "different-app" },
    locale: "zh-CN",
    invalidationTags: ["app:sample-app", "app:sample-app:reviews", "app:sample-app:rating", "developer:sample-publisher", "locale:zh-CN"],
    projection: app
  });
  assert.equal(parsed.success, false);
});

test("rejects private fields in a public projection event", () => {
  const parsed = projectionOutboxEventSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-8000-000000000010",
    schemaVersion: 1,
    aggregateVersion: 3,
    occurredAt: "2026-11-10T12:00:00.000Z",
    eventType: "app.projection.upsert.v1",
    aggregate: { type: "app", id: app.id, slug: app.slug },
    locale: "en",
    invalidationTags: ["app:sample-app", "app:sample-app:reviews", "app:sample-app:rating", "developer:sample-publisher", "locale:en"],
    projection: { ...app, ownerEmail: "private@example.test" }
  });
  assert.equal(parsed.success, false);
});

test("queue message contains only event reference, not projection payload", () => {
  assert.equal(projectionQueueMessageSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-8000-000000000010",
    schemaVersion: 1
  }).success, true);
  assert.equal(projectionQueueMessageSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-8000-000000000010",
    schemaVersion: 1,
    projection: app
  }).success, false);
});
test("rejects incomplete invalidation scope", () => {
  const parsed = projectionOutboxEventSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-8000-000000000010",
    schemaVersion: 1,
    aggregateVersion: 3,
    occurredAt: "2026-11-10T12:00:00.000Z",
    eventType: "app.projection.upsert.v1",
    aggregate: { type: "app", id: app.id, slug: app.slug },
    locale: "en",
    invalidationTags: ["app:sample-app", "locale:en"],
    projection: app
  });
  assert.equal(parsed.success, false);
});

test("accepts app deletion with historical relationship invalidation tags", () => {
  const parsed = projectionOutboxEventSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-8000-000000000011",
    schemaVersion: 1,
    aggregateVersion: 4,
    occurredAt: "2026-11-10T13:00:00.000Z",
    eventType: "app.projection.delete.v1",
    aggregate: { type: "app", id: app.id, slug: app.slug },
    locale: "en",
    invalidationTags: ["app:sample-app", "app:sample-app:reviews", "app:sample-app:rating", "developer:sample-publisher", "category:productivity", "locale:en"]
  });
  assert.equal(parsed.success, true);
});


const reviewProjection = {
  id: "018f47b2-5c20-7a00-8000-000000000021",
  title: "A useful review",
  body: "The app works well for the workflow I needed.",
  rating: 5,
  author: { displayName: "Reader", publisherAffiliation: "none" },
  appVersion: null,
  createdAt: "2026-11-10T12:00:00.000Z",
  helpfulCount: null,
  publisherResponse: {
    body: "Thank you for the thoughtful feedback. We have addressed the reported issue.",
    publishedAt: "2026-11-11T12:00:00.000Z"
  }
};

test("accepts a sanitized first-party review projection with required cache scope", () => {
  const parsed = projectionOutboxEventSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-8000-000000000022",
    schemaVersion: 1,
    aggregateVersion: 2,
    occurredAt: "2026-11-10T12:00:00.000Z",
    eventType: "review.projection.upsert.v1",
    aggregate: { type: "review", id: reviewProjection.id, appSlug: "sample-app" },
    locale: "en",
    invalidationTags: ["app:sample-app", "app:sample-app:reviews", "app:sample-app:rating", "locale:en"],
    projection: reviewProjection
  });
  assert.equal(parsed.success, true);
});

test("rejects canonical identity, email, moderation and private evidence in review projections", () => {
  for (const privateField of [
    { canonicalUserId: "018f47b2-5c20-7a00-8000-000000000099" },
    { email: "reader@example.test" },
    { moderationEvidence: { source: "private" } },
    { staffPrincipalId: "018f47b2-5c20-7a00-8000-000000000098" }
  ]) {
    const parsed = projectionOutboxEventSchema.safeParse({
      eventId: "018f47b2-5c20-7a00-8000-000000000023",
      schemaVersion: 1,
      aggregateVersion: 2,
      occurredAt: "2026-11-10T12:00:00.000Z",
      eventType: "review.projection.upsert.v1",
      aggregate: { type: "review", id: reviewProjection.id, appSlug: "sample-app" },
      locale: "en",
      invalidationTags: ["app:sample-app", "app:sample-app:reviews", "app:sample-app:rating", "locale:en"],
      projection: { ...reviewProjection, ...privateField }
    });
    assert.equal(parsed.success, false);
  }
});

test("publisher response projection is public-content-only and rejects private moderation fields", () => {
  const parsed = projectionOutboxEventSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-0000-000000000025",
    schemaVersion: 1,
    aggregateVersion: 4,
    occurredAt: "2026-11-11T12:00:00.000Z",
    eventType: "review.projection.upsert.v1",
    aggregate: { type: "review", id: reviewProjection.id, appSlug: "sample-app" },
    locale: "en",
    invalidationTags: ["app:sample-app", "app:sample-app:reviews", "app:sample-app:rating", "locale:en"],
    projection: reviewProjection
  });
  assert.equal(parsed.success, true);
  const leaked = projectionOutboxEventSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-0000-000000000026",
    schemaVersion: 1,
    aggregateVersion: 4,
    occurredAt: "2026-11-11T12:00:00.000Z",
    eventType: "review.projection.upsert.v1",
    aggregate: { type: "review", id: reviewProjection.id, appSlug: "sample-app" },
    locale: "en",
    invalidationTags: ["app:sample-app", "app:sample-app:reviews", "app:sample-app:rating", "locale:en"],
    projection: { ...reviewProjection, publisherResponse: { ...reviewProjection.publisherResponse, staffPrincipalId: "018f47b2-5c20-7a00-8000-000000000099" } }
  });
  assert.equal(leaked.success, false);
});

test("accepts review tombstones without a public content payload", () => {
  const parsed = projectionOutboxEventSchema.safeParse({
    eventId: "018f47b2-5c20-7a00-8000-000000000024",
    schemaVersion: 1,
    aggregateVersion: 3,
    occurredAt: "2026-11-10T13:00:00.000Z",
    eventType: "review.projection.delete.v1",
    aggregate: { type: "review", id: reviewProjection.id, appSlug: "sample-app" },
    locale: "en",
    invalidationTags: ["app:sample-app", "app:sample-app:reviews", "app:sample-app:rating", "locale:en"]
  });
  assert.equal(parsed.success, true);
});
