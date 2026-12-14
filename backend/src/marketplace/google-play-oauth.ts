export const GOOGLE_PLAY_PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

export interface GooglePlayOAuthConfiguration {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface GooglePlayOAuthAttempt {
  authorizationUrl: string;
  state: string;
  codeVerifier: string;
  codeChallenge: string;
  createdAt: number;
  expiresAt: number;
}

export interface GooglePlayTokenResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scope: string;
  tokenType: "Bearer";
}

export class GooglePlayOAuthError extends Error {
  constructor(readonly code: "INVALID_CONFIGURATION" | "INVALID_ATTEMPT" | "TOKEN_EXCHANGE_FAILED" | "INVALID_TOKEN_RESPONSE", message: string) {
    super(message);
    this.name = "GooglePlayOAuthError";
  }
}

function validateConfiguration(configuration: GooglePlayOAuthConfiguration): void {
  if (!configuration.clientId.trim() || !configuration.clientSecret.trim()) {
    throw new GooglePlayOAuthError("INVALID_CONFIGURATION", "Google Play OAuth client credentials are not configured.");
  }
  let redirect: URL;
  try {
    redirect = new URL(configuration.redirectUri);
  } catch {
    throw new GooglePlayOAuthError("INVALID_CONFIGURATION", "Google Play OAuth redirect URI must be an absolute URL.");
  }
  if (redirect.protocol !== "https:" && redirect.hostname !== "localhost") {
    throw new GooglePlayOAuthError("INVALID_CONFIGURATION", "Google Play OAuth redirect URI must use HTTPS.");
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}

export async function createGooglePlayOAuthAttempt(
  configuration: GooglePlayOAuthConfiguration,
  now = Date.now(),
  lifetimeMs = 10 * 60 * 1000
): Promise<GooglePlayOAuthAttempt> {
  validateConfiguration(configuration);
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(lifetimeMs) || lifetimeMs < 60_000 || lifetimeMs > 15 * 60_000) {
    throw new GooglePlayOAuthError("INVALID_ATTEMPT", "Google Play OAuth attempt lifetime is invalid.");
  }
  const stateBytes = crypto.getRandomValues(new Uint8Array(32));
  const verifierBytes = crypto.getRandomValues(new Uint8Array(32));
  const state = base64Url(stateBytes);
  const codeVerifier = base64Url(verifierBytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  const codeChallenge = base64Url(new Uint8Array(digest));
  const authorization = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  authorization.search = new URLSearchParams({
    client_id: configuration.clientId,
    redirect_uri: configuration.redirectUri,
    response_type: "code",
    scope: GOOGLE_PLAY_PUBLISHER_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256"
  }).toString();
  return {
    authorizationUrl: authorization.toString(),
    state,
    codeVerifier,
    codeChallenge,
    createdAt: now,
    expiresAt: now + lifetimeMs
  };
}

/** Exchange a one-time authorization code. Persist state/verifier server-side and consume them atomically before calling this. */
export async function exchangeGooglePlayAuthorizationCode(input: {
  configuration: GooglePlayOAuthConfiguration;
  code: string;
  codeVerifier: string;
  fetcher?: typeof fetch;
}): Promise<GooglePlayTokenResponse> {
  validateConfiguration(input.configuration);
  if (!input.code.trim() || input.code.length > 4096 || !PKCE_VERIFIER_PATTERN.test(input.codeVerifier)) {
    throw new GooglePlayOAuthError("INVALID_ATTEMPT", "A valid one-time authorization code and PKCE verifier are required.");
  }
  const fetcher = input.fetcher ?? fetch;
  let response: Response;
  try {
    response = await fetcher(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        code: input.code,
        client_id: input.configuration.clientId,
        client_secret: input.configuration.clientSecret,
        redirect_uri: input.configuration.redirectUri,
        grant_type: "authorization_code",
        code_verifier: input.codeVerifier
      }),
      signal: AbortSignal.timeout(10_000)
    });
  } catch {
    throw new GooglePlayOAuthError("TOKEN_EXCHANGE_FAILED", "Google Play authorization could not be exchanged.");
  }
  if (!response.ok) {
    throw new GooglePlayOAuthError("TOKEN_EXCHANGE_FAILED", "Google Play authorization was rejected.");
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new GooglePlayOAuthError("INVALID_TOKEN_RESPONSE", "Google Play returned an invalid token response.");
  }
  if (!payload || typeof payload !== "object") {
    throw new GooglePlayOAuthError("INVALID_TOKEN_RESPONSE", "Google Play returned an invalid token response.");
  }
  const token = payload as Record<string, unknown>;
  if (
    typeof token.access_token !== "string" || !token.access_token ||
    typeof token.refresh_token !== "string" || !token.refresh_token ||
    typeof token.expires_in !== "number" || !Number.isSafeInteger(token.expires_in) || token.expires_in < 60 ||
    typeof token.scope !== "string" || !token.scope.split(" ").includes(GOOGLE_PLAY_PUBLISHER_SCOPE) ||
    token.token_type !== "Bearer"
  ) {
    throw new GooglePlayOAuthError("INVALID_TOKEN_RESPONSE", "Google Play did not grant the required publisher scope.");
  }
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresIn: token.expires_in,
    scope: token.scope,
    tokenType: "Bearer"
  };
}
