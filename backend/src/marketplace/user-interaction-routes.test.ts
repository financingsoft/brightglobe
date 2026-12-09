import assert from "node:assert/strict";
import test from "node:test";
import { createMarketplaceUserInteractionRoutes } from "./user-interaction-routes.js";

test("user interaction routes require server-resolved canonical identity", async () => {
  const app = createMarketplaceUserInteractionRoutes({
    resolveIdentity: async () => null,
    interactions: {
      bookmark: async () => ({}), bookmarkStatus: async () => ({ bookmarked: false }), unbookmark: async () => ({}), follow: async () => ({}),
      unfollow: async () => ({}), followBySlug: async () => ({}), followStatus: async () => ({ following: false }), unfollowBySlug: async () => ({}), library: async () => ({})
    },
    rateLimit: async () => true
  });
  const response = await app.request("/me/library");
  assert.equal(response.status, 401);
  assert.match(response.headers.get("cache-control") ?? "", /private, no-store/);
});

test("bookmark status is authenticated, canonical-user scoped and private", async () => {
  let received: unknown;
  const app = createMarketplaceUserInteractionRoutes({
    resolveIdentity: async () => ({ canonicalUserId: "018f0000-0000-7000-8000-000000000001" }),
    interactions: {
      bookmark: async () => ({}),
      bookmarkStatus: async (input) => { received = input; return { bookmarked: true }; },
      unbookmark: async () => ({}), follow: async () => ({}), unfollow: async () => ({}),
      followBySlug: async () => ({}), followStatus: async () => ({ following: false }),
      unfollowBySlug: async () => ({}), library: async () => ({})
    },
    rateLimit: async () => true
  });
  const response = await app.request("/apps/018f0000-0000-7000-8000-000000000001/bookmark");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /private, no-store/);
  assert.deepEqual(received, { appId: "018f0000-0000-7000-8000-000000000001", canonicalUserId: "018f0000-0000-7000-8000-000000000001" });
});

test("library route passes only authenticated user and bounded limit to service", async () => {
  let received: unknown;
  const app = createMarketplaceUserInteractionRoutes({
    resolveIdentity: async () => ({ canonicalUserId: "018f0000-0000-7000-8000-000000000001" }),
    interactions: {
      bookmark: async () => ({}), bookmarkStatus: async () => ({ bookmarked: false }), unbookmark: async () => ({}), follow: async () => ({}),
      unfollow: async () => ({}), followBySlug: async () => ({}), followStatus: async () => ({ following: false }), unfollowBySlug: async () => ({}),
      library: async (input) => { received = input; return { bookmarks: [], follows: [] }; }
    },
    rateLimit: async () => true
  });
  const response = await app.request("/me/library?limit=15");
  assert.equal(response.status, 200);
  assert.deepEqual(received, { canonicalUserId: "018f0000-0000-7000-8000-000000000001", limit: 15 });
});

test("library route rejects unbounded pagination", async () => {
  const app = createMarketplaceUserInteractionRoutes({
    resolveIdentity: async () => ({ canonicalUserId: "018f0000-0000-7000-8000-000000000001" }),
    interactions: {
      bookmark: async () => ({}), bookmarkStatus: async () => ({ bookmarked: false }), unbookmark: async () => ({}), follow: async () => ({}),
      unfollow: async () => ({}), followBySlug: async () => ({}), followStatus: async () => ({ following: false }), unfollowBySlug: async () => ({}), library: async () => ({})
    },
    rateLimit: async () => true
  });
  const response = await app.request("/me/library?limit=5000");
  assert.equal(response.status, 400);
});

test("publisher follow by public slug is authenticated and server-identity scoped", async () => {
  let received: unknown;
  const app = createMarketplaceUserInteractionRoutes({
    resolveIdentity: async () => ({ canonicalUserId: "018f0000-0000-7000-8000-000000000001" }),
    interactions: {
      bookmark: async () => ({}), bookmarkStatus: async () => ({ bookmarked: false }), unbookmark: async () => ({}), follow: async () => ({}),
      unfollow: async () => ({}), library: async () => ({}),
      followBySlug: async (input) => { received = input; return { following: true, changed: true }; },
      followStatus: async (input) => { received = input; return { following: true }; },
      unfollowBySlug: async () => ({ following: false, changed: true })
    },
    rateLimit: async () => true
  });
  const response = await app.request("/developers/by-slug/studio-example/follow", { method: "POST" });
  assert.equal(response.status, 201);
  assert.deepEqual(received, { developerSlug: "studio-example", canonicalUserId: "018f0000-0000-7000-8000-000000000001" });
});

test("publisher follow status is authenticated, canonical-user scoped and private", async () => {
  let received: unknown;
  const app = createMarketplaceUserInteractionRoutes({
    resolveIdentity: async () => ({ canonicalUserId: "018f0000-0000-7000-8000-000000000001" }),
    interactions: {
      bookmark: async () => ({}), bookmarkStatus: async () => ({ bookmarked: false }), unbookmark: async () => ({}), follow: async () => ({}),
      unfollow: async () => ({}), followBySlug: async () => ({}),
      followStatus: async (input) => { received = input; return { following: true }; },
      unfollowBySlug: async () => ({}), library: async () => ({})
    },
    rateLimit: async () => true
  });
  const response = await app.request("/developers/by-slug/studio-example/follow");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") ?? "", /private, no-store/);
  assert.deepEqual(received, { developerSlug: "studio-example", canonicalUserId: "018f0000-0000-7000-8000-000000000001" });
});

test("publisher follow by slug rejects malformed slugs", async () => {
  const app = createMarketplaceUserInteractionRoutes({
    resolveIdentity: async () => ({ canonicalUserId: "018f0000-0000-7000-8000-000000000001" }),
    interactions: {
      bookmark: async () => ({}), bookmarkStatus: async () => ({ bookmarked: false }), unbookmark: async () => ({}), follow: async () => ({}),
      unfollow: async () => ({}), followBySlug: async () => ({}), followStatus: async () => ({ following: false }), unfollowBySlug: async () => ({}), library: async () => ({})
    },
    rateLimit: async () => true
  });
  const response = await app.request("/developers/by-slug/Bad%20Slug/follow", { method: "POST" });
  assert.equal(response.status, 400);
});


test("all user interaction routes fail closed when rate limiting is blocked or unavailable", async () => {
  const requests = [
    ["GET", "/me/library"],
    ["GET", "/apps/018f0000-0000-7000-8000-000000000001/bookmark"],
    ["POST", "/apps/018f0000-0000-7000-8000-000000000001/bookmark"],
    ["DELETE", "/apps/018f0000-0000-7000-8000-000000000001/bookmark"],
    ["POST", "/developers/018f0000-0000-7000-8000-000000000001/follow"],
    ["DELETE", "/developers/018f0000-0000-7000-8000-000000000001/follow"],
    ["GET", "/developers/by-slug/studio-example/follow"],
    ["POST", "/developers/by-slug/studio-example/follow"],
    ["DELETE", "/developers/by-slug/studio-example/follow"]
  ] as const;
  const rateLimitCases = [
    { rateLimit: async () => false, expectedStatus: 429 },
    { rateLimit: async () => { throw new Error("rate limiter unavailable"); }, expectedStatus: 503 }
  ];

  for (const [method, path] of requests) {
    for (const rateLimitCase of rateLimitCases) {
      let interactionCalls = 0;
      const interaction = async () => {
        interactionCalls += 1;
        return {};
      };
      const app = createMarketplaceUserInteractionRoutes({
        resolveIdentity: async () => ({ canonicalUserId: "018f0000-0000-7000-8000-000000000001" }),
        interactions: {
          bookmark: interaction,
          bookmarkStatus: interaction,
          unbookmark: interaction,
          follow: interaction,
          unfollow: interaction,
          followBySlug: interaction,
          followStatus: interaction,
          unfollowBySlug: interaction,
          library: interaction
        },
        rateLimit: rateLimitCase.rateLimit
      });

      const response = await app.request(path, { method });
      assert.equal(response.status, rateLimitCase.expectedStatus, `${method} ${path}`);
      assert.match(response.headers.get("cache-control") ?? "", /private, no-store/);
      assert.equal(interactionCalls, 0, `${method} ${path} must not reach the interaction service`);
    }
  }
});


test("every user interaction route rejects missing identity before rate limiting or data access", async () => {
  const requests = [
    ["GET", "/me/library"],
    ["GET", "/apps/018f0000-0000-7000-8000-000000000001/bookmark"],
    ["POST", "/apps/018f0000-0000-7000-8000-000000000001/bookmark"],
    ["DELETE", "/apps/018f0000-0000-7000-8000-000000000001/bookmark"],
    ["POST", "/developers/018f0000-0000-7000-8000-000000000001/follow"],
    ["DELETE", "/developers/018f0000-0000-7000-8000-000000000001/follow"],
    ["GET", "/developers/by-slug/studio-example/follow"],
    ["POST", "/developers/by-slug/studio-example/follow"],
    ["DELETE", "/developers/by-slug/studio-example/follow"]
  ] as const;

  for (const [method, path] of requests) {
    let rateLimitCalls = 0;
    let interactionCalls = 0;
    const interaction = async () => {
      interactionCalls += 1;
      return {};
    };
    const app = createMarketplaceUserInteractionRoutes({
      resolveIdentity: async () => null,
      interactions: {
        bookmark: interaction,
        bookmarkStatus: interaction,
        unbookmark: interaction,
        follow: interaction,
        unfollow: interaction,
        followBySlug: interaction,
        followStatus: interaction,
        unfollowBySlug: interaction,
        library: interaction
      },
      rateLimit: async () => {
        rateLimitCalls += 1;
        return true;
      }
    });

    const response = await app.request(path, { method });
    assert.equal(response.status, 401, `${method} ${path}`);
    assert.match(response.headers.get("cache-control") ?? "", /private, no-store/);
    assert.equal(rateLimitCalls, 0, `${method} ${path} must reject before rate limiting`);
    assert.equal(interactionCalls, 0, `${method} ${path} must not reach the interaction service`);
  }
});
