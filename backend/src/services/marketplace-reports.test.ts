import assert from "node:assert/strict";
import test from "node:test";
import type { Database } from "../db/client.js";
import { createUuidV7 } from "../identity/ids.js";
import {
  MarketplaceReportError,
  listMarketplaceListingReports,
  submitMarketplaceListingReport
} from "./marketplace-reports.js";

function unusedDatabase(): Database {
  return {
    transaction: async () => { throw new Error("Database must not be reached for invalid input."); }
  } as unknown as Database;
}

test("listing report validates identities and idempotency before opening a transaction", async () => {
  await assert.rejects(
    () => submitMarketplaceListingReport(unusedDatabase(), {
      appId: "not-a-uuid",
      reporterCanonicalUserId: createUuidV7(),
      reportType: "policy",
      reasonCode: "policy.violation",
      details: "This report contains enough detail to be meaningful.",
      idempotencyKey: "listing-report-key-0001"
    }),
    (error: unknown) => error instanceof MarketplaceReportError && error.code === "INVALID_INPUT"
  );
  await assert.rejects(
    () => submitMarketplaceListingReport(unusedDatabase(), {
      appId: createUuidV7(),
      reporterCanonicalUserId: createUuidV7(),
      reportType: "policy",
      reasonCode: "invalid reason code",
      details: "This report contains enough detail to be meaningful.",
      idempotencyKey: "listing-report-key-0001"
    }),
    (error: unknown) => error instanceof MarketplaceReportError && error.code === "INVALID_INPUT"
  );
});

test("copyright reports require complete claimant identity and explicit legal declarations", async () => {
  await assert.rejects(
    () => submitMarketplaceListingReport(unusedDatabase(), {
      appId: createUuidV7(),
      reporterCanonicalUserId: createUuidV7(),
      reportType: "copyright",
      reasonCode: "copyright.infringement",
      details: "The listing uses an original copyrighted work without permission.",
      copyrightNotice: {
        claimantName: "Rights Holder",
        claimantEmail: "rights@example.invalid",
        claimantPhone: "+1 555 010 0100",
        claimantAddress: "100 Example Street",
        copyrightedWork: "An original work created by the claimant.",
        infringingMaterial: "The app listing icon and description.",
        goodFaithStatement: true,
        accuracyStatement: false,
        authorityStatement: true,
        electronicSignature: "Rights Holder"
      } as never,
      idempotencyKey: "copyright-report-invalid-001"
    }),
    (error: unknown) => error instanceof MarketplaceReportError && error.code === "INVALID_INPUT"
  );
});

test("report evidence is bounded before database access", async () => {
  const hugeEvidence = { evidence: "x".repeat(17 * 1024) };
  await assert.rejects(
    () => submitMarketplaceListingReport(unusedDatabase(), {
      appId: createUuidV7(),
      reporterCanonicalUserId: createUuidV7(),
      reportType: "policy",
      reasonCode: "policy.violation",
      details: "This report contains enough detail to be meaningful.",
      evidence: hugeEvidence,
      idempotencyKey: "listing-report-evidence-0001"
    }),
    (error: unknown) => error instanceof MarketplaceReportError && error.code === "INVALID_INPUT"
  );
});

test("report queues validate their selector before database access", async () => {
  await assert.rejects(
    () => listMarketplaceListingReports(unusedDatabase(), 50, "unknown" as never),
    (error: unknown) => error instanceof MarketplaceReportError && error.code === "INVALID_INPUT"
  );
});

test("report queue assignment filters are validated and applied server-side", async () => {
  await assert.rejects(
    () => listMarketplaceListingReports(unusedDatabase(), 50, "reports", "mine", "invalid-staff-id"),
    (error: unknown) => error instanceof MarketplaceReportError && error.code === "INVALID_INPUT"
  );
  const conditions: unknown[] = [];
  const query = {
    where(condition: unknown) { conditions.push(condition); return this; },
    orderBy() { return this; },
    limit: async () => []
  };
  const db = { select: () => ({ from: () => query }) } as unknown as Database;
  assert.deepEqual(await listMarketplaceListingReports(db, 50, "reports", "mine", createUuidV7()), []);
  assert.deepEqual(await listMarketplaceListingReports(db, 50, "reports", "unassigned"), []);
  assert.equal(conditions.length, 2);
  assert.ok(conditions.every(Boolean));
});
test("report queue filters build bounded queries for user reports, copyright notices and takedowns", async () => {
  const conditions: unknown[] = [];
  const query = {
    where(condition: unknown) { conditions.push(condition); return this; },
    orderBy() { return this; },
    limit: async () => []
  };
  const db = {
    select: () => ({ from: () => query })
  } as unknown as Database;

  assert.deepEqual(await listMarketplaceListingReports(db, 100, "reports"), []);
  assert.deepEqual(await listMarketplaceListingReports(db, 100, "copyright"), []);
  assert.deepEqual(await listMarketplaceListingReports(db, 100, "takedowns"), []);
  assert.equal(conditions.length, 3);
  assert.ok(conditions.every(Boolean));
});
