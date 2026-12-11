import { desc, eq, isNotNull, sql } from "drizzle-orm";
import type { Database } from "./db/client.js";
import { staffAuditEvents } from "./db/schema.js";
import { createUuidV7 } from "./identity/ids.js";

export class StaffAuditSigningUnavailableError extends Error {
  readonly code = "AUDIT_SIGNING_UNAVAILABLE";
  constructor() {
    super("Staff audit signing is not configured.");
    this.name = "StaffAuditSigningUnavailableError";
  }
}

export interface StaffAuditKeyring {
  activeKeyId: string;
  keys: Record<string, string>;
}

export interface StaffAuditInput {
  id?: string;
  actorStaffId: string;
  subjectStaffId?: string | null;
  action: string;
  reason: string;
  requestId?: string | null;
  metadata: Record<string, unknown>;
  now?: Date;
}

export const STAFF_AUDIT_GENESIS_HASH = "0".repeat(64);
const STAFF_AUDIT_LOCK_ID = 7_310_052;

export function parseStaffAuditKeyring(keysJson?: string, activeKeyId?: string): StaffAuditKeyring | null {
  if (!keysJson?.trim() && !activeKeyId?.trim()) return null;
  if (!keysJson?.trim() || !activeKeyId?.trim()) {
    throw new Error("Both STAFF_AUDIT_HMAC_KEYS and STAFF_AUDIT_HMAC_ACTIVE_KEY_ID are required together.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(keysJson);
  } catch {
    throw new Error("STAFF_AUDIT_HMAC_KEYS must be a JSON object of base64-encoded keys.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("STAFF_AUDIT_HMAC_KEYS must be a JSON object.");
  }
  const keys = parsed as Record<string, unknown>;
  for (const [keyId, encoded] of Object.entries(keys)) {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(keyId) || typeof encoded !== "string") {
      throw new Error("Staff audit key IDs or values are invalid.");
    }
    const bytes = decodeBase64(encoded);
    if (bytes.byteLength < 32) throw new Error("Every staff audit HMAC key must contain at least 256 bits.");
  }
  if (!Object.hasOwn(keys, activeKeyId) || typeof keys[activeKeyId] !== "string") {
    throw new Error("STAFF_AUDIT_HMAC_ACTIVE_KEY_ID must identify a configured active key.");
  }
  return { activeKeyId, keys: Object.fromEntries(Object.entries(keys).map(([id, value]) => [id, value as string])) };
}

function decodeBase64(value: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new Error("Staff audit HMAC keys must use standard base64 encoding.");
  }
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function stableValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().filter((key) => record[key] !== undefined).map((key) => [key, stableValue(record[key])]));
  }
  if (typeof value === "number" && !Number.isFinite(value)) throw new TypeError("Audit metadata cannot contain non-finite numbers.");
  if (typeof value === "bigint" || typeof value === "function" || typeof value === "symbol") {
    throw new TypeError("Audit metadata must contain JSON-compatible values.");
  }
  return value;
}

export function canonicalizeStaffAuditPayload(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

async function hmacSha256(keyBase64: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(decodeBase64(keyBase64)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, toArrayBuffer(new TextEncoder().encode(payload)));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function computeStaffAuditHmac(keyring: StaffAuditKeyring, keyId: string, payload: unknown): Promise<string> {
  const key = keyring.keys[keyId];
  if (!key) throw new Error("The requested staff audit verification key is unavailable.");
  return hmacSha256(key, canonicalizeStaffAuditPayload(payload));
}

export type StaffAuditChainRow = {
  id: string;
  actorStaffId: string | null;
  subjectStaffId: string | null;
  action: string;
  reason: string;
  metadata: Record<string, unknown>;
  requestId: string | null;
  chainSequence: number | null;
  previousHash: string | null;
  eventHash: string | null;
  keyId: string | null;
  createdAt: Date;
};

function payloadForRow(row: StaffAuditChainRow) {
  return {
    chainSequence: row.chainSequence,
    previousHash: row.previousHash,
    keyId: row.keyId,
    event: {
      id: row.id,
      actorStaffId: row.actorStaffId,
      subjectStaffId: row.subjectStaffId,
      action: row.action,
      reason: row.reason,
      metadata: row.metadata,
      requestId: row.requestId,
      createdAt: row.createdAt
    }
  };
}

export async function verifyStaffAuditRow(row: StaffAuditChainRow, keyring: StaffAuditKeyring): Promise<boolean> {
  if (!row.chainSequence || !row.previousHash || !row.eventHash || !row.keyId || !Object.hasOwn(keyring.keys, row.keyId)) return false;
  const key = keyring.keys[row.keyId];
  if (!key) return false;
  const expectedHash = await hmacSha256(key, canonicalizeStaffAuditPayload(payloadForRow(row)));
  return expectedHash === row.eventHash;
}

export async function verifyStaffAuditChain(
  rows: StaffAuditChainRow[],
  keyring: StaffAuditKeyring
): Promise<{ valid: boolean; checked: number; lastSequence: number; failure: string | null }> {
  let expectedSequence = 1;
  let previousHash = STAFF_AUDIT_GENESIS_HASH;
  for (const row of rows) {
    if (
      row.chainSequence !== expectedSequence ||
      row.previousHash !== previousHash ||
      !row.eventHash ||
      !row.keyId ||
      !Object.hasOwn(keyring.keys, row.keyId)
    ) {
      return { valid: false, checked: expectedSequence - 1, lastSequence: expectedSequence - 1, failure: "CHAIN_LINK_INVALID" };
    }
    const key = keyring.keys[row.keyId];
    if (!key) return { valid: false, checked: expectedSequence - 1, lastSequence: expectedSequence - 1, failure: "CHAIN_LINK_INVALID" };
    const expectedHash = await hmacSha256(key, canonicalizeStaffAuditPayload(payloadForRow(row)));
    if (expectedHash !== row.eventHash) {
      return { valid: false, checked: expectedSequence - 1, lastSequence: expectedSequence - 1, failure: "EVENT_HASH_INVALID" };
    }
    previousHash = row.eventHash;
    expectedSequence += 1;
  }
  return { valid: true, checked: rows.length, lastSequence: rows.at(-1)?.chainSequence ?? 0, failure: null };
}

type AuditExecutor = Pick<Database, "execute" | "select" | "insert">;

/**
 * Append within the caller's existing transaction. The advisory transaction
 * lock serializes chain writers across Worker isolates and overlapping requests.
 */
export async function appendTamperEvidentStaffAuditEvent(
  db: unknown,
  keyring: StaffAuditKeyring,
  input: StaffAuditInput
): Promise<{ id: string; chainSequence: number; eventHash: string; keyId: string }> {
  const now = input.now ?? new Date();
  if (!keyring || !keyring.activeKeyId || !keyring.keys) throw new StaffAuditSigningUnavailableError();
  if (!Number.isFinite(now.getTime())) throw new RangeError("Audit event timestamp is invalid.");
  if (!input.action.trim() || input.action.length > 96 || !input.reason.trim() || input.reason.length > 1000) {
    throw new RangeError("Audit action and reason are required and must fit their storage limits.");
  }
  const activeKey = keyring.keys[keyring.activeKeyId];
  if (!activeKey) throw new Error("The active staff audit HMAC key is unavailable.");

  const executor = db as AuditExecutor;
  await executor.execute(sql`SELECT pg_advisory_xact_lock(${STAFF_AUDIT_LOCK_ID})`);
  const [head] = await executor.select({
    id: staffAuditEvents.id,
    actorStaffId: staffAuditEvents.actorStaffId,
    subjectStaffId: staffAuditEvents.subjectStaffId,
    action: staffAuditEvents.action,
    reason: staffAuditEvents.reason,
    metadata: staffAuditEvents.metadata,
    requestId: staffAuditEvents.requestId,
    chainSequence: staffAuditEvents.chainSequence,
    previousHash: staffAuditEvents.previousHash,
    eventHash: staffAuditEvents.eventHash,
    keyId: staffAuditEvents.keyId,
    createdAt: staffAuditEvents.createdAt
  }).from(staffAuditEvents)
    .where(isNotNull(staffAuditEvents.chainSequence))
    .orderBy(desc(staffAuditEvents.chainSequence))
    .limit(1);

  if (head && !(await verifyStaffAuditRow(head, keyring))) {
    throw new Error("The current staff audit chain head failed HMAC verification; refusing to append.");
  }
  if (head) {
    if (head.chainSequence === 1) {
      if (head.previousHash !== STAFF_AUDIT_GENESIS_HASH) throw new Error("The staff audit chain genesis link is invalid; refusing to append.");
    } else {
      const [previous] = await executor.select({ eventHash: staffAuditEvents.eventHash })
        .from(staffAuditEvents)
        .where(eq(staffAuditEvents.chainSequence, head.chainSequence! - 1))
        .limit(1);
      if (!previous || previous.eventHash !== head.previousHash) {
        throw new Error("The staff audit chain head does not link to its predecessor; refusing to append.");
      }
    }
  }
  const chainSequence = (head?.chainSequence ?? 0) + 1;
  const previousHash = head?.eventHash ?? STAFF_AUDIT_GENESIS_HASH;
  const id = input.id ?? createUuidV7(now.getTime());
  const row = {
    chainSequence,
    previousHash,
    keyId: keyring.activeKeyId,
    event: {
      id,
      actorStaffId: input.actorStaffId,
      subjectStaffId: input.subjectStaffId ?? null,
      action: input.action,
      reason: input.reason,
      metadata: input.metadata,
      requestId: input.requestId ?? null,
      createdAt: now
    }
  };
  const eventHash = await hmacSha256(activeKey, canonicalizeStaffAuditPayload(row));
  await executor.insert(staffAuditEvents).values({
    ...row.event,
    chainSequence,
    previousHash,
    eventHash,
    keyId: keyring.activeKeyId
  });
  return { id, chainSequence, eventHash, keyId: keyring.activeKeyId };
}
