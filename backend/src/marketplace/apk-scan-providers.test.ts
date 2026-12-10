import assert from "node:assert/strict";
import test from "node:test";
import {
  createOpswatMetaDefenderAdapter, createOstorlabMobileScanAdapter, createVirusTotalPrivateScanningAdapter, evaluateScanCoverage, SCAN_POLICIES, selectRegisteredScanProviders, selectScanProviders, ScanProviderRegistry,
  type NormalizedScanEvidence, type ProviderCapabilities
} from "./apk-scan-providers.js";

const privateProvider: ProviderCapabilities = {
  id: "opswat-metadefender", capabilities: ["multi_engine_malware"], maxFileBytes: 100_000,
  commercialUseApproved: true, privateProcessingApproved: true, enabled: true
};

test("provider registry rejects duplicate provider identities", () => {
  const registry = new ScanProviderRegistry();
  const adapter = createOpswatMetaDefenderAdapter({
    apiKey: "test-key", maxFileBytes: 1024, commercialUseApproved: true, privateProcessingApproved: true
  });
  registry.register(adapter);
  assert.equal(registry.get("opswat-metadefender"), adapter);
  assert.equal(registry.list().length, 1);
  assert.throws(() => registry.register(adapter), /already registered/);
});

test("VirusTotal Private adapter is contextual only and never counts as antivirus coverage", async () => {
  const calls: string[] = [];
  const adapter = createVirusTotalPrivateScanningAdapter({
    apiKey: "private-test-key", maxFileBytes: 1024,
    commercialUseApproved: true, privateProcessingApproved: true,
    fetcher: async (url) => {
      calls.push(String(url));
      if (String(url).endsWith("/private/files")) return Response.json({ data: { id: "analysis-12345678" } });
      return Response.json({ data: { id: "analysis-12345678", attributes: { status: "completed" } }, meta: { file_info: { sha256: "a".repeat(64) } } });
    }
  });
  const fixture = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  const digest = await crypto.subtle.digest("SHA-256", fixture);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const submitted = await adapter.submit({ bytes: fixture.buffer, fileName: "fixture.apk", sha256 });
  const result = await adapter.getStatus(submitted.jobId);
  assert.equal(result.verdict, "informational");
  assert.equal(result.coverageClass, "contextual_analysis");
  assert.equal(calls.length, 2);
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [result]).verdict, "manual_review");
});
test("Ostorlab adapter creates Android scans and remains contextual-only", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const adapter = createOstorlabMobileScanAdapter({
    apiKey: "ostorlab-test-key", maxFileBytes: 1024, scanProfile: "Fast Scan",
    commercialUseApproved: true, privateProcessingApproved: true,
    fetcher: async (url, init) => {
      calls.push({ url: String(url), init });
      if (init?.body instanceof FormData) return Response.json({ data: { createMobileScan: { scan: { id: 12345 } } } });
      if (String(init?.body).includes("tickets")) return Response.json({ data: { tickets: { tickets: [{ id: 1, priority: "HIGH", status: "OPEN" }] } } });
      return Response.json({ data: { scans: { scans: [{ id: 12345, title: "Globe Play APK security review", progress: 100 }] } } });
    }
  });
  const fixture = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  const digest = await crypto.subtle.digest("SHA-256", fixture);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const submitted = await adapter.submit({ bytes: fixture.buffer, fileName: "fixture.apk", sha256 });
  const result = await adapter.getStatus(submitted.jobId);
  assert.equal(result.verdict, "suspicious");
  assert.equal(result.coverageClass, "contextual_analysis");
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [result]).verdict, "manual_review");
  assert.equal(calls.length, 3);
});
test("enhanced provider registry composes OPSWAT, VirusTotal Private and Ostorlab", () => {
  const registry = new ScanProviderRegistry();
  registry.register(createOpswatMetaDefenderAdapter({ apiKey: "opswat", maxFileBytes: 1024, estimatedCostMicrounits: 100, commercialUseApproved: true, privateProcessingApproved: true }));
  registry.register(createVirusTotalPrivateScanningAdapter({ apiKey: "vt", maxFileBytes: 1024, estimatedCostMicrounits: 50, commercialUseApproved: true, privateProcessingApproved: true }));
  registry.register(createOstorlabMobileScanAdapter({ apiKey: "ostorlab", maxFileBytes: 1024, scanProfile: "Fast Scan", estimatedCostMicrounits: 200, commercialUseApproved: true, privateProcessingApproved: true }));
  assert.deepEqual(selectRegisteredScanProviders(registry, SCAN_POLICIES.enhanced, 100).map((provider) => provider.capabilities.id), [
    "opswat-metadefender", "ostorlab-mobile"
  ]);
  assert.deepEqual(selectRegisteredScanProviders(registry, SCAN_POLICIES.maximum, 100).map((provider) => provider.capabilities.id), [
    "opswat-metadefender", "virustotal-private", "ostorlab-mobile"
  ]);
  assert.equal(selectRegisteredScanProviders(registry, SCAN_POLICIES.standard, 100).length, 1);
  assert.equal(selectRegisteredScanProviders(registry, SCAN_POLICIES.maximum, 100, 350).length, 3);
  assert.equal(selectRegisteredScanProviders(registry, SCAN_POLICIES.maximum, 100, 300).length, 2);
});

test("provider selection excludes disabled, unapproved, non-private and oversized providers", () => {
  assert.deepEqual(selectScanProviders([
    privateProvider,
    { ...privateProvider, id: "public-tier", privateProcessingApproved: false },
    { ...privateProvider, id: "not-approved", commercialUseApproved: false },
    { ...privateProvider, id: "disabled", enabled: false }
  ], SCAN_POLICIES.standard, 100), [privateProvider]);
  assert.deepEqual(selectScanProviders([privateProvider], SCAN_POLICIES.standard, 100_001), []);
  assert.deepEqual(
    selectScanProviders([privateProvider, { ...privateProvider, id: "second-multi-engine" }], SCAN_POLICIES.standard, 100).map((item) => item.id),
    ["opswat-metadefender", "second-multi-engine"]
  );
  const priced = { ...privateProvider, estimatedCostMicrounits: 700 };
  assert.equal(selectScanProviders([priced, { ...priced, id: "second", estimatedCostMicrounits: 500 }], SCAN_POLICIES.standard, 100, 1_000).length, 1);
  assert.equal(selectScanProviders([privateProvider], SCAN_POLICIES.standard, 100, 1_000).length, 0);
});


test("enhanced policy composes independent providers instead of requiring one vendor to do everything", () => {
  const mobile: ProviderCapabilities = {
    id: "ostorlab", capabilities: ["mobile_static_analysis"], maxFileBytes: 50_000,
    commercialUseApproved: true, privateProcessingApproved: true, enabled: true
  };
  assert.deepEqual(
    selectScanProviders([privateProvider, mobile], SCAN_POLICIES.enhanced, 100).map((item) => item.id),
    ["opswat-metadefender", "ostorlab"]
  );
});

test("scan policy fails closed on partial coverage and conflicting evidence", () => {
  const clean: NormalizedScanEvidence = {
    provider: "opswat-metadefender", providerJobId: "job-12345678", verdict: "clean", coverageClass: "multi_engine_malware", findings: []
  };
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [clean]).verdict, "manual_review");
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [clean, { ...clean, provider: "virustotal-private", verdict: "informational", coverageClass: "contextual_analysis" }]).verdict, "manual_review");
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [clean, { ...clean, provider: "ostorlab-mobile", verdict: "malicious", coverageClass: "contextual_analysis" }]).verdict, "rejected");
  assert.equal(evaluateScanCoverage(SCAN_POLICIES.standard, [clean, { ...clean, provider: "second-qualified-engine" }]).verdict, "clean");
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
      if (String(input).endsWith("/apikey/")) return Response.json({ enforce_private_scan: true, paid_user: 1, expiration_date: "2099-01-01T00:00:00.000Z", max_upload_file_size: 1 });
      if (String(input).endsWith("/apikey/limits/status")) return Response.json({ prevention_api: 10, reputation_api: 10, throttling_limit: 10 });
      if (String(input).endsWith("/file")) return Response.json({ data_id: "data-12345678" });
      if (String(input).includes("/apk-manifest")) return Response.json({ package: "com.example.app", versionName: "1.2.3", versionCode: 12, application: { debuggable: false, usesSdk: { minSdkVersion: 23, targetSdkVersion: 35 }, usesPermissions: ["android.permission.CAMERA"] } });
      return Response.json({ data_id: "data-12345678", process_info: { progress_percentage: 100 }, scan_results: {
        scan_all_result_i: 0, total_detected_avs: 0, total_avs: 12
      }, file_info: { sha256: sha256 } });
    }
  });
  const fixture = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  const digest = await crypto.subtle.digest("SHA-256", fixture);
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  await assert.rejects(
    adapter.submit({ bytes: fixture.buffer, fileName: "fixture.apk", sha256: "0".repeat(64) }),
    /SHA-256 does not match/
  );
  await assert.rejects(
    adapter.submit({ bytes: new Uint8Array([0, 1, 2, 3]).buffer, fileName: "bad.apk", sha256: "0".repeat(64) }),
    /SHA-256 does not match/
  );
  const invalidMagic = new Uint8Array([0, 1, 2, 3]);
  const invalidDigest = await crypto.subtle.digest("SHA-256", invalidMagic);
  const invalidSha = Array.from(new Uint8Array(invalidDigest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  await assert.rejects(adapter.submit({ bytes: invalidMagic.buffer, fileName: "not-an-apk.apk", sha256: invalidSha }), /ZIP magic bytes are invalid/);
  assert.equal(calls.length, 0);
  const submitted = await adapter.submit({ bytes: fixture.buffer, fileName: "fixture.apk", sha256 });
  assert.equal(submitted.jobId, "data-12345678");
  const uploadHeaders = new Headers(calls.find((call) => call.url.endsWith("/file"))?.init?.headers);
  assert.equal(uploadHeaders.get("samplesharing"), "0");
  assert.equal(uploadHeaders.get("privateProcessing"), "1");
  const result = await adapter.getStatus(submitted.jobId);
  assert.equal(result.verdict, "clean");
  assert.equal(result.engineCount, 12);
  assert.equal(result.fileSha256, sha256);
  const manifest = await adapter.getApkManifest?.(sha256);
  assert.equal(manifest?.packageIdentifier, "com.example.app");
  assert.equal(manifest?.versionName, "1.2.3");
  assert.equal(manifest?.versionCode, "12");
  assert.equal(manifest?.targetSdkVersion, 35);
  assert.equal(calls.length, 6);
  assert.equal((calls[0]?.init?.headers as Record<string, string>).apikey, "test-key");
  let publicTierCalls = 0;
  const publicTier = createOpswatMetaDefenderAdapter({ apiKey: "test-key", maxFileBytes: 1024, commercialUseApproved: true, privateProcessingApproved: true, fetcher: async () => { publicTierCalls += 1; return Response.json({ enforce_private_scan: false, max_upload_file_size: 1 }); } });
  await assert.rejects(publicTier.submit({ bytes: fixture.buffer, fileName: "fixture.apk", sha256 }), /not a current paid private-scan account/);
  assert.equal(publicTierCalls, 1);
  const inconsistent = createOpswatMetaDefenderAdapter({
    apiKey: "test-key", maxFileBytes: 1024, commercialUseApproved: true, privateProcessingApproved: true,
    fetcher: async () => Response.json({ data_id: "data-87654321", process_info: { progress_percentage: 100 }, scan_results: {
      scan_all_result_i: 0, total_detected_avs: 1, total_avs: 12
    }, file_info: { sha256: "a".repeat(64) } })
  });
  assert.equal((await inconsistent.getStatus("data-87654321")).verdict, "suspicious");
  const incomplete = createOpswatMetaDefenderAdapter({ apiKey: "test-key", maxFileBytes: 1024, commercialUseApproved: true, privateProcessingApproved: true, fetcher: async () => Response.json({ process_info: { progress_percentage: 100 }, scan_results: { scan_all_result_i: 0 } }) });
  await assert.rejects(incomplete.getStatus("data-11111111"), /omitted a valid file SHA-256/);
  assert.equal(createOpswatMetaDefenderAdapter({
    apiKey: "test-key", maxFileBytes: 1024, commercialUseApproved: true, privateProcessingApproved: false
  }).capabilities.enabled, false);
});
