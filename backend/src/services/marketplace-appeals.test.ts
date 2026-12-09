import assert from "node:assert/strict";
import test from "node:test";
import type { Database } from "../db/client.js";
import { createUuidV7 } from "../identity/ids.js";
import {
  MarketplaceAppealError,
  submitMarketplaceListingAppeal,
  decideMarketplaceListingAppeal
} from "./marketplace-appeals.js";

test("listing appeal rejects malformed identities before opening a transaction", async () => {
  await assert.rejects(
    () => submitMarketplaceListingAppeal({} as Database, {
      developerId: "bad",
      appId: createUuidV7(),
      submissionId: createUuidV7(),
      appellantCanonicalUserId: createUuidV7(),
      idempotencyKey: "appeal-request-0001",
      reason: "The rejection should be reviewed again."
    }),
    (error: unknown) => error instanceof MarketplaceAppealError && error.code === "INVALID_INPUT"
  );
});

test("listing appeal requires a bounded meaningful reason and evidence", async () => {
  await assert.rejects(
    () => submitMarketplaceListingAppeal({} as Database, {
      developerId: createUuidV7(),
      appId: createUuidV7(),
      submissionId: createUuidV7(),
      appellantCanonicalUserId: createUuidV7(),
      idempotencyKey: "appeal-request-0001",
      reason: "short"
    }),
    (error: unknown) => error instanceof MarketplaceAppealError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => submitMarketplaceListingAppeal({} as Database, {
      developerId: createUuidV7(),
      appId: createUuidV7(),
      submissionId: createUuidV7(),
      appellantCanonicalUserId: createUuidV7(),
      idempotencyKey: "appeal-request-0002",
      reason: "The rejection should be reviewed again.",
      evidence: { attachment: "x".repeat(17000) }
    }),
    (error: unknown) => error instanceof MarketplaceAppealError && error.code === "INVALID_INPUT"
  );
});

test("appeal decision requires a fresh idempotency key and independent outcome", async () => {
  await assert.rejects(
    () => decideMarketplaceListingAppeal({} as Database, {
      appealId: createUuidV7(),
      staffPrincipalId: createUuidV7(),
      idempotencyKey: "short",
      outcome: "overturned",
      reasonCode: "appeal.reopened",
      note: "The original rejection did not address the submitted evidence."
    }),
    (error: unknown) => error instanceof MarketplaceAppealError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => decideMarketplaceListingAppeal({} as Database, {
      appealId: createUuidV7(),
      staffPrincipalId: createUuidV7(),
      idempotencyKey: "appeal-decision-0001",
      outcome: "invalid" as unknown as "upheld",
      reasonCode: "appeal.reopened",
      note: "The original rejection did not address the submitted evidence."
    }),
    (error: unknown) => error instanceof MarketplaceAppealError && error.code === "INVALID_INPUT"
  );
});
