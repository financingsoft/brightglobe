import assert from "node:assert/strict";
import test from "node:test";
import { getSupportCaseSlaDueAt, supportCaseSlaIdempotencyKey, escalateOverdueSupportCases } from "./marketplace-support-sla-service.js";
import type { Database } from "./db/client.js";

test("support case SLA defaults to a deterministic 24-hour target", () => {
  const createdAt = new Date("2026-12-11T00:00:00.000Z");
  assert.equal(getSupportCaseSlaDueAt(createdAt).toISOString(), "2026-12-12T00:00:00.000Z");
  assert.equal(getSupportCaseSlaDueAt(createdAt, 4).toISOString(), "2026-12-11T04:00:00.000Z");
});

test("support case SLA rejects invalid times and unreasonable targets", () => {
  assert.throws(() => getSupportCaseSlaDueAt(new Date("invalid")), RangeError);
  assert.throws(() => getSupportCaseSlaDueAt(new Date(), 0), RangeError);
  assert.throws(() => getSupportCaseSlaDueAt(new Date(), 169), RangeError);
});

test("SLA escalation idempotency key is stable and version-scoped", () => {
  const caseId = "018f0000-0000-7000-8000-000000000001";
  assert.equal(supportCaseSlaIdempotencyKey(caseId, 3), supportCaseSlaIdempotencyKey(caseId, 3));
  assert.notEqual(supportCaseSlaIdempotencyKey(caseId, 3), supportCaseSlaIdempotencyKey(caseId, 4));
});

test("SLA escalation validates batch size before database access", async () => {
  const unavailableDb = {} as Database;
  await assert.rejects(
    escalateOverdueSupportCases(unavailableDb, { batchSize: 0 }),
    RangeError
  );
  await assert.rejects(
    escalateOverdueSupportCases(unavailableDb, { batchSize: 101 }),
    RangeError
  );
});
