import assert from "node:assert/strict";
import test from "node:test";
import {
  createGooglePlayOAuthAttempt,
  exchangeGooglePlayAuthorizationCode,
  GOOGLE_PLAY_PUBLISHER_SCOPE,
  GooglePlayOAuthError
} from "./google-play-oauth.js";

const configuration = {
  clientId: "globe-client.apps.googleusercontent.com",
  clientSecret: "test-client-secret",
  redirectUri: "https://api.globeapps.com/api/v1/play/google/oauth/callback"
};

test("Google Play OAuth creates independent state and S256 PKCE attempts", async () => {
  const first = await createGooglePlayOAuthAttempt(configuration, 1_000_000);
  const second = await createGooglePlayOAuthAttempt(configuration, 1_000_000);
  assert.notEqual(first.state, second.state);
  assert.notEqual(first.codeVerifier, second.codeVerifier);
  assert.match(first.state, /^[A-Za-z0-9_-]{43}$/);
  assert.match(first.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(first.codeChallenge, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(first.expiresAt - first.createdAt, 600_000);
  const url = new URL(first.authorizationUrl);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("scope"), GOOGLE_PLAY_PUBLISHER_SCOPE);
  assert.equal(url.searchParams.get("state"), first.state);
  assert.equal(url.searchParams.get("code_challenge"), first.codeChallenge);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
});

test("Google Play OAuth rejects insecure redirect and unbounded attempt lifetime", async () => {
  await assert.rejects(
    createGooglePlayOAuthAttempt({ ...configuration, redirectUri: "http://api.globeapps.com/callback" }),
    (error: unknown) => error instanceof GooglePlayOAuthError && error.code === "INVALID_CONFIGURATION"
  );
  await assert.rejects(
    createGooglePlayOAuthAttempt(configuration, Date.now(), 60_000 * 16),
    (error: unknown) => error instanceof GooglePlayOAuthError && error.code === "INVALID_ATTEMPT"
  );
});

test("Google Play authorization code exchange uses the fixed token endpoint and PKCE verifier", async () => {
  let requestedUrl = "";
  let submitted = new URLSearchParams();
  const result = await exchangeGooglePlayAuthorizationCode({
    configuration,
    code: "one-time-code",
    codeVerifier: "a".repeat(43),
    fetcher: async (input, init) => {
      requestedUrl = String(input);
      submitted = new URLSearchParams(String(init?.body));
      return Response.json({
        access_token: "access-token",
        refresh_token: "refresh-token",
        expires_in: 3600,
        scope: GOOGLE_PLAY_PUBLISHER_SCOPE,
        token_type: "Bearer"
      });
    }
  });
  assert.equal(requestedUrl, "https://oauth2.googleapis.com/token");
  assert.equal(submitted.get("grant_type"), "authorization_code");
  assert.equal(submitted.get("code_verifier"), "a".repeat(43));
  assert.equal(submitted.get("client_secret"), configuration.clientSecret);
  assert.equal(result.refreshToken, "refresh-token");
  assert.equal(result.scope, GOOGLE_PLAY_PUBLISHER_SCOPE);
});

test("Google Play OAuth rejects token responses without publisher scope or refresh token", async () => {
  await assert.rejects(
    exchangeGooglePlayAuthorizationCode({
      configuration, code: "code", codeVerifier: "b".repeat(43),
      fetcher: async () => Response.json({
        access_token: "access", refresh_token: "refresh", expires_in: 3600,
        scope: "openid", token_type: "Bearer"
      })
    }),
    (error: unknown) => error instanceof GooglePlayOAuthError && error.code === "INVALID_TOKEN_RESPONSE"
  );
});

test("Google Play OAuth does not expose provider error bodies", async () => {
  await assert.rejects(
    exchangeGooglePlayAuthorizationCode({
      configuration, code: "code", codeVerifier: "c".repeat(43),
      fetcher: async () => new Response("sensitive-provider-error", { status: 400 })
    }),
    (error: unknown) => error instanceof GooglePlayOAuthError &&
      error.code === "TOKEN_EXCHANGE_FAILED" &&
      !error.message.includes("sensitive-provider-error")
  );
});
