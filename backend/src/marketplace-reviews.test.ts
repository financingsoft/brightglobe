import assert from "node:assert/strict";
import test from "node:test";
import type { Database } from "./db/client.js";
import { MarketplaceReviewError, submitMarketplaceReview, editMarketplaceReview, getMarketplaceReviewVoteStatuses, listMarketplaceUserReviews, voteOnMarketplaceReview, withdrawMarketplaceReview } from "./marketplace-reviews.js";

const bad = "not-a-uuid";
test("review writes reject invalid identifiers and content before database access", async () => {
  await assert.rejects(() => submitMarketplaceReview({} as Database, { appId: bad, canonicalUserId: bad, rating: 9, body: "" }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT");
  await assert.rejects(() => editMarketplaceReview({} as Database, { reviewId: bad, canonicalUserId: bad, rating: 0, body: "" }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT");
  await assert.rejects(() => withdrawMarketplaceReview({} as Database, { reviewId: bad, canonicalUserId: bad }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT");
  await assert.rejects(() => voteOnMarketplaceReview({} as Database, { reviewId: bad, canonicalUserId: bad, vote: "helpful" }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT");
});
test("review APIs require UUIDv7 canonical identities", async () => {
  const uuidV4 = "018f0000-0000-4000-8000-000000000001";
  await assert.rejects(() => submitMarketplaceReview({} as Database, { appId: uuidV4, canonicalUserId: uuidV4, rating: 5, body: "Good" }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT");
});

test("review vote status rejects invalid identifiers before database access", async () => {
  const valid = "018f0000-0000-7000-8000-000000000001";
  await assert.rejects(
    () => getMarketplaceReviewVoteStatuses({} as Database, { reviewIds: [bad], canonicalUserId: valid }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => getMarketplaceReviewVoteStatuses({} as Database, { reviewIds: [valid], canonicalUserId: bad }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT"
  );
});
test("review vote rejects an invalid timestamp before database access", async () => {
  const valid = "018f0000-0000-7000-8000-000000000001";
  await assert.rejects(
    () => voteOnMarketplaceReview({} as Database, {
      reviewId: valid, canonicalUserId: valid, vote: "helpful", now: new Date(Number.NaN)
    }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT"
  );
});

test("my review history rejects invalid identity and pagination before database access", async () => {
  const valid = "018f0000-0000-7000-8000-000000000001";
  await assert.rejects(() => listMarketplaceUserReviews({} as Database, { canonicalUserId: bad }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT");
  await assert.rejects(() => listMarketplaceUserReviews({} as Database, { canonicalUserId: valid, limit: 0 }),
    (error: unknown) => error instanceof MarketplaceReviewError && error.code === "INVALID_INPUT");
});
