import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalizeStaffAuditPayload,
  computeStaffAuditHmac,
  parseStaffAuditKeyring,
  STAFF_AUDIT_GENESIS_HASH,
  verifyStaffAuditChain,
  type StaffAuditChainRow
} from "./staff-audit-chain.js";

const encodeKey = (fill: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)));
const keyring = parseStaffAuditKeyring(
  JSON.stringify({ "key-2026-12": encodeKey(7), "key-2027-01": encodeKey(9) }),
  "key-2027-01"
)!;

function row(sequence: number, previousHash: string, keyId: string, id: string): StaffAuditChainRow {
  return {
    id,
    actorStaffId: "018f0000-0000-7000-8000-000000000001",
    subjectStaffId: null,
    action: "globe.play.support.case.responded",
    reason: "Requester response sent",
    metadata: { visibility: "requester", nested: { z: 2, a: 1 } },
    requestId: "req-audit-test",
    chainSequence: sequence,
    previousHash,
    eventHash: null,
    keyId,
    createdAt: new Date("2026-12-11T00:00:00.000Z")
  };
}

async function sign(value: StaffAuditChainRow): Promise<StaffAuditChainRow> {
  const payload = {
    chainSequence: value.chainSequence,
    previousHash: value.previousHash,
    keyId: value.keyId,
    event: {
      id: value.id,
      actorStaffId: value.actorStaffId,
      subjectStaffId: value.subjectStaffId,
      action: value.action,
      reason: value.reason,
      metadata: value.metadata,
      requestId: value.requestId,
      createdAt: value.createdAt
    }
  };
  return { ...value, eventHash: await computeStaffAuditHmac(keyring, value.keyId!, payload) };
}

test("canonical audit serialization sorts object keys recursively", () => {
  assert.equal(
    canonicalizeStaffAuditPayload({ z: 1, nested: { b: 2, a: 1 } }),
    canonicalizeStaffAuditPayload({ nested: { a: 1, b: 2 }, z: 1 })
  );
  assert.equal(canonicalizeStaffAuditPayload({ at: new Date("2026-12-11T00:00:00.000Z") }), '{"at":"2026-12-11T00:00:00.000Z"}');
});

test("audit keyring validates 256-bit keys and an active rotation key", () => {
  assert.equal(parseStaffAuditKeyring(undefined, undefined), null);
  assert.throws(() => parseStaffAuditKeyring(JSON.stringify({ key: encodeKey(1) }), "missing"), /active/);
  assert.throws(() => parseStaffAuditKeyring(JSON.stringify({ key: btoa("short") }), "key"), /256 bits/);
  assert.equal(keyring.activeKeyId, "key-2027-01");
});

test("audit chain verifies stable links across HMAC key rotation", async () => {
  const first = await sign(row(1, STAFF_AUDIT_GENESIS_HASH, "key-2026-12", "018f0000-0000-7000-8000-000000000011"));
  const secondUnsigned = row(2, first.eventHash!, "key-2027-01", "018f0000-0000-7000-8000-000000000012");
  const second = await sign(secondUnsigned);
  const result = await verifyStaffAuditChain([first, second], keyring);
  assert.deepEqual(result, { valid: true, checked: 2, lastSequence: 2, failure: null });
});

test("audit chain detects payload tampering and sequence gaps", async () => {
  const first = await sign(row(1, STAFF_AUDIT_GENESIS_HASH, "key-2027-01", "018f0000-0000-7000-8000-000000000021"));
  const changed = { ...first, metadata: { visibility: "internal" } };
  const tampered = await verifyStaffAuditChain([changed], keyring);
  assert.equal(tampered.valid, false);
  assert.equal(tampered.failure, "EVENT_HASH_INVALID");

  const gap = await verifyStaffAuditChain([await sign(row(2, STAFF_AUDIT_GENESIS_HASH, "key-2027-01", "018f0000-0000-7000-8000-000000000022"))], keyring);
  assert.equal(gap.valid, false);
  assert.equal(gap.failure, "CHAIN_LINK_INVALID");
});
