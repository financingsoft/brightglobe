import assert from "node:assert/strict";
import test from "node:test";
import { createRequesterSupportCase, appendRequesterSupportMessage } from "./marketplace-support-requester-service.js";
import { SupportCaseServiceError } from "./marketplace-support-case-service.js";
import type { Database } from "./db/client.js";

const unavailableDb = {} as Database;
const base = {
  canonicalUserId: "018f0000-0000-7000-8000-000000000001",
  category: "other" as const, subject: "Need help", body: "Please help with this issue.",
  idempotencyKey: "requester-case-create-0001"
};

test("requester case creation validates idempotency, content and app scope before database access", async () => {
  for (const input of [
    { ...base, idempotencyKey: "" },
    { ...base, subject: "   " },
    { ...base, body: " ".repeat(5) },
    { ...base, subject: "x".repeat(181) },
    { ...base, body: "x".repeat(8001) },
    { ...base, appId: "018f0000-0000-7000-8000-000000000002" }
  ]) {
    await assert.rejects(
      createRequesterSupportCase(unavailableDb, input),
      (error: unknown) => error instanceof SupportCaseServiceError && error.code === "INVALID_INPUT"
    );
  }
});

test("requester message rejects invalid idempotency and blank or oversized content before database access", async () => {
  for (const input of [
    { caseId: "018f0000-0000-7000-8000-000000000002", canonicalUserId: base.canonicalUserId, body: "reply", idempotencyKey: "" },
    { caseId: "018f0000-0000-7000-8000-000000000002", canonicalUserId: base.canonicalUserId, body: " ", idempotencyKey: "requester-reply-0001" },
    { caseId: "018f0000-0000-7000-8000-000000000002", canonicalUserId: base.canonicalUserId, body: "x".repeat(8001), idempotencyKey: "requester-reply-0001" }
  ]) {
    await assert.rejects(
      appendRequesterSupportMessage(unavailableDb, input),
      (error: unknown) => error instanceof SupportCaseServiceError && error.code === "INVALID_INPUT"
    );
  }
});
