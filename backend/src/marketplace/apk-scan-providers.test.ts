import assert from "node:assert/strict";
import test from "node:test";
import {
  createOpswatMetaDefenderAdapter, createOstorlabMobileScanAdapter, createVirusTotalPrivateScanningAdapter, evaluateScanCoverage, SCAN_POLICIES, selectScanProviders, ScanProviderRegistry,
  type NormalizedScanEvidence, type ProviderCapabilities
} from "./apk-scan-providers.js";

const HASH = "a".repeat(64);

function firstEvidence(result: NormalizedScanEvidence | readonly NormalizedScanEvidence[]): NormalizedScanEvidence {
  return Array.isArray(result) ? result[0]! : result as NormalizedScanEvidence;
}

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
  const result = firstEvidence(await adapter.getStatus(submitted.jobId));
  assert.equal(result.verdict, "informational");
  assert.equal(result.coverageClass, "contextual_analysis");
  assert.equal(calls.length, 2);
  assert.equal(evaluate(SCAN_POLICIES.standard, [result]).verdict, "manual_review");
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
  const result = firstEvidence(await adapter.getStatus(submitted.jobId, sha256));
  assert.equal(result.fileSha256, sha256);
  assert.equal(result.verdict, "suspicious");
  assert.equal(result.coverageClass, "contextual_analysis");
  assert.equal(evaluate(SCAN_POLICIES.standard, [result]).verdict, "manual_review");
  assert.equal(calls.length, 3);
});

const COMPLETED = "2026-12-10T00:00:00.000Z";
function evidence(provider: string, capability: NormalizedScanEvidence["capability"], verdict: NormalizedScanEvidence["verdict"] = capability === "multi_engine_malware" ? "clean" : "informational", coverageClass: NormalizedScanEvidence["coverageClass"] = capability === "multi_engine_malware" ? "multi_engine_malware" : "contextual_analysis"): NormalizedScanEvidence {
  return { provider, providerJobId: provider + "-job-12345678", capability, verdict, coverageClass, fileSha256: HASH, completedAt: COMPLETED, findings: [] };
}

const trustedProviderCapabilities: Array<Pick<ProviderCapabilities, "id" | "capabilities">> = [
  { id: "opswat-metadefender", capabilities: ["multi_engine_malware"] },
  { id: "second-multi-engine", capabilities: ["multi_engine_malware"] },
  { id: "third-multi-engine", capabilities: ["multi_engine_malware"] },
  { id: "combined-multi-engine", capabilities: ["multi_engine_malware", "private_reputation", "mobile_static_analysis"] },
  { id: "virustotal-private", capabilities: ["private_reputation"] },
  { id: "ostorlab-mobile", capabilities: ["mobile_static_analysis"] }
];

function evaluate(
  policy: Parameters<typeof evaluateScanCoverage>[0],
  items: readonly NormalizedScanEvidence[],
  expectedSha256 = HASH
) {
  return evaluateScanCoverage(policy, items, expectedSha256, trustedProviderCapabilities);
}
const malware2: ProviderCapabilities = { ...privateProvider, id: "second-multi-engine" };
const malware3: ProviderCapabilities = { ...privateProvider, id: "third-multi-engine" };
const vtProvider: ProviderCapabilities = {
  id: "virustotal-private", capabilities: ["private_reputation"], maxFileBytes: 100_000,
  estimatedCostMicrounits: 50, commercialUseApproved: true, privateProcessingApproved: true, enabled: true
};
const mobileProvider: ProviderCapabilities = {
  id: "ostorlab-mobile", capabilities: ["mobile_static_analysis"], maxFileBytes: 100_000,
  estimatedCostMicrounits: 200, commercialUseApproved: true, privateProcessingApproved: true, enabled: true
};
const combinedProvider: ProviderCapabilities = {
  id: "combined-multi-engine", capabilities: ["multi_engine_malware", "private_reputation", "mobile_static_analysis"],
  maxFileBytes: 100_000, estimatedCostMicrounits: 400,
  commercialUseApproved: true, privateProcessingApproved: true, enabled: true
};

test("policy selector requires the full malware quorum and all supplementary capabilities", () => {
  const providers = [privateProvider, malware2, malware3, vtProvider, mobileProvider];
  assert.deepEqual(selectScanProviders(providers, SCAN_POLICIES.standard, 100).map((item) => item.id), [
    "opswat-metadefender", "second-multi-engine"
  ]);
  assert.deepEqual(selectScanProviders(providers, SCAN_POLICIES.enhanced, 100).map((item) => item.id), [
    "opswat-metadefender", "second-multi-engine", "ostorlab-mobile"
  ]);
  // Maximum requires 3 malware providers plus VT and Ostorlab, exceeding the
  // initial three-provider cap. It must be explicitly unavailable, not partial.
  assert.deepEqual(selectScanProviders(providers, SCAN_POLICIES.maximum, 100), []);
  assert.deepEqual(selectScanProviders([privateProvider, malware2, combinedProvider], SCAN_POLICIES.maximum, 100).map((item) => item.id), [
    "opswat-metadefender", "second-multi-engine", "combined-multi-engine"
  ]);
  assert.deepEqual(selectScanProviders([privateProvider], SCAN_POLICIES.standard, 100), []);
});

test("provider selection enforces approval, privacy, file size, unique identity and aggregate cost", () => {
  assert.deepEqual(selectScanProviders([
    privateProvider,
    { ...malware2, privateProcessingApproved: false },
    { ...malware3, commercialUseApproved: false },
    { ...malware3, id: "disabled", enabled: false },
    { ...malware3, id: "too-small", maxFileBytes: 50 }
  ], SCAN_POLICIES.standard, 100), []);
  assert.deepEqual(selectScanProviders([privateProvider, privateProvider], SCAN_POLICIES.standard, 100), []);
  assert.deepEqual(selectScanProviders([
    { ...privateProvider, estimatedCostMicrounits: 700 },
    { ...malware2, estimatedCostMicrounits: 500 }
  ], SCAN_POLICIES.standard, 100, 1_000), []);
  assert.deepEqual(selectScanProviders([
    { ...privateProvider, estimatedCostMicrounits: 700 },
    { ...malware2, estimatedCostMicrounits: 300 }
  ], SCAN_POLICIES.standard, 100, 1_000).map((item) => item.id), ["opswat-metadefender", "second-multi-engine"]);
});

test("Standard evidence matrix requires two distinct completed hash-bound malware providers", () => {
  const one = evidence("opswat-metadefender", "multi_engine_malware");
  const two = evidence("second-multi-engine", "multi_engine_malware");
  assert.equal(evaluate(SCAN_POLICIES.standard, [one]).verdict, "manual_review");
  assert.equal(evaluate(SCAN_POLICIES.standard, [one, { ...one, providerJobId: "duplicate-job" }]).verdict, "manual_review");
  assert.equal(evaluate(SCAN_POLICIES.standard, [one, two], HASH).verdict, "clean");
  assert.equal(evaluate(SCAN_POLICIES.standard, [one, { ...two, fileSha256: "b".repeat(64) }], HASH).verdict, "manual_review");
});

test("Enhanced requires Standard malware quorum plus completed mobile static analysis", () => {
  const standard = [
    evidence("opswat-metadefender", "multi_engine_malware"),
    evidence("second-multi-engine", "multi_engine_malware")
  ];
  assert.equal(evaluate(SCAN_POLICIES.enhanced, standard, HASH).verdict, "manual_review");
  assert.equal(evaluate(SCAN_POLICIES.enhanced, [...standard, evidence("ostorlab-mobile", "mobile_static_analysis")], HASH).verdict, "clean");
  assert.equal(evaluate(SCAN_POLICIES.enhanced, [
    ...standard, evidence("virustotal-private", "private_reputation")
  ], HASH).verdict, "manual_review");
});

test("Maximum evaluator requires three independent malware providers plus VT and Ostorlab evidence", () => {
  const malware = [
    evidence("opswat-metadefender", "multi_engine_malware"),
    evidence("second-multi-engine", "multi_engine_malware"),
    evidence("third-multi-engine", "multi_engine_malware")
  ];
  assert.equal(evaluate(SCAN_POLICIES.maximum, [
    ...malware, evidence("virustotal-private", "private_reputation")
  ], HASH).verdict, "manual_review");
  assert.equal(evaluate(SCAN_POLICIES.maximum, [
    ...malware, evidence("virustotal-private", "private_reputation"),
    evidence("ostorlab-mobile", "mobile_static_analysis")
  ], HASH).verdict, "clean");
  assert.equal(evaluate(SCAN_POLICIES.maximum, [
    ...malware.slice(0, 2),
    evidence("combined-multi-engine", "multi_engine_malware"),
    evidence("combined-multi-engine", "private_reputation"),
    evidence("combined-multi-engine", "mobile_static_analysis")
  ], HASH).verdict, "clean");
  assert.equal(evaluate(SCAN_POLICIES.maximum, [
    ...malware.slice(0, 2), evidence("virustotal-private", "private_reputation"),
    evidence("ostorlab-mobile", "mobile_static_analysis")
  ], HASH).verdict, "manual_review");
});

test("contextual analysis can never masquerade as multi-engine malware coverage", () => {
  const one = evidence("opswat-metadefender", "multi_engine_malware");
  const vtMasquerade = evidence("virustotal-private", "private_reputation", "informational", "multi_engine_malware");
  const ostorlabMasquerade = evidence("ostorlab-mobile", "mobile_static_analysis", "informational", "multi_engine_malware");
  assert.equal(evaluate(SCAN_POLICIES.standard, [one, vtMasquerade]).verdict, "manual_review");
  assert.equal(evaluate(SCAN_POLICIES.standard, [one, ostorlabMasquerade]).verdict, "manual_review");
  assert.equal(evaluate(SCAN_POLICIES.standard, [
    one, evidence("ostorlab-mobile", "multi_engine_malware", "clean", "contextual_analysis")
  ]).verdict, "manual_review");
  assert.equal(evaluate(SCAN_POLICIES.standard, [
    one, evidence("virustotal-private", "multi_engine_malware", "clean", "multi_engine_malware")
  ]).verdict, "manual_review");
});

test("malicious, suspicious, pending, unsupported, failed and malformed evidence fail closed", () => {
  const one = evidence("opswat-metadefender", "multi_engine_malware");
  const two = evidence("second-multi-engine", "multi_engine_malware");
  assert.equal(evaluate(SCAN_POLICIES.standard, [one, { ...two, verdict: "malicious" }]).verdict, "rejected");
  for (const verdict of ["suspicious", "pending", "unsupported", "error"] as const) {
    assert.equal(evaluate(SCAN_POLICIES.standard, [one, { ...two, verdict }]).verdict, "manual_review");
  }
  assert.equal(evaluate(SCAN_POLICIES.standard, [one, { ...two, completedAt: undefined }]).verdict, "manual_review");
  assert.equal(evaluate(SCAN_POLICIES.standard, [one, { ...two, fileSha256: undefined }]).verdict, "manual_review");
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
  const result = firstEvidence(await adapter.getStatus(submitted.jobId));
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
  assert.equal(firstEvidence(await inconsistent.getStatus("data-87654321")).verdict, "suspicious");
  const incomplete = createOpswatMetaDefenderAdapter({ apiKey: "test-key", maxFileBytes: 1024, commercialUseApproved: true, privateProcessingApproved: true, fetcher: async () => Response.json({ process_info: { progress_percentage: 100 }, scan_results: { scan_all_result_i: 0 } }) });
  await assert.rejects(incomplete.getStatus("data-11111111"), /omitted a valid file SHA-256/);
  assert.equal(createOpswatMetaDefenderAdapter({
    apiKey: "test-key", maxFileBytes: 1024, commercialUseApproved: true, privateProcessingApproved: false
  }).capabilities.enabled, false);
});
