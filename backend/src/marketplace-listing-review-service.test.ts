import assert from "node:assert/strict";
import test from "node:test";
import type { Database } from "./db/client.js";
import { createUuidV7 } from "./identity/ids.js";
import {
  claimListingReview as claimListingReviewRaw,
  ListingReviewAssignmentError,
  recordListingReviewFinding as recordListingReviewFindingRaw,
  ListingReviewFindingError,
  requestListingChanges as requestListingChangesRaw,
  ListingReviewChangesRequestedError,
  decideListingReview as decideListingReviewRaw,
  ListingReviewDecisionError
} from "./marketplace-listing-review-service.js";
import { parseStaffAuditKeyring } from "./staff-audit-chain.js";

const testAuditKeyring = parseStaffAuditKeyring(
  JSON.stringify({ "unit-test": btoa("01234567890123456789012345678901") }),
  "unit-test"
)!;

const claimListingReview = (db: Database, input: Omit<Parameters<typeof claimListingReviewRaw>[1], "auditKeyring">) =>
  claimListingReviewRaw(db, { ...input, auditKeyring: testAuditKeyring });
const recordListingReviewFinding = (db: Database, input: Omit<Parameters<typeof recordListingReviewFindingRaw>[1], "auditKeyring">) =>
  recordListingReviewFindingRaw(db, { ...input, auditKeyring: testAuditKeyring });
const requestListingChanges = (db: Database, input: Omit<Parameters<typeof requestListingChangesRaw>[1], "auditKeyring">) =>
  requestListingChangesRaw(db, { ...input, auditKeyring: testAuditKeyring });
const decideListingReview = (db: Database, input: Omit<Parameters<typeof decideListingReviewRaw>[1], "auditKeyring">) =>
  decideListingReviewRaw(db, { ...input, auditKeyring: testAuditKeyring });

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

test("listing review finding validates idempotency before opening a transaction", async () => {
  await assert.rejects(
    () => recordListingReviewFinding({} as Database, {
      submissionId: createUuidV7(),
      staffPrincipalId: createUuidV7(),
      idempotencyKey: "short",
      reasonCode: "policy.issue",
      note: "The listing needs clarification"
    }),
    (error: unknown) => error instanceof ListingReviewFindingError && error.code === "INVALID_INPUT"
  );
});

test("listing review finding rejects oversized evidence before opening a transaction", async () => {
  await assert.rejects(
    () => recordListingReviewFinding({} as Database, {
      submissionId: createUuidV7(),
      staffPrincipalId: createUuidV7(),
      idempotencyKey: "finding-request-0001",
      reasonCode: "policy.issue",
      note: "The listing needs clarification",
      evidence: { payload: "x".repeat(17000) }
    }),
    (error: unknown) => error instanceof ListingReviewFindingError && error.code === "INVALID_INPUT"
  );
});

test("request listing changes validates idempotency and note before opening a transaction", async () => {
  await assert.rejects(
    () => requestListingChanges({} as Database, {
      submissionId: createUuidV7(),
      staffPrincipalId: createUuidV7(),
      idempotencyKey: "short",
      reasonCode: "metadata.missing",
      note: "Please add the missing privacy policy URL."
    }),
    (error: unknown) => error instanceof ListingReviewChangesRequestedError && error.code === "INVALID_INPUT"
  );
});

test("listing decision validates independent approval inputs before opening a transaction", async () => {
  await assert.rejects(
    () => decideListingReview({} as Database, {
      submissionId: createUuidV7(),
      approverStaffPrincipalId: createUuidV7(),
      idempotencyKey: "short",
      decision: "approved",
      reasonCode: "policy.pass",
      note: "The listing satisfies the review requirements."
    }),
    (error: unknown) => error instanceof ListingReviewDecisionError && error.code === "INVALID_INPUT"
  );
});
