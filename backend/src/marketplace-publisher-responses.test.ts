import assert from "node:assert/strict";
import test from "node:test";
import type { Database } from "./db/client.js";
import {
  createMarketplacePublisherResponse, editMarketplacePublisherResponse,
  getMarketplacePublisherResponse, MarketplacePublisherResponseError
} from "./marketplace-publisher-responses.js";

const invalid = "not-a-uuid";
const valid = "018f47b2-5c20-7a00-8000-000000000001";
const input = {
  developerId: valid, appId: valid, reviewId: valid, canonicalUserId: valid,
  body: "A plain-text publisher response."
};

test("publisher response mutations reject invalid identifiers and body before database access", async () => {
  await assert.rejects(
    () => createMarketplacePublisherResponse({} as Database, { ...input, developerId: invalid }),
    (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => createMarketplacePublisherResponse({} as Database, { ...input, body: " " }),
    (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => editMarketplacePublisherResponse({} as Database, { ...input, reviewId: invalid }),
    (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => getMarketplacePublisherResponse({} as Database, { ...input, canonicalUserId: invalid }),
    (error: unknown) => error instanceof MarketplacePublisherResponseError && error.code === "INVALID_INPUT"
  );
});
