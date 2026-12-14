const VERSION = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

/** Copy typed-array bytes into an ArrayBuffer-backed view accepted by Web Crypto typings. */
function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}

export interface GooglePlayCredentialContext {
  developerId: string;
  appId: string;
  packageName: string;
  credentialId: string;
}

export interface GooglePlayCredentialKey {
  keyId: string;
  rawKey: Uint8Array;
}

export interface EncryptedGooglePlayCredential {
  version: typeof VERSION;
  keyId: string;
  iv: string;
  ciphertext: string;
}

export class GooglePlayCredentialCryptoError extends Error {
  constructor(readonly code: "INVALID_KEY" | "INVALID_CONTEXT" | "INVALID_ENVELOPE" | "DECRYPTION_FAILED", message: string) {
    super(message);
    this.name = "GooglePlayCredentialCryptoError";
  }
}

function toBase64Url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new GooglePlayCredentialCryptoError("INVALID_ENVELOPE", "The encrypted credential envelope is malformed.");
  }
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new GooglePlayCredentialCryptoError("INVALID_ENVELOPE", "The encrypted credential envelope is malformed.");
  }
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function associatedData(context: GooglePlayCredentialContext): Uint8Array {
  const values = [context.developerId, context.appId, context.packageName, context.credentialId];
  if (values.some((value) => typeof value !== "string" || !value.trim() || value.length > 255)) {
    throw new GooglePlayCredentialCryptoError("INVALID_CONTEXT", "A valid tenant and app credential context is required.");
  }
  return new TextEncoder().encode(["globe-play-google-credential", ...values].join("\u0000"));
}

async function importAesKey(key: GooglePlayCredentialKey): Promise<CryptoKey> {
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(key.keyId) || key.rawKey.byteLength !== KEY_BYTES) {
    throw new GooglePlayCredentialCryptoError("INVALID_KEY", "Google Play credential encryption requires a 256-bit key and valid key ID.");
  }
  return crypto.subtle.importKey("raw", toArrayBuffer(key.rawKey), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** Encrypt a refresh token with tenant/app-bound AES-256-GCM authenticated encryption. */
export async function encryptGooglePlayRefreshToken(
  refreshToken: string,
  key: GooglePlayCredentialKey,
  context: GooglePlayCredentialContext
): Promise<EncryptedGooglePlayCredential> {
  if (!refreshToken || refreshToken.length > 16_384) {
    throw new GooglePlayCredentialCryptoError("INVALID_CONTEXT", "A valid Google Play refresh token is required.");
  }
  const cryptoKey = await importAesKey(key);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt({
    name: "AES-GCM",
    iv: toArrayBuffer(iv),
    additionalData: toArrayBuffer(associatedData(context)),
    tagLength: 128
  }, cryptoKey, toArrayBuffer(new TextEncoder().encode(refreshToken)));
  return {
    version: VERSION,
    keyId: key.keyId,
    iv: toBase64Url(iv),
    ciphertext: toBase64Url(new Uint8Array(ciphertext))
  };
}

/** Decrypt only with the same tenant/app context; callers select the key by envelope keyId. */
export async function decryptGooglePlayRefreshToken(
  envelope: EncryptedGooglePlayCredential,
  key: GooglePlayCredentialKey,
  context: GooglePlayCredentialContext
): Promise<string> {
  if (envelope.version !== VERSION || envelope.keyId !== key.keyId) {
    throw new GooglePlayCredentialCryptoError("INVALID_ENVELOPE", "The encrypted credential envelope version or key ID is unsupported.");
  }
  const iv = fromBase64Url(envelope.iv);
  const ciphertext = fromBase64Url(envelope.ciphertext);
  if (iv.byteLength !== IV_BYTES || ciphertext.byteLength < 16 || ciphertext.byteLength > 16_400) {
    throw new GooglePlayCredentialCryptoError("INVALID_ENVELOPE", "The encrypted credential envelope is malformed.");
  }
  const cryptoKey = await importAesKey(key);
  try {
    const plaintext = await crypto.subtle.decrypt({
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(associatedData(context)),
      tagLength: 128
    }, cryptoKey, toArrayBuffer(ciphertext));
    return new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
  } catch {
    throw new GooglePlayCredentialCryptoError("DECRYPTION_FAILED", "The Google Play credential could not be decrypted for this tenant and app.");
  }
}
