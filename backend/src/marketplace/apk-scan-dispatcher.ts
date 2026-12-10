import { and, asc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appArtifactScanProviderEvidence, appArtifactScanProviderHealth, appArtifactScanProviderJobs, appArtifactScanRuns,
  appArtifactUploadSessions, appArtifacts, appVersions, domainOutbox, storageObjectVersions
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import {
  createOpswatMetaDefenderAdapter, createOstorlabMobileScanAdapter,
  createVirusTotalPrivateScanningAdapter, planScanProviders, SCAN_POLICIES,
  type ScanPolicyName, type ScanProvider
} from "./apk-scan-providers.js";
import { pollPendingScanProviderJobs } from "./apk-scan-poller.js";

export interface ApkScanQuarantineBucket {
  head(key: string): Promise<{ size: number; etag: string } | null>;
  get(key: string, options: { range: { offset: number; length: number } }): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
}

export interface ApkScanDispatchConfiguration {
  database: Database;
  quarantine: ApkScanQuarantineBucket;
  bucketName: string;
  opswatApiKey?: string;
  opswatCommercialUseApproved?: boolean;
  opswatPrivateProcessingApproved?: boolean;
  opswatMaxFileBytes?: number;
  opswatEstimatedCostMicrounits?: number;
  virusTotalPrivateApiKey?: string;
  virusTotalCommercialUseApproved?: boolean;
  virusTotalPrivateProcessingApproved?: boolean;
  virusTotalMaxFileBytes?: number;
  virusTotalEstimatedCostMicrounits?: number;
  ostorlabApiKey?: string;
  ostorlabCommercialUseApproved?: boolean;
  ostorlabPrivateProcessingApproved?: boolean;
  ostorlabMaxFileBytes?: number;
  ostorlabEstimatedCostMicrounits?: number;
  ostorlabScanProfile?: "Fast Scan" | "Full Scan";
  policyName?: ScanPolicyName;
  maxFileBytes?: number;
  costCeilingMicrounits?: number;
  monthlyCostCeilingMicrounits?: number;
  now?: Date;
}

const BATCH_SIZE = 5;
const LEASE_MS = 90_000;
const WORKER_SAFE_MAX_BYTES = 32 * 1024 * 1024;
const POLICY_VERSION = "policy-v1";
const REGISTRY_VERSION = "provider-registry-v1";

function retryAt(now: Date, attempt: number): Date {
  const base = Math.min(30 * 60_000, 60_000 * 2 ** Math.min(Math.max(attempt, 0), 5));
  const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(base * 0.2)));
  return new Date(now.getTime() + base + jitter);
}

function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  return crypto.subtle.digest("SHA-256", bytes).then((digest) =>
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
  );
}

async function digestText(value: string): Promise<string> {
  return sha256Hex(await new Blob([value]).arrayBuffer());
}

function createConfiguredProviders(config: ApkScanDispatchConfiguration): ScanProvider[] {
  const providers: ScanProvider[] = [];
  if (config.opswatApiKey?.trim() && config.opswatCommercialUseApproved && config.opswatPrivateProcessingApproved) {
    providers.push(createOpswatMetaDefenderAdapter({
      apiKey: config.opswatApiKey, maxFileBytes: config.opswatMaxFileBytes ?? config.maxFileBytes ?? WORKER_SAFE_MAX_BYTES,
      estimatedCostMicrounits: config.opswatEstimatedCostMicrounits,
      commercialUseApproved: true, privateProcessingApproved: true
    }));
  }
  if (config.virusTotalPrivateApiKey?.trim() && config.virusTotalCommercialUseApproved && config.virusTotalPrivateProcessingApproved) {
    providers.push(createVirusTotalPrivateScanningAdapter({
      apiKey: config.virusTotalPrivateApiKey,
      maxFileBytes: config.virusTotalMaxFileBytes ?? WORKER_SAFE_MAX_BYTES,
      estimatedCostMicrounits: config.virusTotalEstimatedCostMicrounits,
      commercialUseApproved: true, privateProcessingApproved: true
    }));
  }
  if (config.ostorlabApiKey?.trim() && config.ostorlabCommercialUseApproved && config.ostorlabPrivateProcessingApproved) {
    providers.push(createOstorlabMobileScanAdapter({
      apiKey: config.ostorlabApiKey,
      maxFileBytes: config.ostorlabMaxFileBytes ?? WORKER_SAFE_MAX_BYTES,
      scanProfile: config.ostorlabScanProfile ?? "Fast Scan",
      estimatedCostMicrounits: config.ostorlabEstimatedCostMicrounits,
      commercialUseApproved: true, privateProcessingApproved: true
    }));
  }
  return providers;
}

export async function dispatchQuarantinedApkEvents(config: ApkScanDispatchConfiguration) {
  const now = config.now ?? new Date();
  const policyName = config.policyName ?? "standard";
  const policy = SCAN_POLICIES[policyName];
  const costCeiling = config.costCeilingMicrounits;
  const monthlyCostCeiling = config.monthlyCostCeilingMicrounits;
  if (!Number.isSafeInteger(costCeiling) || (costCeiling ?? -1) < 0) {
    return { claimed: 0, submitted: 0, polled: 0, manualReview: 0, skipped: "scan_cost_ceiling_missing_or_invalid" as const };
  }
  if (monthlyCostCeiling === undefined || !Number.isSafeInteger(monthlyCostCeiling) || monthlyCostCeiling <= 0) {
    return { claimed: 0, submitted: 0, polled: 0, manualReview: 0, skipped: "scan_monthly_budget_missing_or_invalid" as const };
  }
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const maxFileBytes = Math.min(config.maxFileBytes ?? WORKER_SAFE_MAX_BYTES, WORKER_SAFE_MAX_BYTES);
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1) {
    return { claimed: 0, submitted: 0, polled: 0, manualReview: 0, skipped: "invalid_worker_file_limit" as const };
  }

  const configuredProviders = createConfiguredProviders(config);
  const providerHealth = await config.database.select().from(appArtifactScanProviderHealth);
  const healthById = new Map(providerHealth.map((row) => [row.providerId, row]));
  const eligibleProviders: ScanProvider[] = [];
  for (const provider of configuredProviders) {
    const health = healthById.get(provider.capabilities.id);
    if (!health?.enabled) continue;
    if (health.circuitState === "open" && health.openUntil && health.openUntil.getTime() > now.getTime()) continue;
    if (health.circuitState === "open") {
      await config.database.update(appArtifactScanProviderHealth).set({
        circuitState: "closed", openUntil: null, updatedAt: now
      }).where(and(eq(appArtifactScanProviderHealth.providerId, provider.capabilities.id),
        eq(appArtifactScanProviderHealth.circuitState, "open"), lte(appArtifactScanProviderHealth.openUntil, now)));
    }
    eligibleProviders.push(provider);
  }

  const exhaustedEvents = await config.database.select({ eventId: domainOutbox.eventId }).from(domainOutbox).where(and(
    eq(domainOutbox.eventType, "artifact.upload.quarantined.v1"), isNull(domainOutbox.dispatchedAt),
    gte(domainOutbox.attemptCount, 12), or(isNull(domainOutbox.leaseExpiresAt), lte(domainOutbox.leaseExpiresAt, now))
  )).limit(BATCH_SIZE);
  for (const item of exhaustedEvents) {
    await config.database.update(domainOutbox).set({
      dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "scan_dispatch_retry_limit"
    }).where(eq(domainOutbox.eventId, item.eventId));
  }

  const leaseOwner = crypto.randomUUID();
  const events = await config.database.transaction(async (tx) => {
    const rows = await tx.select().from(domainOutbox).where(and(
      eq(domainOutbox.eventType, "artifact.upload.quarantined.v1"),
      isNull(domainOutbox.dispatchedAt), lte(domainOutbox.availableAt, now),
      or(isNull(domainOutbox.leaseExpiresAt), lte(domainOutbox.leaseExpiresAt, now))
    )).orderBy(asc(domainOutbox.createdAt)).limit(BATCH_SIZE).for("update", { skipLocked: true });
    for (const row of rows) {
      await tx.update(domainOutbox).set({
        leaseOwner, leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
        attemptCount: row.attemptCount + 1
      }).where(eq(domainOutbox.eventId, row.eventId));
    }
    return rows;
  });

  let submitted = 0;
  let manualReview = 0;
  const updateClaimedOutbox = (eventId: string, values: Partial<typeof domainOutbox.$inferInsert>) =>
    config.database.update(domainOutbox).set(values).where(and(eq(domainOutbox.eventId, eventId), eq(domainOutbox.leaseOwner, leaseOwner)));

  for (const event of events) {
    const payload = event.payload;
    const uploadSessionId = typeof payload.uploadSessionId === "string" ? payload.uploadSessionId : "";
    if (!uploadSessionId) {
      await updateClaimedOutbox(event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "invalid_event_payload"
      });
      manualReview += 1;
      continue;
    }
    const [record] = await config.database.select({
      sessionId: appArtifactUploadSessions.id, appVersionId: appArtifactUploadSessions.appVersionId,
      packageIdentifier: appVersions.packageIdentifier,
      objectKey: appArtifactUploadSessions.objectKey, fileName: appArtifactUploadSessions.originalFileName,
      expectedSizeBytes: appArtifactUploadSessions.expectedSizeBytes, claimedSha256: appArtifactUploadSessions.claimedSha256,
      sessionStatus: appArtifactUploadSessions.status, objectEtag: appArtifactUploadSessions.objectEtag,
      storageObjectVersionId: storageObjectVersions.id, bucketName: storageObjectVersions.bucketName,
      storageObjectKey: storageObjectVersions.objectKey, storageSizeBytes: storageObjectVersions.sizeBytes,
      storageEtag: storageObjectVersions.objectEtag, storageStatus: storageObjectVersions.status
    }).from(appArtifactUploadSessions)
      .innerJoin(appVersions, eq(appArtifactUploadSessions.appVersionId, appVersions.id))
      .innerJoin(storageObjectVersions, eq(appArtifactUploadSessions.storageObjectVersionId, storageObjectVersions.id))
      .where(eq(appArtifactUploadSessions.id, uploadSessionId)).limit(1);

    const objectEtag = record?.objectEtag;
    if (!record || record.sessionStatus !== "uploaded_quarantined" || record.storageStatus !== "quarantined" ||
        record.bucketName !== config.bucketName || record.objectKey !== record.storageObjectKey ||
        !objectEtag || objectEtag !== record.storageEtag) {
      await updateClaimedOutbox(event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "quarantine_metadata_mismatch"
      });
      manualReview += 1;
      continue;
    }
    const head = await config.quarantine.head(record.objectKey);
    if (!head || head.etag !== objectEtag || head.size !== record.expectedSizeBytes) {
      await updateClaimedOutbox(event.eventId, {
        availableAt: retryAt(now, event.attemptCount + 1), leaseOwner: null, leaseExpiresAt: null,
        lastErrorCode: "r2_object_version_mismatch"
      });
      continue;
    }
    if (head.size > maxFileBytes) {
      await updateClaimedOutbox(event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "requires_streaming_provider_path"
      });
      manualReview += 1;
      continue;
    }
    const object = await config.quarantine.get(record.objectKey, { range: { offset: 0, length: head.size } });
    if (!object) {
      await updateClaimedOutbox(event.eventId, {
        availableAt: new Date(now.getTime() + 5 * 60_000), leaseOwner: null, leaseExpiresAt: null,
        lastErrorCode: "r2_object_unavailable"
      });
      continue;
    }
    const bytes = await object.arrayBuffer();
    if (bytes.byteLength !== head.size) {
      await updateClaimedOutbox(event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "r2_size_verification_failed"
      });
      manualReview += 1;
      continue;
    }
    const sha256 = await sha256Hex(bytes);
    if (record.claimedSha256 && record.claimedSha256 !== sha256) {
      await updateClaimedOutbox(event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "publisher_sha256_mismatch"
      });
      manualReview += 1;
      continue;
    }

    const plan = planScanProviders(
      eligibleProviders.map((provider) => provider.capabilities), policy, head.size, costCeiling
    );
    const artifactId = createUuidV7(now.getTime());
    await config.database.insert(appArtifacts).values({
      id: artifactId, appVersionId: record.appVersionId, artifactFormat: "apk",
      storageObjectVersionId: record.storageObjectVersionId, sha256, sizeBytes: head.size,
      detectedMime: "application/vnd.android.package-archive",
      packageIdentifier: record.packageIdentifier, signerFingerprint: null,
      provenance: { uploadSessionId: record.sessionId, objectEtag, scanPolicyVersion: POLICY_VERSION },
      scanStatus: "pending", approvalStatus: "pending", createdAt: now
    }).onConflictDoNothing();
    const runId = createUuidV7(now.getTime());
    const [insertedRun] = await config.database.insert(appArtifactScanRuns).values({
      id: runId, uploadSessionId: record.sessionId, appVersionId: record.appVersionId,
      quarantineStorageObjectVersionId: record.storageObjectVersionId, objectEtag,
      scannerEngine: "globe-play-policy", scannerVersion: POLICY_VERSION,
      signatureDatabaseVersion: REGISTRY_VERSION, sha256,
      verdict: plan.satisfied ? "pending" : "suspicious",
      findings: plan.satisfied ? [] : [
        "policy=" + policyName, "policy_selection_unsatisfied=" + plan.reason,
        "eligible_providers=" + eligibleProviders.map((provider) => provider.capabilities.id).join(",")
      ],
      scanDurationMs: 0, startedAt: now, completedAt: plan.satisfied ? null : now, createdAt: now
    }).onConflictDoNothing().returning({ id: appArtifactScanRuns.id });
    const [run] = insertedRun
      ? [insertedRun]
      : await config.database.select({ id: appArtifactScanRuns.id }).from(appArtifactScanRuns).where(and(
          eq(appArtifactScanRuns.uploadSessionId, record.sessionId), eq(appArtifactScanRuns.objectEtag, objectEtag),
          eq(appArtifactScanRuns.scannerEngine, "globe-play-policy"), eq(appArtifactScanRuns.scannerVersion, POLICY_VERSION),
          eq(appArtifactScanRuns.signatureDatabaseVersion, REGISTRY_VERSION)
        )).limit(1);
    if (!run) throw new Error("Unable to persist idempotent APK scan policy run.");

    if (!plan.satisfied) {
      await config.database.update(appArtifacts).set({ scanStatus: "suspicious" }).where(and(
        eq(appArtifacts.storageObjectVersionId, record.storageObjectVersionId), eq(appArtifacts.sha256, sha256)
      ));
      await updateClaimedOutbox(event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "scan_policy_unsatisfied:" + plan.reason
      });
      manualReview += 1;
      continue;
    }

    const plannedJobs = await Promise.all(plan.selected.map(async (capability, index) => {
      const provider = eligibleProviders.find((item) => item.capabilities.id === capability.id);
      if (!provider) throw new Error("Selected provider is not present in the approved registry.");
      const idempotencyKey = await digestText([
        record.sessionId, record.storageObjectVersionId, sha256, provider.capabilities.id, policyName, POLICY_VERSION
      ].join(":"));
      const jobId = createUuidV7(now.getTime() + submitted + index + 1);
      const metadata: Record<string, unknown> = {
        policyName, policyVersion: POLICY_VERSION, providerCapabilities: provider.capabilities.capabilities,
        requiredCapabilities: policy.requiredCapabilities, minimumIndependentProviders: policy.minimumIndependentProviders,
        estimatedCostMicrounits: provider.capabilities.estimatedCostMicrounits ?? null
      };
      return { provider, idempotencyKey, jobId, metadata };
    }));

    const reservation = await config.database.transaction(async (tx) => {
      // Serialize monthly budget checks and durable job reservations across
      // overlapping scheduled invocations. The lock is released only after
      // all selected provider-job estimates have been inserted.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(7012026, 9)`);
      const [spendRow] = await tx.select({
        estimatedSpend: sql<number>`COALESCE(SUM(estimated_cost_microunits), 0)`
      }).from(appArtifactScanProviderJobs).where(gte(appArtifactScanProviderJobs.createdAt, monthStart));
      const currentSpend = Number(spendRow?.estimatedSpend ?? 0);
      if (!Number.isSafeInteger(currentSpend) || currentSpend < 0) {
        return { budgetExceeded: true, jobs: [] as Array<{
          provider: ScanProvider; idempotencyKey: string; jobId: string;
          metadata: Record<string, unknown>; fresh: boolean; status?: string; providerJobId?: string | null;
        }> };
      }
      const resolved: Array<{
        provider: ScanProvider; idempotencyKey: string; jobId: string;
        metadata: Record<string, unknown>; fresh: boolean; status?: string; providerJobId?: string | null;
      }> = [];
      let additionalSpend = 0;
      for (const item of plannedJobs) {
        const [existing] = await tx.select({
          id: appArtifactScanProviderJobs.id, status: appArtifactScanProviderJobs.status,
          providerJobId: appArtifactScanProviderJobs.providerJobId
        }).from(appArtifactScanProviderJobs)
          .where(eq(appArtifactScanProviderJobs.idempotencyKey, item.idempotencyKey)).limit(1);
        if (existing) {
          resolved.push({
            ...item, jobId: existing.id, fresh: false,
            status: existing.status, providerJobId: existing.providerJobId
          });
        } else {
          additionalSpend += item.provider.capabilities.estimatedCostMicrounits ?? 0;
          resolved.push({ ...item, fresh: true });
        }
      }
      if (additionalSpend > 0 && currentSpend + additionalSpend > monthlyCostCeiling) {
        return { budgetExceeded: true, jobs: [] as typeof resolved };
      }
      for (const item of resolved.filter((entry) => entry.fresh)) {
        const [inserted] = await tx.insert(appArtifactScanProviderJobs).values({
          id: item.jobId, scanRunId: run.id, providerId: item.provider.capabilities.id,
          idempotencyKey: item.idempotencyKey, status: "submitting", verdict: "pending",
          attemptCount: 1, estimatedCostMicrounits: item.provider.capabilities.estimatedCostMicrounits ?? null,
          evidence: item.metadata, createdAt: now, updatedAt: now
        }).onConflictDoNothing().returning({ id: appArtifactScanProviderJobs.id });
        if (!inserted) {
          const [existing] = await tx.select({
            id: appArtifactScanProviderJobs.id, status: appArtifactScanProviderJobs.status,
            providerJobId: appArtifactScanProviderJobs.providerJobId
          }).from(appArtifactScanProviderJobs)
            .where(eq(appArtifactScanProviderJobs.idempotencyKey, item.idempotencyKey)).limit(1);
          if (!existing) throw new Error("Unable to reserve idempotent provider job.");
          item.jobId = existing.id;
          item.fresh = false;
          item.status = existing.status;
          item.providerJobId = existing.providerJobId;
        }
      }
      return { budgetExceeded: false, jobs: resolved };
    });

    if (reservation.budgetExceeded) {
      await config.database.update(appArtifactScanRuns).set({
        verdict: "suspicious", completedAt: now, findings: ["monthly_scan_budget_exceeded_manual_review"]
      }).where(eq(appArtifactScanRuns.id, run.id));
      await config.database.update(appArtifacts).set({ scanStatus: "suspicious" }).where(and(
        eq(appArtifacts.storageObjectVersionId, record.storageObjectVersionId), eq(appArtifacts.sha256, sha256)
      ));
      await updateClaimedOutbox(event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "monthly_scan_budget_exceeded"
      });
      manualReview += 1;
      continue;
    }

    let runSubmissionFailed = false;
    for (const item of reservation.jobs) {
      if (!item.fresh) {
        if (item.status === "pending" && item.providerJobId) continue;
        if (item.status === "completed" && item.providerJobId) continue;
        await config.database.update(appArtifactScanProviderJobs).set({
          status: "manual_review", verdict: "error",
          lastErrorCode: "ambiguous_prior_provider_submission", updatedAt: now
        }).where(eq(appArtifactScanProviderJobs.id, item.jobId));
        runSubmissionFailed = true;
        continue;
      }
      try {
        const submission = await item.provider.submit({ bytes, fileName: record.fileName, sha256 });
        await config.database.transaction(async (tx) => {
          await tx.update(appArtifactScanProviderJobs).set({
            providerJobId: submission.jobId, status: "pending", submittedAt: now,
            nextPollAt: new Date(now.getTime() + 2 * 60_000), updatedAt: now
          }).where(eq(appArtifactScanProviderJobs.id, item.jobId));
          const evidenceText = JSON.stringify({
            provider: item.provider.capabilities.id, providerJobId: submission.jobId, sha256,
            capability: item.provider.capabilities.capabilities, submittedAt: now.toISOString(), ...item.metadata
          });
          await tx.insert(appArtifactScanProviderEvidence).values({
            id: createUuidV7(now.getTime() + submitted + 2), providerJobId: item.jobId,
            evidenceType: "submission", providerApiVersion: "provider-api",
            evidenceSha256: await digestText(evidenceText),
            normalizedEvidence: JSON.parse(evidenceText) as Record<string, unknown>,
            callbackVerified: false, createdAt: now
          }).onConflictDoNothing();
          await tx.update(appArtifactScanProviderHealth).set({
            circuitState: "closed", consecutiveFailures: 0, openedAt: null, openUntil: null,
            lastSuccessAt: now, lastErrorCode: null, updatedAt: now
          }).where(eq(appArtifactScanProviderHealth.providerId, item.provider.capabilities.id));
        });
        submitted += 1;
      } catch {
        const errorEvidence = JSON.stringify({
          provider: item.provider.capabilities.id, artifactSha256: sha256,
          errorCode: "provider_submission_ambiguous", occurredAt: now.toISOString()
        });
        await config.database.insert(appArtifactScanProviderEvidence).values({
          id: createUuidV7(now.getTime() + submitted + 3), providerJobId: item.jobId,
          evidenceType: "provider_error", providerApiVersion: "provider-api",
          evidenceSha256: await digestText(errorEvidence),
          normalizedEvidence: JSON.parse(errorEvidence) as Record<string, unknown>,
          callbackVerified: false, createdAt: now
        }).onConflictDoNothing();
        await config.database.update(appArtifactScanProviderJobs).set({
          status: "manual_review", verdict: "error", lastErrorCode: "provider_submission_ambiguous", updatedAt: now
        }).where(eq(appArtifactScanProviderJobs.id, item.jobId));
        const [health] = await config.database.select().from(appArtifactScanProviderHealth)
          .where(eq(appArtifactScanProviderHealth.providerId, item.provider.capabilities.id)).limit(1);
        if (health) {
          const failures = health.consecutiveFailures + 1;
          const open = failures >= 3;
          await config.database.update(appArtifactScanProviderHealth).set({
            circuitState: open ? "open" : "closed", consecutiveFailures: failures,
            openedAt: open ? now : health.openedAt,
            openUntil: open ? new Date(now.getTime() + 5 * 60_000) : null,
            lastFailureAt: now, lastErrorCode: "provider_submission_ambiguous", updatedAt: now
          }).where(eq(appArtifactScanProviderHealth.providerId, item.provider.capabilities.id));
        }
        runSubmissionFailed = true;
      }
    }
    if (runSubmissionFailed) {
      await config.database.update(appArtifactScanRuns).set({
        verdict: "suspicious", completedAt: now, findings: ["provider_submission_incomplete_manual_review"]
      }).where(eq(appArtifactScanRuns.id, run.id));
      manualReview += 1;
    }
    await updateClaimedOutbox(event.eventId, {
      dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null,
      lastErrorCode: runSubmissionFailed ? "provider_submission_incomplete_manual_review" : null
    });
  }

  const polled = await pollPendingScanProviderJobs({
    database: config.database, providers: eligibleProviders, now, batchSize: BATCH_SIZE
  });
  return {
    claimed: events.length, submitted, polled, manualReview,
    skipped: eligibleProviders.length === 0 ? "no_operator_enabled_approved_provider" as const : null
  };
}
