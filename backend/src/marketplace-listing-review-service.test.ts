import assert from "node:assert/strict";
import test from "node:test";
import type { Database } from "./db/client.js";
import { createUuidV7 } from "./identity/ids.js";
import {
  claimListingReview,
  ListingReviewAssignmentError
} from "./marketplace-listing-review-service.js";

test("listing review claim rejects malformed identifiers before opening a transaction", async () => {
  await assert.rejects(
    () => claimListingReview({} as Database, {
      submissionId: "not-a-uuid",
      staffPrincipalId: createUuidV7(),
      reason: "Claim this submission for review"
    }),
    (error: unknown) => error instanceof ListingReviewAssignmentError && error.code === "INVALID_INPUT"
  );
});

test("listing review claim requires a meaningful bounded reason", async () => {
  await assert.rejects(
    () => claimListingReview({} as Database, {
      submissionId: createUuidV7(),
      staffPrincipalId: createUuidV7(),
      reason: "short"
    }),
    (error: unknown) => error instanceof ListingReviewAssignmentError && error.code === "INVALID_INPUT"
  );
});
