/**
 * Provider-neutral APK scanning primitives and the OPSWAT MetaDefender Cloud
 * adapter. The adapter is intentionally opt-in: callers must supply a secret
 * and an approved private-processing plan. No sample is submitted by tests.
 */
export type ScanVerdict = "clean" | "malicious" | "suspicious" | "unsupported" | "error" | "pending" | "informational";
export type ScanCapability = "multi_engine_malware" | "private_reputation" | "mobile_static_analysis";

export interface ProviderCapabilities {
  readonly id: string;
  readonly capabilities: readonly ScanCapability[];
  readonly maxFileBytes: number;
  readonly estimatedCostMicrounits?: number;
  readonly commercialUseApproved: boolean;
  readonly privateProcessingApproved: boolean;
  readonly enabled: boolean;
}

export interface NormalizedScanEvidence {
  readonly provider: string;
  readonly providerJobId: string;
  readonly verdict: ScanVerdict;
  readonly coverageClass: "multi_engine_malware" | "contextual_analysis";
  readonly capability: ScanCapability;
  readonly detectionCount?: number;
  readonly engineCount?: number;
  readonly completedAt?: string;
  readonly reportReference?: string;
  readonly fileSha256?: string;
  readonly findings: readonly string[];
}

export interface ApkManifestMetadata {
  packageIdentifier: string;
  versionName: string;
  versionCode: string;
  debuggable: boolean | null;
  minSdkVersion: number | null;
  targetSdkVersion: number | null;
  permissions: string[];
}

export interface ScanProvider {
  readonly capabilities: ProviderCapabilities;
  submit(input: { bytes: ArrayBuffer | Blob; fileName: string; sha256: string }): Promise<{ jobId: string }>;
  getStatus(jobId: string, expectedSha256?: string): Promise<NormalizedScanEvidence | readonly NormalizedScanEvidence[]>;
  getApkManifest?(sha256: string): Promise<ApkManifestMetadata | null>;
}

export function createVirusTotalPrivateScanningAdapter(input: {
  apiKey: string; maxFileBytes: number; estimatedCostMicrounits?: number;
  fetcher?: typeof fetch; commercialUseApproved: boolean; privateProcessingApproved: boolean;
}): ScanProvider {
  const fetcher = input.fetcher ?? fetch;
  if (!input.apiKey.trim()) throw new Error("VirusTotal Private Scanning API key is required.");
  validateProviderLimits(input.maxFileBytes, input.estimatedCostMicrounits);
  const capabilities: ProviderCapabilities = {
    id: "virustotal-private", capabilities: ["private_reputation"],
    maxFileBytes: Math.min(input.maxFileBytes, 32 * 1024 * 1024),
    ...(input.estimatedCostMicrounits !== undefined ? { estimatedCostMicrounits: input.estimatedCostMicrounits } : {}),
    commercialUseApproved: input.commercialUseApproved,
    privateProcessingApproved: input.privateProcessingApproved,
    enabled: input.commercialUseApproved && input.privateProcessingApproved
  };
  const headers = { "x-apikey": input.apiKey };
  return {
    capabilities,
    async submit(file) {
      const blob = file.bytes instanceof Blob ? file.bytes : new Blob([file.bytes], { type: "application/vnd.android.package-archive" });
      if (blob.size <= 0 || blob.size > capabilities.maxFileBytes) throw new Error("APK exceeds VirusTotal Private Scanning upload limit.");
      if (!/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("A verified SHA-256 is required.");
      const bytes = file.bytes instanceof Blob ? await blob.arrayBuffer() : file.bytes;
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actual = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      if (actual !== file.sha256) throw new Error("APK SHA-256 does not match the immutable upload evidence.");
      const magic = new Uint8Array(bytes.slice(0, 4));
      if (magic[0] !== 0x50 || magic[1] !== 0x4b || magic[2] !== 0x03 || magic[3] !== 0x04) throw new Error("APK ZIP magic bytes are invalid.");

      const form = new FormData();
      form.set("file", blob, file.fileName);
      form.set("enable_internet", "false");
      const response = await fetcher("https://www.virustotal.com/api/v3/private/files", {
        method: "POST", headers, body: form, redirect: "error", signal: AbortSignal.timeout(20_000)
      });
      if (!response.ok) throw new Error("VirusTotal Private Scanning submission failed with HTTP " + response.status + ".");
      const payload: unknown = await response.json();
      const dataId = payload && typeof payload === "object" ? (payload as { data?: { id?: unknown } }).data?.id : undefined;
      if (typeof dataId !== "string" || dataId.length < 8 || dataId.length > 512) throw new Error("VirusTotal private analysis ID is invalid.");
      return { jobId: dataId };
    },
    async getStatus(jobId) {
      if (!jobId || jobId.length > 512) throw new Error("Invalid VirusTotal private analysis ID.");
      const response = await fetcher("https://www.virustotal.com/api/v3/private/analyses/" + encodeURIComponent(jobId), {
        method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(12_000)
      });
      if (!response.ok) throw new Error("VirusTotal private analysis lookup failed with HTTP " + response.status + ".");
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object") throw new Error("Malformed VirusTotal private analysis response.");
      const root = payload as { data?: { attributes?: { status?: unknown }; id?: unknown }; meta?: { file_info?: { sha256?: unknown } } };
      const status = root.data?.attributes?.status;
      const sha256 = root.meta?.file_info?.sha256;
      const completed = status === "completed";
      if (!completed && status !== "queued" && status !== "in-progress") throw new Error("Unknown VirusTotal private analysis status.");
      if (completed && (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(sha256))) throw new Error("VirusTotal private analysis omitted its verified SHA-256.");
      return {
        provider: "virustotal-private", providerJobId: jobId,
        verdict: completed ? "informational" : "pending", coverageClass: "contextual_analysis", capability: "private_reputation",
        ...(typeof sha256 === "string" ? { fileSha256: sha256.toLowerCase(), reportReference: sha256 } : {}),
        ...(completed ? { completedAt: new Date().toISOString() } : {}),
        findings: completed ? ["Private Scanning provides contextual and sandbox analysis only; it does not provide partner antivirus verdicts."] : []
      };
    }
  };
}
export function createOstorlabMobileScanAdapter(input: {
  apiKey: string; maxFileBytes: number; scanProfile: "Fast Scan" | "Full Scan"; estimatedCostMicrounits?: number;
  fetcher?: typeof fetch; commercialUseApproved: boolean; privateProcessingApproved: boolean;
}): ScanProvider {
  const fetcher = input.fetcher ?? fetch;
  if (!input.apiKey.trim()) throw new Error("Ostorlab API key is required.");
  validateProviderLimits(input.maxFileBytes, input.estimatedCostMicrounits);
  const capabilities: ProviderCapabilities = {
    id: "ostorlab-mobile", capabilities: ["mobile_static_analysis"],
    maxFileBytes: Math.min(input.maxFileBytes, 32 * 1024 * 1024),
    ...(input.estimatedCostMicrounits !== undefined ? { estimatedCostMicrounits: input.estimatedCostMicrounits } : {}),
    commercialUseApproved: input.commercialUseApproved,
    privateProcessingApproved: input.privateProcessingApproved,
    enabled: input.commercialUseApproved && input.privateProcessingApproved
  };
  const headers = { "X-Api-Key": input.apiKey };
  const endpoint = "https://api.ostorlab.co/apis/graphql_token/";
  return {
    capabilities,
    async submit(file) {
      const blob = file.bytes instanceof Blob ? file.bytes : new Blob([file.bytes], { type: "application/vnd.android.package-archive" });
      if (blob.size <= 0 || blob.size > capabilities.maxFileBytes) throw new Error("APK exceeds Ostorlab upload limit.");
      if (!/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("A verified SHA-256 is required.");
      const bytes = file.bytes instanceof Blob ? await blob.arrayBuffer() : file.bytes;
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actual = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      if (actual !== file.sha256) throw new Error("APK SHA-256 does not match the immutable upload evidence.");
      const magic = new Uint8Array(bytes.slice(0, 4));
      if (magic[0] !== 0x50 || magic[1] !== 0x4b || magic[2] !== 0x03 || magic[3] !== 0x04) throw new Error("APK ZIP magic bytes are invalid.");
      const query = "mutation MobileScan($title: String!, $assetType: String!, $application: Upload!, $scanProfile: String!) { createMobileScan(title: $title, assetType: $assetType, application: $application, scanProfile: $scanProfile) { scan { id } } }";
      const form = new FormData();
      form.set("operations", JSON.stringify({ query, variables: { title: "Globe Play APK security review", assetType: "android", application: null, scanProfile: input.scanProfile } }));
      form.set("map", JSON.stringify({ "0": ["variables.application"] }));
      form.set("0", blob, file.fileName);
      const response = await fetcher(endpoint, { method: "POST", headers, body: form, redirect: "error", signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error("Ostorlab scan creation failed with HTTP " + response.status + ".");
      const payload: unknown = await response.json();
      const scanId = payload && typeof payload === "object" ? (payload as { data?: { createMobileScan?: { scan?: { id?: unknown } } } }).data?.createMobileScan?.scan?.id : undefined;
      if ((typeof scanId !== "string" && typeof scanId !== "number") || String(scanId).length > 80) throw new Error("Ostorlab scan ID is invalid.");
      return { jobId: String(scanId) };
    },
    async getStatus(jobId, expectedSha256) {
      if (!/^\d{1,18}$/.test(jobId)) throw new Error("Invalid Ostorlab scan ID.");
      const query = "query { scans { scans { id title progress } } }";
      const response = await fetcher(endpoint, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ query }), redirect: "error", signal: AbortSignal.timeout(12_000) });
      if (!response.ok) throw new Error("Ostorlab scan status lookup failed with HTTP " + response.status + ".");
      const payload: unknown = await response.json();
      const scans = payload && typeof payload === "object" ? (payload as { data?: { scans?: { scans?: Array<{ id?: unknown; progress?: unknown }> } } }).data?.scans?.scans : undefined;
      const scan = scans?.find((item) => String(item.id) === jobId);
      if (!scan) throw new Error("Ostorlab scan was not found in the authenticated organization.");
      const progress = Number(scan.progress);
      if (!Number.isFinite(progress) || progress < 0 || progress > 100) throw new Error("Ostorlab returned invalid scan progress.");
      if (progress < 100) return { provider: "ostorlab-mobile", providerJobId: jobId, verdict: "pending", coverageClass: "contextual_analysis", capability: "mobile_static_analysis", ...(expectedSha256 ? { fileSha256: expectedSha256 } : {}), findings: [] };
      const ticketsQuery = "query tickets($scanId: Int) { tickets(scanId: $scanId) { tickets { id withinSlo status priority } } }";
      const ticketsResponse = await fetcher(endpoint, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ query: ticketsQuery, variables: { scanId: Number(jobId) } }), redirect: "error", signal: AbortSignal.timeout(12_000) });
      if (!ticketsResponse.ok) throw new Error("Ostorlab ticket lookup failed with HTTP " + ticketsResponse.status + ".");
      const ticketsPayload: unknown = await ticketsResponse.json();
      const tickets = ticketsPayload && typeof ticketsPayload === "object" ? (ticketsPayload as { data?: { tickets?: { tickets?: Array<{ id?: unknown; priority?: unknown; status?: unknown }> } } }).data?.tickets?.tickets : undefined;
      if (!Array.isArray(tickets)) throw new Error("Ostorlab ticket response is incomplete.");
      const findingCount = tickets.length;
      const ticketFindings = tickets.slice(0, 100).map((ticket) => "ticket=" + String(ticket.id ?? "unknown") + ";priority=" + String(ticket.priority ?? "unknown") + ";status=" + String(ticket.status ?? "unknown"));
      if (findingCount > 100) ticketFindings.push("ticket_evidence_truncated=" + String(findingCount - 100));
      return { provider: "ostorlab-mobile", providerJobId: jobId, verdict: findingCount > 0 ? "suspicious" : "informational", coverageClass: "contextual_analysis", capability: "mobile_static_analysis", ...(expectedSha256 ? { fileSha256: expectedSha256 } : {}), completedAt: new Date().toISOString(), findings: ["Mobile static analysis completed; " + findingCount + " finding tickets returned. Any ticket requires security review; this provider does not replace multi-engine malware scanning.", ...ticketFindings] };
    }
  };
}
function validateProviderLimits(maxFileBytes: number, estimatedCostMicrounits?: number): void {
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1) throw new Error("Provider file-size limit must be a positive safe integer.");
  if (estimatedCostMicrounits !== undefined && (!Number.isSafeInteger(estimatedCostMicrounits) || estimatedCostMicrounits < 0)) throw new Error("Provider scan cost estimate must be a non-negative safe integer.");
}

export class ScanProviderRegistry {
  private readonly providers = new Map<string, ScanProvider>();

  register(provider: ScanProvider): void {
    const id = provider.capabilities.id;
    if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(id)) throw new Error("Invalid scan provider identifier.");
    if (this.providers.has(id)) throw new Error("Scan provider is already registered.");
    this.providers.set(id, provider);
  }

  get(id: string): ScanProvider | undefined {
    return this.providers.get(id);
  }

  list(): readonly ScanProvider[] {
    return [...this.providers.values()];
  }
}

export type ScanPolicyName = "standard" | "enhanced" | "maximum";

export interface ScanPolicy {
  readonly name: ScanPolicyName;
  readonly requiredCapabilities: readonly ScanCapability[];
  readonly minimumIndependentProviders: number;
  readonly maxProviders: number;
}

export const SCAN_POLICIES: Readonly<Record<ScanPolicyName, ScanPolicy>> = Object.freeze({
  standard: { name: "standard", requiredCapabilities: ["multi_engine_malware"], minimumIndependentProviders: 2, maxProviders: 3 },
  enhanced: { name: "enhanced", requiredCapabilities: ["multi_engine_malware", "mobile_static_analysis"], minimumIndependentProviders: 2, maxProviders: 3 },
  // The initial three-provider cap makes Maximum unavailable with today's
  // one-malware + private-reputation + mobile-analysis adapter portfolio.
  maximum: { name: "maximum", requiredCapabilities: ["multi_engine_malware", "private_reputation", "mobile_static_analysis"], minimumIndependentProviders: 3, maxProviders: 3 }
});

export interface ScanProviderPlan {
  readonly satisfied: boolean;
  readonly selected: readonly ProviderCapabilities[];
  readonly estimatedCostMicrounits: number | null;
  readonly reason: "policy_satisfied" | "insufficient_independent_malware_providers" | "missing_required_capability" | "provider_limit_exceeded" | "cost_ceiling_exceeded" | "no_eligible_provider";
}

export function planScanProviders(
  providers: readonly ProviderCapabilities[],
  policy: ScanPolicy,
  fileSizeBytes: number,
  costCeilingMicrounits?: number
): ScanProviderPlan {
  const fail = (reason: ScanProviderPlan["reason"]): ScanProviderPlan =>
    ({ satisfied: false, selected: [], estimatedCostMicrounits: null, reason });
  if (!Number.isSafeInteger(fileSizeBytes) || fileSizeBytes <= 0) return fail("no_eligible_provider");
  if (costCeilingMicrounits !== undefined &&
      (!Number.isSafeInteger(costCeilingMicrounits) || costCeilingMicrounits < 0)) return fail("cost_ceiling_exceeded");
  const ids = new Set<string>();
  const eligible = providers.filter((provider) => {
    if (ids.has(provider.id)) return false;
    ids.add(provider.id);
    return provider.enabled && provider.commercialUseApproved && provider.privateProcessingApproved &&
      Number.isSafeInteger(provider.maxFileBytes) && provider.maxFileBytes >= fileSizeBytes &&
      (costCeilingMicrounits === undefined ||
        (Number.isSafeInteger(provider.estimatedCostMicrounits) && (provider.estimatedCostMicrounits ?? -1) >= 0));
  });
  const selected: ProviderCapabilities[] = [];
  const selectedIds = new Set<string>();
  let estimatedCost = 0;
  const add = (provider: ProviderCapabilities): boolean => {
    if (selectedIds.has(provider.id) || selected.length >= policy.maxProviders) return false;
    const cost = provider.estimatedCostMicrounits ?? 0;
    if (costCeilingMicrounits !== undefined && estimatedCost + cost > costCeilingMicrounits) return false;
    selected.push(provider);
    selectedIds.add(provider.id);
    estimatedCost += cost;
    return true;
  };
  const malware = eligible.filter((provider) => provider.capabilities.includes("multi_engine_malware"));
  for (const provider of malware) {
    if (selected.filter((item) => item.capabilities.includes("multi_engine_malware")).length >= policy.minimumIndependentProviders) break;
    add(provider);
  }
  const malwareCount = selected.filter((item) => item.capabilities.includes("multi_engine_malware")).length;
  if (malwareCount < policy.minimumIndependentProviders) {
    return fail(costCeilingMicrounits === undefined ? "insufficient_independent_malware_providers" : "cost_ceiling_exceeded");
  }
  for (const capability of policy.requiredCapabilities.filter((item) => item !== "multi_engine_malware")) {
    if (selected.some((provider) => provider.capabilities.includes(capability))) continue;
    const provider = eligible.find((item) => item.capabilities.includes(capability) && !selectedIds.has(item.id));
    if (!provider) return fail("missing_required_capability");
    if (!add(provider)) return fail(selected.length >= policy.maxProviders ? "provider_limit_exceeded" : "cost_ceiling_exceeded");
  }
  return { satisfied: true, selected, estimatedCostMicrounits: estimatedCost, reason: "policy_satisfied" };
}

export function selectScanProviders(
  providers: readonly ProviderCapabilities[],
  policy: ScanPolicy,
  fileSizeBytes: number,
  costCeilingMicrounits?: number
): ProviderCapabilities[] {
  const plan = planScanProviders(providers, policy, fileSizeBytes, costCeilingMicrounits);
  return plan.satisfied ? [...plan.selected] : [];
}

export interface ScanCoverageEvaluation {
  readonly verdict: "clean" | "manual_review" | "rejected";
  readonly successfulProviders: number;
  readonly reason: string;
  readonly missingCapabilities: readonly ScanCapability[];
}

export function evaluateScanCoverage(
  policy: ScanPolicy,
  evidence: readonly NormalizedScanEvidence[],
  expectedSha256?: string,
  trustedProviderCapabilities: readonly Pick<ProviderCapabilities, "id" | "capabilities">[] = []
): ScanCoverageEvaluation {
  const malwareProviders = new Set<string>();
  const satisfiedCapabilities = new Set<ScanCapability>();
  const seen = new Map<string, string>();
  const capabilityMap = new Map(trustedProviderCapabilities.map((provider) => [provider.id, provider.capabilities]));
  const unauthorizedCapability = evidence.some((item) =>
    !capabilityMap.get(item.provider)?.includes(item.capability)
  );
  const malformed = evidence.some((item) =>
    !item.provider || !item.providerJobId || !/^[a-f0-9]{64}$/.test(item.fileSha256 ?? "") ||
    (expectedSha256 !== undefined && item.fileSha256 !== expectedSha256) ||
    !item.completedAt || Number.isNaN(Date.parse(item.completedAt))
  );
  if (evidence.some((item) => item.verdict === "malicious")) {
    return { verdict: "rejected", successfulProviders: 0, reason: "malicious_detection", missingCapabilities: [] };
  }
  for (const item of evidence) {
    const key = item.provider + ":" + item.capability;
    const fingerprint = [item.providerJobId, item.verdict, item.fileSha256, item.coverageClass].join(":");
    const previous = seen.get(key);
    if (previous && previous !== fingerprint) {
      return { verdict: "manual_review", successfulProviders: malwareProviders.size, reason: "conflicting_provider_evidence", missingCapabilities: policy.requiredCapabilities };
    }
    seen.set(key, fingerprint);
    const correctClass = item.capability === "multi_engine_malware"
      ? item.coverageClass === "multi_engine_malware"
      : item.coverageClass === "contextual_analysis";
    const providerAllowsCapability = capabilityMap.get(item.provider)?.includes(item.capability) === true;
    if (!providerAllowsCapability || !correctClass || item.verdict === "pending" || item.verdict === "error" ||
        item.verdict === "unsupported" || item.verdict === "suspicious") continue;
    if (item.capability === "multi_engine_malware" && item.verdict === "clean") {
      malwareProviders.add(item.provider);
      satisfiedCapabilities.add("multi_engine_malware");
    } else if (item.capability !== "multi_engine_malware" &&
        (item.verdict === "informational" || item.verdict === "clean")) {
      satisfiedCapabilities.add(item.capability);
    }
  }
  const missing: ScanCapability[] = [];
  if (malwareProviders.size < policy.minimumIndependentProviders) missing.push("multi_engine_malware");
  for (const capability of policy.requiredCapabilities) {
    if (capability !== "multi_engine_malware" && !satisfiedCapabilities.has(capability)) missing.push(capability);
  }
  if (unauthorizedCapability || malformed || evidence.some((item) => item.verdict === "pending" || item.verdict === "error" || item.verdict === "unsupported" || item.verdict === "suspicious")) {
    const reason = unauthorizedCapability ? "provider_capability_not_authorized" : malformed ? "evidence_hash_or_completion_invalid" : "incomplete_or_conflicting_evidence";
    return { verdict: "manual_review", successfulProviders: malwareProviders.size, reason, missingCapabilities: missing };
  }
  if (missing.length > 0) {
    return { verdict: "manual_review", successfulProviders: malwareProviders.size, reason: missing.includes("multi_engine_malware") ? "insufficient_independent_coverage" : "required_capability_missing", missingCapabilities: missing };
  }
  return { verdict: "clean", successfulProviders: malwareProviders.size, reason: "policy_coverage_satisfied", missingCapabilities: [] };
}

export function selectRegisteredScanProviders(
  registry: ScanProviderRegistry,
  policy: ScanPolicy,
  fileSizeBytes: number,
  costCeilingMicrounits?: number
): ScanProvider[] {
  const selected = selectScanProviders(
    registry.list().map((provider) => provider.capabilities),
    policy,
    fileSizeBytes,
    costCeilingMicrounits
  );
  return selected.map((capability) => registry.get(capability.id)).filter((provider): provider is ScanProvider => Boolean(provider));
}

function parseOpswatResult(payload: unknown, jobId: string): NormalizedScanEvidence {
  if (!payload || typeof payload !== "object") throw new Error("Malformed OPSWAT response.");
  const root = payload as Record<string, unknown>;
  const results = (root.scan_results && typeof root.scan_results === "object")
    ? root.scan_results as Record<string, unknown> : {};
  const processInfo = (root.process_info && typeof root.process_info === "object")
    ? root.process_info as Record<string, unknown> : {};
  const fileInfo = (root.file_info && typeof root.file_info === "object")
    ? root.file_info as Record<string, unknown> : {};
  const progress = Number(results.progress_percentage ?? processInfo.progress_percentage ?? root.progress_percentage ?? 0);
  const rawVerdict = String(results.scan_all_result_i ?? root.scan_all_result_i ?? "").toLowerCase();
  const completed = progress >= 100;
  const fileSha256 = typeof fileInfo.sha256 === "string" ? fileInfo.sha256.toLowerCase() : undefined;
  if (completed && (!fileSha256 || !/^[a-f0-9]{64}$/.test(fileSha256))) throw new Error("OPSWAT completed report omitted a valid file SHA-256.");
  let verdict: ScanVerdict = "pending";
  if (completed) {
    const detected = Number(results.total_detected_avs ?? root.total_detected_avs);
    const engineTotal = Number(results.total_avs ?? root.total_avs);
    if (rawVerdict === "1" || rawVerdict.includes("infected") || rawVerdict.includes("malicious")) verdict = "malicious";
    else if ((rawVerdict === "0" || rawVerdict.includes("no threat") || rawVerdict.includes("clean")) &&
      Number.isFinite(detected) && detected === 0 && Number.isFinite(engineTotal) && engineTotal > 0) verdict = "clean";
    else verdict = "suspicious";
  }
  const detections = Number(results.total_detected_avs ?? root.total_detected_avs);
  const engines = Number(results.total_avs ?? root.total_avs);
  return {
    provider: "opswat-metadefender",
    providerJobId: jobId,
    verdict,
    capability: "multi_engine_malware",
    coverageClass: "multi_engine_malware",
    ...(Number.isFinite(detections) ? { detectionCount: detections } : {}),
    ...(Number.isFinite(engines) ? { engineCount: engines } : {}),
    ...(completed ? { completedAt: new Date().toISOString() } : {}),
    ...(typeof root.data_id === "string" ? { reportReference: root.data_id } : {}),
    ...(fileSha256 ? { fileSha256 } : {}),
    findings: []
  };
}

export function createOpswatMetaDefenderAdapter(input: {
  apiKey: string;
  baseUrl?: string;
  maxFileBytes: number;
  estimatedCostMicrounits?: number;
  fetcher?: typeof fetch;
  privateProcessingApproved: boolean;
  commercialUseApproved: boolean;
}): ScanProvider {
  const baseUrl = (input.baseUrl ?? "https://api.metadefender.com/v4").replace(/\/$/, "");
  const fetcher = input.fetcher ?? fetch;
  if (!input.apiKey.trim()) throw new Error("OPSWAT API key is required.");
  validateProviderLimits(input.maxFileBytes, input.estimatedCostMicrounits);
  const capabilities: ProviderCapabilities = {
    id: "opswat-metadefender",
    capabilities: ["multi_engine_malware"],
    maxFileBytes: Math.min(input.maxFileBytes, 32 * 1024 * 1024),
    ...(input.estimatedCostMicrounits !== undefined ? { estimatedCostMicrounits: input.estimatedCostMicrounits } : {}),
    commercialUseApproved: input.commercialUseApproved,
    privateProcessingApproved: input.privateProcessingApproved,
    enabled: input.commercialUseApproved && input.privateProcessingApproved
  };
  const headers = { apikey: input.apiKey };
  return {
    capabilities,
    async submit(file) {
      const form = new FormData();
      // Cloudflare Worker FormData requires a Blob. Never consume an R2 stream
      // into memory here: callers must supply a bounded Blob/ArrayBuffer only.
      // Larger objects remain quarantined until streaming upload or vendor-side
      // private fetch is qualified against documented provider capabilities.
      const blob = file.bytes instanceof Blob
        ? file.bytes
        : new Blob([file.bytes], { type: "application/vnd.android.package-archive" });
      if (blob.size <= 0 || blob.size > input.maxFileBytes || blob.size > 32 * 1024 * 1024) {
        throw new Error("APK exceeds the configured Worker-safe OPSWAT upload limit.");
      }
      if (!/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("A verified SHA-256 is required.");
      const bytes = file.bytes instanceof Blob ? await blob.arrayBuffer() : file.bytes;
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actualSha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      if (actualSha256 !== file.sha256) throw new Error("APK SHA-256 does not match the immutable upload evidence.");
      const magic = new Uint8Array(bytes.slice(0, 4));
      if (magic[0] !== 0x50 || magic[1] !== 0x4b || magic[2] !== 0x03 || magic[3] !== 0x04) {
        throw new Error("APK ZIP magic bytes are invalid.");
      }
      const accountResponse = await fetcher(baseUrl + "/apikey/", { method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
      if (!accountResponse.ok) throw new Error("OPSWAT API key preflight failed with HTTP " + accountResponse.status + ".");
      const accountPayload: unknown = await accountResponse.json();
      if (!accountPayload || typeof accountPayload !== "object") throw new Error("OPSWAT API key metadata is malformed.");
      const account = accountPayload as { enforce_private_scan?: unknown; max_upload_file_size?: unknown; organization?: { enforce_private_scan?: unknown; max_upload_file_size?: unknown; expiration_date?: unknown }; paid_user?: unknown; expiration_date?: unknown };
      const privateScanEnforced = account.enforce_private_scan === true || account.organization?.enforce_private_scan === true;
      const expiration = Date.parse(String(account.expiration_date ?? account.organization?.expiration_date ?? ""));
      if (!privateScanEnforced || account.paid_user !== 1 || !Number.isFinite(expiration) || expiration <= Date.now()) throw new Error("OPSWAT account is not a current paid private-scan account; confidential APK submission is blocked.");
      const maxUploadMb = Number(account.max_upload_file_size ?? account.organization?.max_upload_file_size);
      if (!Number.isFinite(maxUploadMb) || maxUploadMb <= 0 || blob.size > maxUploadMb * 1_000_000) throw new Error("OPSWAT account upload entitlement does not cover this APK size.");
      const limitsResponse = await fetcher(baseUrl + "/apikey/limits/status", { method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
      if (!limitsResponse.ok) throw new Error("OPSWAT remaining-limit preflight failed with HTTP " + limitsResponse.status + ".");
      const limitsPayload: unknown = await limitsResponse.json();
      if (!limitsPayload || typeof limitsPayload !== "object") throw new Error("OPSWAT remaining-limit response is malformed.");
      const limits = limitsPayload as { prevention_api?: unknown; throttling_limit?: unknown };
      if (!Number.isFinite(Number(limits.prevention_api)) || Number(limits.prevention_api) <= 0 || !Number.isFinite(Number(limits.throttling_limit)) || Number(limits.throttling_limit) < 3) throw new Error("OPSWAT scan quota or throttling allowance is insufficient for a safe upload.");
      form.set("file", blob, file.fileName);
      // OPSWAT requires samplesharing=0 on POST /file for private scanning.
      // privateProcessing=1 additionally limits result visibility to this API key.
      const privateScanHeaders = {
        ...headers, samplesharing: "0",
        ...(input.privateProcessingApproved ? { privateProcessing: "1" } : {})
      };
      const response = await fetcher(`${baseUrl}/file`, {
        method: "POST", headers: privateScanHeaders, body: form, redirect: "error", signal: AbortSignal.timeout(20_000)
      });
      if (!response.ok) throw new Error(`OPSWAT submission failed with HTTP ${response.status}.`);
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object" || typeof (payload as Record<string, unknown>).data_id !== "string") {
        throw new Error("OPSWAT submission response did not contain a data_id.");
      }
      const dataId = (payload as Record<string, unknown>).data_id;
      if (typeof dataId !== "string") throw new Error("OPSWAT data_id is invalid.");
      return { jobId: dataId };
    },
    async getApkManifest(sha256) {
      if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Invalid APK SHA-256.");
      const limitsResponse = await fetcher(baseUrl + "/apikey/limits/status", { method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
      if (!limitsResponse.ok) throw new Error("OPSWAT manifest quota preflight failed with HTTP " + limitsResponse.status + ".");
      const limitsPayload: unknown = await limitsResponse.json();
      const limits = limitsPayload && typeof limitsPayload === "object" ? limitsPayload as { reputation_api?: unknown; throttling_limit?: unknown } : {};
      if (!Number.isFinite(Number(limits.reputation_api)) || Number(limits.reputation_api) <= 0 || !Number.isFinite(Number(limits.throttling_limit)) || Number(limits.throttling_limit) < 2) throw new Error("OPSWAT manifest lookup quota or throttling allowance is insufficient.");
      const response = await fetcher(baseUrl + "/hash/" + sha256 + "/apk-manifest", { method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(12_000) });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("OPSWAT APK manifest lookup failed with HTTP " + response.status + ".");
      const payload: unknown = await response.json();
      if (!payload || typeof payload !== "object") throw new Error("OPSWAT APK manifest response is malformed.");
      const root = payload as { application?: { debuggable?: unknown; usesSdk?: { minSdkVersion?: unknown; targetSdkVersion?: unknown }; usesPermissions?: unknown; permissions?: unknown }; package?: unknown; versionName?: unknown; versionCode?: unknown };
      const packageIdentifier = root.package;
      const versionName = root.versionName;
      const versionCode = root.versionCode;
      if (typeof packageIdentifier !== "string" || packageIdentifier.length > 255 || !/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/.test(packageIdentifier) || typeof versionName !== "string" || !versionName.trim() || versionName.length > 80 || (typeof versionCode !== "number" && typeof versionCode !== "string") || !/^\d{1,20}$/.test(String(versionCode)) || !Number.isSafeInteger(Number(versionCode)) || Number(versionCode) <= 0) throw new Error("OPSWAT APK manifest lacks valid package/version metadata.");
      const application = root.application ?? {};
      const permissionsRaw = Array.isArray(application.usesPermissions) ? application.usesPermissions : Array.isArray(application.permissions) ? application.permissions : [];
      const permissions = permissionsRaw.filter((value): value is string => typeof value === "string").slice(0, 256);
      const minSdkVersion = Number(application.usesSdk?.minSdkVersion);
      const targetSdkVersion = Number(application.usesSdk?.targetSdkVersion);
      return { packageIdentifier, versionName, versionCode: String(versionCode), debuggable: typeof application.debuggable === "boolean" ? application.debuggable : null, minSdkVersion: Number.isSafeInteger(minSdkVersion) && minSdkVersion > 0 ? minSdkVersion : null, targetSdkVersion: Number.isSafeInteger(targetSdkVersion) && targetSdkVersion > 0 ? targetSdkVersion : null, permissions };
    },
    async getStatus(jobId) {
      if (!/^[A-Za-z0-9_-]{8,200}$/.test(jobId)) throw new Error("Invalid OPSWAT job identifier.");
      const response = await fetcher(`${baseUrl}/file/${encodeURIComponent(jobId)}`, {
        method: "GET", headers, redirect: "error", signal: AbortSignal.timeout(12_000)
      });
      if (!response.ok) throw new Error(`OPSWAT status lookup failed with HTTP ${response.status}.`);
      return parseOpswatResult(await response.json(), jobId);
    }
  };
}
