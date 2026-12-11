import { and, asc, desc, eq, inArray, isNotNull, lte, ne } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appArtifactScanProviderEvidence, appArtifactScanProviderHealth, appArtifactScanProviderJobs,
  appArtifactScanRuns, appArtifacts, appVersions
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import {
  evaluateScanCoverage, SCAN_POLICIES,
  type NormalizedScanEvidence, type ScanPolicyName, type ScanProvider
} from "./apk-scan-providers.js";
import { hasVerifiedApkSignerEvidence } from "./apk-signer-evidence.js";

const POLL_LEASE_MS = 90_000;
const MAX_POLL_ATTEMPTS = 12;

function pollRetryAt(now: Date, attempt: number): Date {
  const base = Math.min(30 * 60_000, 60_000 * 2 ** Math.min(Math.max(attempt, 0), 5));
  return new Date(now.getTime() + base + Math.floor(Math.random() * Math.max(1, Math.floor(base * 0.2))));
}

async function digest(value: string): Promise<string> {
  const bytes = await new Blob([value]).arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isPolicyName(value: unknown): value is ScanPolicyName {
  return value === "standard" || value === "enhanced" || value === "maximum";
}

async function aggregateRun(input: {
  database: Database; runId: string; now: Date;
}) {
  const [run] = await input.database.select().from(appArtifactScanRuns)
    .where(eq(appArtifactScanRuns.id, input.runId)).limit(1);
  if (!run) return;
  const jobs = await input.database.select().from(appArtifactScanProviderJobs)
    .where(eq(appArtifactScanProviderJobs.scanRunId, input.runId));
  if (jobs.length === 0) return;
  const terminal = jobs.every((job) =>
    job.status === "completed" || job.status === "manual_review" ||
    job.status === "failed" || job.status === "expired"
  );
  if (!terminal) {
    await input.database.update(appArtifactScanRuns).set({ verdict: "pending" })
      .where(eq(appArtifactScanRuns.id, input.runId));
    return;
  }
  const policyValue = jobs.map((job) => {
    const metadata = job.evidence && typeof job.evidence === "object" ? job.evidence as Record<string, unknown> : {};
    return metadata.policyName;
  }).find(isPolicyName);
  const policyName: ScanPolicyName = policyValue ?? "standard";
  const jobIds = jobs.map((job) => job.id);
  const rows = await input.database.select().from(appArtifactScanProviderEvidence)
    .where(inArray(appArtifactScanProviderEvidence.providerJobId, jobIds))
    .orderBy(asc(appArtifactScanProviderEvidence.createdAt), asc(appArtifactScanProviderEvidence.id));
  const latest = new Map<string, NormalizedScanEvidence>();
  for (const row of rows) {
    if (row.evidenceType !== "poll_result") continue;
    const normalized = row.normalizedEvidence as unknown as NormalizedScanEvidence;
    if (normalized && typeof normalized === "object") latest.set(row.providerJobId + ":" + normalized.capability, normalized);
  }
  const evidence = [...latest.values()];
  const trustedProviderCapabilities = jobs.map((job) => {
    const metadata = job.evidence && typeof job.evidence === "object" ? job.evidence as Record<string, unknown> : {};
    const capabilities = Array.isArray(metadata.providerCapabilities)
      ? metadata.providerCapabilities.filter((value): value is NormalizedScanEvidence["capability"] =>
          value === "multi_engine_malware" || value === "private_reputation" || value === "mobile_static_analysis")
      : [];
    return { id: job.providerId, capabilities };
  });
  const evaluation = evaluateScanCoverage(SCAN_POLICIES[policyName], evidence, run.sha256, trustedProviderCapabilities);
  const hasMalicious = evidence.some((item) => item.verdict === "malicious");
  const allFailed = jobs.every((job) => job.status === "failed" || job.status === "expired" ||
    (job.status === "manual_review" && (job.verdict === "error" || job.verdict === "unsupported")));
  const [artifact] = await input.database.select({
    id: appArtifacts.id,
    storageObjectVersionId: appArtifacts.storageObjectVersionId,
    signerFingerprint: appArtifacts.signerFingerprint,
    provenance: appArtifacts.provenance
  }).from(appArtifacts).where(and(
    eq(appArtifacts.appVersionId, run.appVersionId),
    eq(appArtifacts.sha256, run.sha256)
  )).limit(1);
  const [version] = await input.database.select({ appId: appVersions.appId })
    .from(appVersions).where(eq(appVersions.id, run.appVersionId)).limit(1);
  const [previousArtifact] = artifact && version ? await input.database.select({
    signerFingerprint: appArtifacts.signerFingerprint
  }).from(appArtifacts).innerJoin(appVersions, eq(appVersions.id, appArtifacts.appVersionId)).where(and(
    eq(appVersions.appId, version.appId),
    ne(appArtifacts.id, artifact.id),
    eq(appArtifacts.approvalStatus, "approved"),
    eq(appArtifacts.scanStatus, "clean"),
    isNotNull(appArtifacts.signerFingerprint)
  )).orderBy(desc(appArtifacts.createdAt), desc(appArtifacts.id)).limit(1) : [];
  const signerVerified = hasVerifiedApkSignerEvidence({
    provenance: artifact?.provenance,
    artifactSha256: run.sha256,
    quarantineStorageObjectVersionId: run.quarantineStorageObjectVersionId,
    artifactStorageObjectVersionId: artifact?.storageObjectVersionId ?? "",
    artifactSignerFingerprint: artifact?.signerFingerprint ?? null,
    scanSignerFingerprint: run.signerFingerprint,
    previousSignerFingerprint: previousArtifact?.signerFingerprint ?? null,
    now: input.now
  });
  const verdict = hasMalicious ? "malicious" : evaluation.verdict === "clean" && signerVerified ? "clean" : allFailed ? "error" : "suspicious";
  const findings = [
    "policy=" + policyName,
    "policy_reason=" + evaluation.reason,
    ...(!signerVerified ? ["signer_fingerprint_not_verified"] : []),
    ...evaluation.missingCapabilities.map((capability) => "missing_capability=" + capability),
    ...jobs.filter((job) => job.status !== "completed").map((job) => "provider_manual_review=" + job.providerId + ":" + (job.lastErrorCode ?? job.status))
  ];
  await input.database.update(appArtifactScanRuns).set({
    verdict,
    completedAt: input.now,
    scanDurationMs: Math.max(0, input.now.getTime() - run.startedAt.getTime()),
    findings
  }).where(eq(appArtifactScanRuns.id, input.runId));
}

export async function pollPendingScanProviderJobs(input: {
  database: Database;
  providers: readonly ScanProvider[];
  now?: Date;
  batchSize?: number;
}) {
  const now = input.now ?? new Date();
  const providerMap = new Map(input.providers.map((provider) => [provider.capabilities.id, provider]));
  if (providerMap.size === 0) return 0;
  const providerIds = [...providerMap.keys()];
  const jobs = await input.database.transaction(async (tx) => {
    const due = await tx.select({
      id: appArtifactScanProviderJobs.id,
      providerId: appArtifactScanProviderJobs.providerId,
      providerJobId: appArtifactScanProviderJobs.providerJobId,
      attempts: appArtifactScanProviderJobs.attemptCount,
      runId: appArtifactScanRuns.id,
      startedAt: appArtifactScanRuns.startedAt,
      sha256: appArtifactScanRuns.sha256,
      expectedPackageIdentifier: appVersions.packageIdentifier
    }).from(appArtifactScanProviderJobs)
      .innerJoin(appArtifactScanRuns, eq(appArtifactScanProviderJobs.scanRunId, appArtifactScanRuns.id))
      .innerJoin(appVersions, eq(appArtifactScanRuns.appVersionId, appVersions.id))
      .where(and(
        inArray(appArtifactScanProviderJobs.providerId, providerIds),
        eq(appArtifactScanProviderJobs.status, "pending"),
        isNotNull(appArtifactScanProviderJobs.providerJobId),
        lte(appArtifactScanProviderJobs.nextPollAt, now)
      )).orderBy(asc(appArtifactScanProviderJobs.nextPollAt)).limit(Math.min(input.batchSize ?? 5, 10))
      .for("update", { skipLocked: true });
    for (const job of due) {
      await tx.update(appArtifactScanProviderJobs).set({
        nextPollAt: new Date(now.getTime() + POLL_LEASE_MS), updatedAt: now
      }).where(eq(appArtifactScanProviderJobs.id, job.id));
    }
    return due;
  });
  let polled = 0;
  for (const job of jobs) {
    const provider = providerMap.get(job.providerId);
    if (!provider) continue;
    const attemptCount = job.attempts + 1;
    try {
      const rawResult = await provider.getStatus(job.providerJobId as string, job.sha256);
      const rawResults: readonly NormalizedScanEvidence[] = Array.isArray(rawResult)
        ? rawResult : [rawResult as NormalizedScanEvidence];
      if (rawResults.length === 0) throw new Error("Provider returned no capability evidence.");
      const processed: Array<{ result: NormalizedScanEvidence; normalized: Record<string, unknown> }> = [];
      const seenCapabilities = new Set<NormalizedScanEvidence["capability"]>();
      for (const raw of rawResults) {
        let result = raw;
        if (seenCapabilities.has(result.capability)) {
          result = { ...result, verdict: "suspicious", findings: [...result.findings, "duplicate_capability_evidence"] };
        }
        seenCapabilities.add(result.capability);
        const supportedCapability = provider.capabilities.capabilities.includes(result.capability);
        const expectedCoverage = result.capability === "multi_engine_malware"
          ? result.coverageClass === "multi_engine_malware"
          : result.coverageClass === "contextual_analysis";
        if (result.provider !== job.providerId || result.providerJobId !== job.providerJobId || !supportedCapability || !expectedCoverage) {
          result = { ...result, verdict: "suspicious", findings: [...result.findings, "provider_identity_or_capability_mismatch"] };
        }
        if (result.verdict !== "pending" && result.fileSha256 !== job.sha256) {
          result = { ...result, verdict: "suspicious", findings: [...result.findings, "provider_report_sha256_mismatch"] };
        }
        let apkManifest = null as Awaited<ReturnType<NonNullable<typeof provider.getApkManifest>>> | null;
        if (result.capability === "multi_engine_malware" && result.verdict === "clean" && provider.getApkManifest) {
          apkManifest = await provider.getApkManifest(job.sha256);
          const findings = [...result.findings];
          if (!apkManifest) findings.push("apk_manifest_unavailable");
          else {
            if (!job.expectedPackageIdentifier || apkManifest.packageIdentifier !== job.expectedPackageIdentifier) findings.push("package_identifier_mismatch");
            if (apkManifest.debuggable === true) findings.push("debuggable_apk_build");
            // No production-grade APK signature verifier is currently approved.
            findings.push("signer_fingerprint_not_verified");
          }
          result = { ...result, verdict: "suspicious", findings };
        }
        processed.push({
          result,
          normalized: {
            provider: result.provider, providerJobId: result.providerJobId,
            capability: result.capability, coverageClass: result.coverageClass,
            verdict: result.verdict, fileSha256: result.fileSha256 ?? null,
            detectionCount: result.detectionCount ?? null, engineCount: result.engineCount ?? null,
            completedAt: result.completedAt ?? null, reportReference: result.reportReference ?? null,
            findings: [...result.findings], apkManifest
          }
        });
      }
      const verdicts = processed.map((item) => item.result.verdict);
      const jobVerdict = verdicts.includes("malicious") ? "malicious"
        : verdicts.includes("error") ? "error"
        : verdicts.includes("unsupported") ? "unsupported"
        : verdicts.includes("suspicious") ? "suspicious"
        : verdicts.includes("pending") ? "pending"
        : "clean";
      const evidenceRows = await Promise.all(processed.map(async (item, index) => {
        const evidenceText = JSON.stringify(item.normalized);
        return {
          id: createUuidV7(now.getTime() + attemptCount + index),
          providerJobId: job.id,
          evidenceType: "poll_result" as const,
          providerApiVersion: provider.capabilities.id === "opswat-metadefender" ? "v4" : "provider-api",
          evidenceSha256: await digest(evidenceText),
          normalizedEvidence: JSON.parse(evidenceText) as Record<string, unknown>,
          callbackVerified: false,
          createdAt: now
        };
      }));
      await input.database.transaction(async (tx) => {
        await tx.insert(appArtifactScanProviderEvidence).values(evidenceRows).onConflictDoNothing();
        if (jobVerdict === "pending") {
          const exhausted = attemptCount >= MAX_POLL_ATTEMPTS;
          await tx.update(appArtifactScanProviderJobs).set({
            attemptCount, status: exhausted ? "manual_review" : "pending",
            verdict: exhausted ? "error" : "pending",
            nextPollAt: exhausted ? null : pollRetryAt(now, attemptCount),
            lastErrorCode: exhausted ? "provider_poll_limit_exceeded" : null, updatedAt: now
          }).where(eq(appArtifactScanProviderJobs.id, job.id));
        } else {
          const manual = jobVerdict === "suspicious" || jobVerdict === "unsupported" || jobVerdict === "error";
          await tx.update(appArtifactScanProviderJobs).set({
            attemptCount, status: manual ? "manual_review" : "completed", verdict: jobVerdict,
            nextPollAt: null, completedAt: now, updatedAt: now
          }).where(eq(appArtifactScanProviderJobs.id, job.id));
        }
      });
      await input.database.update(appArtifactScanProviderHealth).set({
        circuitState: "closed", consecutiveFailures: 0, openedAt: null, openUntil: null,
        lastSuccessAt: now, lastErrorCode: null, updatedAt: now
      }).where(eq(appArtifactScanProviderHealth.providerId, job.providerId));
      await aggregateRun({ database: input.database, runId: job.runId, now });
      polled += 1;
    } catch {
      const errorEvidence = JSON.stringify({
        provider: job.providerId, providerJobId: job.providerJobId,
        artifactSha256: job.sha256, errorCode: "provider_poll_failed", occurredAt: now.toISOString()
      });
      await input.database.insert(appArtifactScanProviderEvidence).values({
        id: createUuidV7(now.getTime() + attemptCount + 50), providerJobId: job.id,
        evidenceType: "provider_error", providerApiVersion: "provider-api",
        evidenceSha256: await digest(errorEvidence),
        normalizedEvidence: JSON.parse(errorEvidence) as Record<string, unknown>,
        callbackVerified: false, createdAt: now
      }).onConflictDoNothing();
      const exhausted = attemptCount >= MAX_POLL_ATTEMPTS;
      await input.database.update(appArtifactScanProviderJobs).set({
        attemptCount, status: exhausted ? "manual_review" : "pending",
        verdict: exhausted ? "error" : "pending",
        nextPollAt: exhausted ? null : pollRetryAt(now, attemptCount),
        lastErrorCode: "provider_poll_failed", updatedAt: now
      }).where(eq(appArtifactScanProviderJobs.id, job.id));
      const [health] = await input.database.select().from(appArtifactScanProviderHealth)
        .where(eq(appArtifactScanProviderHealth.providerId, job.providerId)).limit(1);
      if (health) {
        const failures = health.consecutiveFailures + 1;
        const open = failures >= 3;
        await input.database.update(appArtifactScanProviderHealth).set({
          circuitState: open ? "open" : "closed", consecutiveFailures: failures,
          openedAt: open ? now : health.openedAt,
          openUntil: open ? new Date(now.getTime() + 5 * 60_000) : null,
          lastFailureAt: now, lastErrorCode: "provider_poll_failed", updatedAt: now
        }).where(eq(appArtifactScanProviderHealth.providerId, job.providerId));
      }
      await aggregateRun({ database: input.database, runId: job.runId, now });
    }
  }
  // Recover runs whose provider jobs reached terminal state before a Worker
  // invocation crashed between the job update and run aggregation.
  const pendingRuns = await input.database.select({ id: appArtifactScanRuns.id })
    .from(appArtifactScanRuns)
    .where(eq(appArtifactScanRuns.verdict, "pending"))
    .orderBy(asc(appArtifactScanRuns.startedAt))
    .limit(Math.min(input.batchSize ?? 5, 10));
  for (const run of pendingRuns) {
    await aggregateRun({ database: input.database, runId: run.id, now });
  }
  return polled;
}
