import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptGooglePlayRefreshToken,
  encryptGooglePlayRefreshToken,
  GooglePlayCredentialCryptoError,
  type GooglePlayCredentialContext,
  type GooglePlayCredentialKey
} from "./google-play-credentials.js";

const key: GooglePlayCredentialKey = {
  keyId: "test-key-v1",
  rawKey: new Uint8Array(32).fill(7)
};
const context: GooglePlayCredentialContext = {
  developerId: "11111111-1111-4111-8111-111111111111",
  appId: "22222222-2222-4222-8222-222222222222",
  packageName: "com.example.game",
  credentialId: "33333333-3333-4333-8333-333333333333"
};

test("encrypts and decrypts refresh tokens with tenant-bound AES-GCM", async () => {
  const envelope = await encryptGooglePlayRefreshToken("refresh-token-secret", key, context);
  assert.equal(envelope.version, "v1");
  assert.equal(envelope.keyId, key.keyId);
  assert.notEqual(envelope.ciphertext, "refresh-token-secret");
  assert.equal(await decryptGooglePlayRefreshToken(envelope, key, context), "refresh-token-secret");
});

test("uses a fresh nonce for each encryption", async () => {
  const first = await encryptGooglePlayRefreshToken("same-token", key, context);
  const second = await encryptGooglePlayRefreshToken("same-token", key, context);
  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.ciphertext, second.ciphertext);
});

test("rejects decryption under another tenant or app context", async () => {
  const envelope = await encryptGooglePlayRefreshToken("refresh-token-secret", key, context);
  await assert.rejects(
    decryptGooglePlayRefreshToken(envelope, key, { ...context, developerId: "44444444-4444-4444-8444-444444444444" }),
    (error: unknown) => error instanceof GooglePlayCredentialCryptoError && error.code === "DECRYPTION_FAILED"
  );
  await assert.rejects(
    decryptGooglePlayRefreshToken(envelope, key, { ...context, packageName: "com.other.app" }),
    (error: unknown) => error instanceof GooglePlayCredentialCryptoError && error.code === "DECRYPTION_FAILED"
  );
});

test("rejects invalid keys, malformed envelopes and key-id mismatch", async () => {
  await assert.rejects(
    encryptGooglePlayRefreshToken("token", { keyId: "bad key", rawKey: new Uint8Array(32) }, context),
    (error: unknown) => error instanceof GooglePlayCredentialCryptoError && error.code === "INVALID_KEY"
  );
  const envelope = await encryptGooglePlayRefreshToken("token", key, context);
  await assert.rejects(
    decryptGooglePlayRefreshToken(envelope, { ...key, keyId: "rotated-key" }, context),
    (error: unknown) => error instanceof GooglePlayCredentialCryptoError && error.code === "INVALID_ENVELOPE"
  );
  await assert.rejects(
    decryptGooglePlayRefreshToken({ ...envelope, iv: "bad=" }, key, context),
    (error: unknown) => error instanceof GooglePlayCredentialCryptoError && error.code === "INVALID_ENVELOPE"
  );
});

test("rejects empty and oversized refresh tokens", async () => {
  await assert.rejects(
    encryptGooglePlayRefreshToken("", key, context),
    (error: unknown) => error instanceof GooglePlayCredentialCryptoError && error.code === "INVALID_CONTEXT"
  );
  await assert.rejects(
    encryptGooglePlayRefreshToken("x".repeat(16_385), key, context),
    (error: unknown) => error instanceof GooglePlayCredentialCryptoError && error.code === "INVALID_CONTEXT"
  );
});
