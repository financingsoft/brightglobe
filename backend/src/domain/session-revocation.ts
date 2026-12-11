/**
 * A session may only be revoked through the session-management API when it
 * is not the session authenticating the current request. The current session
 * must be ended through Better Auth's sign-out endpoint.
 */
export function canRevokeSession(sessionId: string, currentSessionId: string): boolean {
  return sessionId.length > 0 && sessionId !== currentSessionId;
}


/**
 * Stable idempotency key for a single committed session-revocation operation.
 * JSON encoding avoids delimiter ambiguity; sorting makes DB return order irrelevant.
 * Session identifiers are hashed and never included in notification content or keys.
 */
export async function sessionRevocationNotificationIdempotencyKey(sessionIds: string[]): Promise<string> {
  if (sessionIds.length === 0 || sessionIds.some((id) => id.length === 0)) {
    throw new TypeError("At least one valid session identifier is required.");
  }
  const canonicalIds = [...sessionIds].sort();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(canonicalIds))
  );
  const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return "security.sessions.revoked:" + fingerprint;
}
