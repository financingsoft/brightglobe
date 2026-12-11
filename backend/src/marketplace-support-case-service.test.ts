import assert from "node:assert/strict";
import test from "node:test";
import { appendStaffSupportMessage, transitionStaffSupportCase, SupportCaseServiceError } from "./marketplace-support-case-service.js";
import type { Database } from "./db/client.js";

const unavailableDb = {} as Database;
const auditKeyring = { activeKeyId: "test", keys: { test: "AA==" } };

test("support message rejects missing idempotency key before database access", async () => {
  await assert.rejects(
    appendStaffSupportMessage(unavailableDb, {
      caseId: "018f0000-0000-7000-8000-000000000001",
      staffPrincipalId: "018f0000-0000-7000-8000-000000000002",
      body: "A response", visibility: "requester", idempotencyKey: "", auditKeyring
    }),
    (error: unknown) => error instanceof SupportCaseServiceError && error.code === "INVALID_INPUT"
  );
});

test("support message rejects blank and oversized content before database access", async () => {
  for (const body of ["   ", "x".repeat(8001)]) {
    await assert.rejects(
      appendStaffSupportMessage(unavailableDb, {
        caseId: "018f0000-0000-7000-8000-000000000001",
        staffPrincipalId: "018f0000-0000-7000-8000-000000000002",
        body, visibility: "internal", idempotencyKey: "support-message-test-0001", auditKeyring
      }),
      (error: unknown) => error instanceof SupportCaseServiceError && error.code === "INVALID_INPUT"
    );
  }
});

test("support transition requires a valid expected version, reason code and idempotency key", async () => {
  await assert.rejects(
    transitionStaffSupportCase(unavailableDb, {
      caseId: "018f0000-0000-7000-8000-000000000001",
      staffPrincipalId: "018f0000-0000-7000-8000-000000000002",
      action: "resolve", expectedVersion: 0, permissions: new Set(["globe.play.support.respond"]),
      reasonCode: "resolved", idempotencyKey: "support-transition-test-0001", auditKeyring
    }),
    (error: unknown) => error instanceof SupportCaseServiceError && error.code === "INVALID_INPUT"
  );
});
