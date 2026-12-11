import assert from "node:assert/strict";
import test from "node:test";
import { canRevokeSession, sessionRevocationNotificationIdempotencyKey } from "./session-revocation.js";

test("does not allow the current session to be revoked by the session-management API", () => {
  assert.equal(canRevokeSession("current-session", "current-session"), false);
});

test("allows a different session to be revoked", () => {
  assert.equal(canRevokeSession("other-session", "current-session"), true);
});

test("rejects an empty session identifier", () => {
  assert.equal(canRevokeSession("", "current-session"), false);
});


test("session revocation notification idempotency key is stable regardless of database row order", async () => {
  const first = await sessionRevocationNotificationIdempotencyKey(["session-b", "session-a"]);
  const second = await sessionRevocationNotificationIdempotencyKey(["session-a", "session-b"]);
  assert.equal(first, second);
  assert.match(first, /^security\\.sessions\\.revoked:[a-f0-9]{64}$/);
});

test("session revocation notification idempotency key changes for a different revoked set", async () => {
  const first = await sessionRevocationNotificationIdempotencyKey(["session-a", "session-b"]);
  const second = await sessionRevocationNotificationIdempotencyKey(["session-a", "session-c"]);
  assert.notEqual(first, second);
});

test("session revocation notification idempotency key does not expose raw session identifiers", async () => {
  const secretSessionId = "private-session-identifier-123";
  const key = await sessionRevocationNotificationIdempotencyKey([secretSessionId]);
  assert.equal(key.includes(secretSessionId), false);
});

test("session revocation notification idempotency key rejects empty input and empty identifiers", async () => {
  await assert.rejects(() => sessionRevocationNotificationIdempotencyKey([]), TypeError);
  await assert.rejects(() => sessionRevocationNotificationIdempotencyKey([""]), TypeError);
});
