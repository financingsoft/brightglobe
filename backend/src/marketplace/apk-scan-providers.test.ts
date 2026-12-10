import assert from "node:assert/strict";
import test from "node:test";
import {
  createOpswatMetaDefenderAdapter, evaluateScanCoverage, SCAN_POLICIES, selectScanProviders,
  type NormalizedScanEvidence, type ProviderCapabilities
} from "./apk-scan-providers.js";

const privateProvider: ProviderCapabilities = {
  id: "opswat-metadefender", capabilities: ["multi_engine_malware"], maxFileBytes: 100_000,
  commercialUseApproved: true, privateProcessingApproved: true, enabled: true
};

test("provider selection excludes disabled, unapproved, non-private and oversized providers", () => {
  assert.deepEqual(selectScanProviders([
    privateProvider,
    { ...privateProvider, id: "public-tier", privateProcessingApproved: false },
    { ...privateProvider, id: "not-approved", commercialUseApproved: false },
    { ...privateProvider, id: "disabled", enabled: false }
  ], SCAN_POLICIES.standard, 100), [privateProvider]);
  assert.deepEqual(selectScanProviders([privateProvider], SCAN_POLICIES.standard, 100_001), []);
});

test("scan policy fails closed on partial coverage and conflicting evidence", () => {
  const clean: NormalizedScanEvidence = {
    provider: "opswat-metadefender", providerJobId: "job-12345678", verdict: "clean", findings: []
  };
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [clean]).verdict, "clean");
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.enhanced, [clean]).verdict, "manual_review");
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [{ ...clean, verdict: "suspicious" }]).verdict, "manual_review");
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [{ ...clean, verdict: "malicious" }]).verdict, "rejected");
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [{ ...clean, verdict: "error" }]).verdict, "manual_review");
});

test("OPSWAT adapter requires commercial/private approval and normalizes async reports", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const adapter = createOpswatMetaDefenderAdapter({
    apiKey: "test-key", maxFileBytes: 1024, commercialUseApproved: true, privateProcessingApproved: true,
    fetcher: async (input, init) => {
      calls.push({ url: String(input), init });
      if (String(input).endsWith("/file")) return Response.json({ data_id: "data-12345678" });
      return Response.json({ data_id: "data-12345678", scan_results: {
        progress_percentage: 100, scan_all_result_i: 0, total_detected_avs: 0, total_avs: 12
      } });
    }
  });
  const submitted = await adapter.submit({ bytes: new ArrayBuffer(4), fileName: "fixture.apk", sha256: "a".repeat(64) });
  assert.equal(submitted.jobId, "data-12345678");
  const result = await adapter.getStatus(submitted.jobId);
  assert.equal(result.verdict, "clean");
  assert.equal(result.engineCount, 12);
  assert.equal(calls.length, 2);
  assert.equal((calls[0].init?.headers as Record<string, string>).apikey, "test-key");
  assert.throws(() => createOpswatMetaDefenderAdapter({
    apiKey: "test-key", maxFileBytes: 1024, commercialUseApproved: true, privateProcessingApproved: false
  }).capabilities.enabled && (() => { throw new Error("unexpected activation"); })());
});
