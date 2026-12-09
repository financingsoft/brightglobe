import assert from "node:assert/strict";
import test from "node:test";
import type { Database } from "./db/client.js";
import {
  bookmarkMarketplaceApp, followMarketplaceAppBookmarkStatus, followMarketplaceDeveloper, followMarketplaceDeveloperBySlug, getMarketplaceAppBookmarkStatus, getMarketplaceDeveloperFollowStatusBySlug, listMarketplaceUserLibrary,
  removeMarketplaceAppBookmark, unfollowMarketplaceDeveloper, unfollowMarketplaceDeveloperBySlug, MarketplaceInteractionError
} from "./marketplace-user-interactions.js";

const invalid = "not-a-uuid";

test("bookmark and follow writes reject malformed IDs before touching the database", async () => {
  for (const operation of [
    () => bookmarkMarketplaceApp({} as Database, { appId: invalid, canonicalUserId: invalid }),
    () => removeMarketplaceAppBookmark({} as Database, { appId: invalid, canonicalUserId: invalid }),
    () => getMarketplaceAppBookmarkStatus({} as Database, { appId: invalid, canonicalUserId: invalid }),
    () => followMarketplaceDeveloper({} as Database, { developerId: invalid, canonicalUserId: invalid }),
    () => unfollowMarketplaceDeveloper({} as Database, { developerId: invalid, canonicalUserId: invalid }),
    () => followMarketplaceDeveloperBySlug({} as Database, { developerSlug: "Bad Slug", canonicalUserId: invalid }),
    () => getMarketplaceDeveloperFollowStatusBySlug({} as Database, { developerSlug: "Bad Slug", canonicalUserId: invalid }),
    () => unfollowMarketplaceDeveloperBySlug({} as Database, { developerSlug: "Bad Slug", canonicalUserId: invalid }),
    () => listMarketplaceUserLibrary({} as Database, { canonicalUserId: invalid })
  ]) {
    await assert.rejects(operation, (error: unknown) =>
      error instanceof MarketplaceInteractionError && error.code === "INVALID_INPUT"
    );
  }
});

test("bookmark and follow operations require UUIDv7 identifiers", async () => {
  const uuidV4 = "018f0000-0000-4000-8000-000000000001";
  await assert.rejects(
    () => bookmarkMarketplaceApp({} as Database, { appId: uuidV4, canonicalUserId: uuidV4 }),
    (error: unknown) => error instanceof MarketplaceInteractionError && error.code === "INVALID_INPUT"
  );
});

test("user-library service rejects invalid timestamps and out-of-range limits before database access", async () => {
  const valid = "018f0000-0000-7000-8000-000000000001";
  const invalidDate = new Date(Number.NaN);
  await assert.rejects(
    () => bookmarkMarketplaceApp({} as Database, { appId: valid, canonicalUserId: valid, now: invalidDate }),
    (error: unknown) => error instanceof MarketplaceInteractionError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => followMarketplaceDeveloper({} as Database, { developerId: valid, canonicalUserId: valid, now: invalidDate }),
    (error: unknown) => error instanceof MarketplaceInteractionError && error.code === "INVALID_INPUT"
  );
  for (const limit of [0, -1, 1.5, 51, Number.NaN, Number.POSITIVE_INFINITY]) {
    await assert.rejects(
      () => listMarketplaceUserLibrary({} as Database, { canonicalUserId: valid, limit }),
      (error: unknown) => error instanceof MarketplaceInteractionError && error.code === "INVALID_INPUT"
    );
  }
});
