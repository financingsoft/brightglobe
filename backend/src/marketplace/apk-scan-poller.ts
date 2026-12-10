import { and, asc, eq, isNotNull, lte } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { appArtifactScanProviderEvidence, appArtifactScanProviderHealth, appArtifactScanProviderJobs, appArtifactScanRuns, appVersions } from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { createOpswatMetaDefenderAdapter } from "./apk-scan-providers.js";

const POLL_LEASE_MS = 90_000;

function pollRetryAt(now: Date, attempt: number): Date {
  const base = Math.min(30 * 60_000, 60_000 * 2 ** Math.min(Math.max(attempt, 0), 5));
  return new Date(now.getTime() + base + Math.floor(Math.random() * Math.max(1, Math.floor(base * 0.2))));
}

async function digest(value: string): Promise<string> {
  const bytes = await new Blob([value]).arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function pollPendingOpswatJobs(input: {
  database: Database; apiKey: string; maxFileBytes: number; now?: Date; batchSize?: number;
}) {
  const now = input.now ?? new Date();
  const adapter = createOpswatMetaDefenderAdapter({
    apiKey: input.apiKey, maxFileBytes: input.maxFileBytes,
    commercialUseApproved: true, privateProcessingApproved: true
  });
  // Claim due polls atomically. Moving nextPollAt to a short lease prevents
  // overlapping cron invocations from spending duplicate provider requests;
  // a crashed Worker becomes eligible again after the lease expires.
  const jobs = await input.database.transaction(async (tx) => {
    const due = await tx.select({
      id: appArtifactScanProviderJobs.id, providerJobId: appArtifactScanProviderJobs.providerJobId,
      attempts: appArtifactScanProviderJobs.attemptCount, runId: appArtifactScanRuns.id,
      startedAt: appArtifactScanRuns.startedAt, sha256: appArtifactScanRuns.sha256,
      expectedPackageIdentifier: appVersions.packageIdentifier
    }).from(appArtifactScanProviderJobs)
      .innerJoin(appArtifactScanRuns, eq(appArtifactScanProviderJobs.scanRunId, appArtifactScanRuns.id))
      .innerJoin(appVersions, eq(appArtifactScanRuns.appVersionId, appVersions.id))
      .where(and(
        eq(appArtifactScanProviderJobs.providerId, "opswat-metadefender"),
        eq(appArtifactScanProviderJobs.status, "pending"),
        isNotNull(appArtifactScanProviderJobs.providerJobId),
        lte(appArtifactScanProviderJobs.nextPollAt, now)
      )).orderBy(asc(appArtifactScanProviderJobs.nextPollAt)).limit(input.batchSize ?? 5)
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
    const attemptCount = job.attempts + 1;
    try {
      const result = await adapter.getStatus(job.providerJobId as string);
      let normalizedResult = result;
      let apkManifest = null as Awaited<ReturnType<NonNullable<typeof adapter.getApkManifest>>> | null;
      if (result.verdict !== "pending" && result.fileSha256 !== job.sha256) {
        normalizedResult = { ...result, verdict: "suspicious", findings: [...result.findings, "provider_report_sha256_mismatch"] };
      }
      if (normalizedResult.verdict === "clean") {
        apkManifest = await adapter.getApkManifest?.(job.sha256) ?? null;
        const findings = [...result.findings];
        if (!apkManifest) findings.push("apk_manifest_unavailable");
        else {
          if (!job.expectedPackageIdentifier || apkManifest.packageIdentifier !== job.expectedPackageIdentifier) findings.push("package_identifier_mismatch");
          if (apkManifest.debuggable === true) findings.push("debuggable_apk_build");
          findings.push("signer_fingerprint_not_verified");
        }
        normalizedResult = { ...result, verdict: "suspicious", findings };
      }
      const evidence = JSON.stringify({
        provider: normalizedResult.provider, providerJobId: normalizedResult.providerJobId, providerVerdict: result.verdict, policyVerdict: normalizedResult.verdict, coverageClass: normalizedResult.coverageClass, fileSha256: normalizedResult.fileSha256 ?? null,
        detectionCount: normalizedResult.detectionCount ?? null, engineCount: normalizedResult.engineCount ?? null,
        apkManifest, completedAt: normalizedResult.completedAt ?? null, findings: normalizedResult.findings
      });
      await input.database.transaction(async (tx) => {
        await tx.insert(appArtifactScanProviderEvidence).values({
          id: createUuidV7(now.getTime() + attemptCount), providerJobId: job.id,
          evidenceType: "poll_result", providerApiVersion: "v4",
          evidenceSha256: await digest(evidence), normalizedEvidence: JSON.parse(evidence) as Record<string, unknown>,
          callbackVerified: false, createdAt: now
        }).onConflictDoNothing();
        if (normalizedResult.verdict === "pending") {
          const exhausted = attemptCount >= 12;
          await tx.update(appArtifactScanProviderJobs).set({
            attemptCount, status: exhausted ? "manual_review" : "pending",
            verdict: exhausted ? "error" : "pending",
            nextPollAt: exhausted ? null : pollRetryAt(now, attemptCount),
            lastErrorCode: exhausted ? "provider_poll_limit_exceeded" : null, updatedAt: now
          }).where(eq(appArtifactScanProviderJobs.id, job.id));
          if (exhausted) await tx.update(appArtifactScanRuns).set({
            verdict: "error", completedAt: now, scanDurationMs: Math.max(0, now.getTime() - job.startedAt.getTime())
          }).where(eq(appArtifactScanRuns.id, job.runId));
        } else {
          const manual = normalizedResult.verdict === "suspicious" || normalizedResult.verdict === "unsupported" || normalizedResult.verdict === "error";
          await tx.update(appArtifactScanProviderJobs).set({
            attemptCount, status: manual ? "manual_review" : "completed", verdict: normalizedResult.verdict,
            nextPollAt: null, completedAt: now, updatedAt: now
          }).where(eq(appArtifactScanProviderJobs.id, job.id));
          await tx.update(appArtifactScanRuns).set({
            verdict: normalizedResult.verdict === "unsupported" || normalizedResult.verdict === "error" ? "error" : normalizedResult.verdict,
            completedAt: now, scanDurationMs: Math.max(0, now.getTime() - job.startedAt.getTime()),
            packageIdentifier: apkManifest?.packageIdentifier ?? null,
            versionName: apkManifest?.versionName ?? null,
            versionCode: apkManifest?.versionCode ?? null,
            findings: [...normalizedResult.findings]
          }).where(eq(appArtifactScanRuns.id, job.runId));
        }
      });
      await input.database.update(appArtifactScanProviderHealth).set({ circuitState: "closed", consecutiveFailures: 0, openedAt: null, openUntil: null, lastSuccessAt: now, lastErrorCode: null, updatedAt: now }).where(eq(appArtifactScanProviderHealth.providerId, "opswat-metadefender"));
      polled += 1;
    } catch {
      const exhausted = attemptCount >= 12;
      await input.database.update(appArtifactScanProviderJobs).set({
        attemptCount, status: exhausted ? "manual_review" : "pending",
        verdict: exhausted ? "error" : "pending",
        nextPollAt: exhausted ? null : pollRetryAt(now, attemptCount),
        lastErrorCode: "provider_poll_failed", updatedAt: now
      }).where(eq(appArtifactScanProviderJobs.id, job.id));
      if (exhausted) await input.database.update(appArtifactScanRuns).set({
        verdict: "error", completedAt: now, scanDurationMs: Math.max(0, now.getTime() - job.startedAt.getTime())
      }).where(eq(appArtifactScanRuns.id, job.runId));
      const [health] = await input.database.select().from(appArtifactScanProviderHealth).where(eq(appArtifactScanProviderHealth.providerId, "opswat-metadefender")).limit(1);
      if (health) {
        const failures = health.consecutiveFailures + 1;
        const open = failures >= 3;
        await input.database.update(appArtifactScanProviderHealth).set({ circuitState: open ? "open" : "closed", consecutiveFailures: failures, openedAt: open ? now : health.openedAt, openUntil: open ? new Date(now.getTime() + 5 * 60_000) : null, lastFailureAt: now, lastErrorCode: "provider_poll_failed", updatedAt: now }).where(eq(appArtifactScanProviderHealth.providerId, "opswat-metadefender"));
      }
    }
  }
  return polled;
}