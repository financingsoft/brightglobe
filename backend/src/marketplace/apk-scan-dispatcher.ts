import { and, asc, eq, gte, isNull, lte, or } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  appArtifactScanProviderEvidence, appArtifactScanProviderHealth, appArtifactScanProviderJobs, appArtifactScanRuns,
  appArtifactUploadSessions, domainOutbox, storageObjectVersions
} from "../db/marketplace-schema.js";
import { createUuidV7 } from "../identity/ids.js";
import { createOpswatMetaDefenderAdapter } from "./apk-scan-providers.js";
import { pollPendingOpswatJobs } from "./apk-scan-poller.js";

export interface ApkScanQuarantineBucket {
  head(key: string): Promise<{ size: number; etag: string } | null>;
  get(key: string, options: { range: { offset: number; length: number } }): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
}

export interface ApkScanDispatchConfiguration {
  database: Database;
  quarantine: ApkScanQuarantineBucket;
  bucketName: string;
  opswatApiKey: string;
  commercialUseApproved: boolean;
  privateProcessingApproved: boolean;
  maxFileBytes: number;
  estimatedCostMicrounits?: number;
  costCeilingMicrounits?: number;
  now?: Date;
}

const BATCH_SIZE = 5;
const LEASE_MS = 90_000;
const WORKER_SAFE_MAX_BYTES = 32 * 1024 * 1024;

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

async function updateOutbox(
  db: Database,
  eventId: string,
  values: Partial<typeof domainOutbox.$inferInsert>
) {
  await db.update(domainOutbox).set(values).where(eq(domainOutbox.eventId, eventId));
}

export async function dispatchQuarantinedApkEvents(config: ApkScanDispatchConfiguration) {
  const now = config.now ?? new Date();
  if (!config.opswatApiKey || !config.commercialUseApproved || !config.privateProcessingApproved) {
    return { claimed: 0, submitted: 0, manualReview: 0, skipped: "provider_not_approved_or_configured" as const };
  }
  if (!Number.isSafeInteger(config.estimatedCostMicrounits) || !Number.isSafeInteger(config.costCeilingMicrounits) || (config.estimatedCostMicrounits ?? -1) < 0 || (config.costCeilingMicrounits ?? -1) < 0 || (config.estimatedCostMicrounits ?? Number.MAX_SAFE_INTEGER) > (config.costCeilingMicrounits ?? -1)) return { claimed: 0, submitted: 0, manualReview: 0, skipped: "scan_cost_not_within_configured_ceiling" as const };
  const [providerHealth] = await config.database.select().from(appArtifactScanProviderHealth).where(eq(appArtifactScanProviderHealth.providerId, "opswat-metadefender")).limit(1);
  if (!providerHealth?.enabled) return { claimed: 0, submitted: 0, manualReview: 0, skipped: "provider_kill_switch_disabled" as const };
  if (providerHealth.circuitState === "half_open") return { claimed: 0, submitted: 0, manualReview: 0, skipped: "provider_circuit_probe_in_progress" as const };
  if (providerHealth.circuitState === "open" && providerHealth.openUntil && providerHealth.openUntil.getTime() > now.getTime()) return { claimed: 0, submitted: 0, manualReview: 0, skipped: "provider_circuit_open" as const };
  if (providerHealth.circuitState === "open") {
    const [probe] = await config.database.update(appArtifactScanProviderHealth).set({ circuitState: "half_open", openUntil: null, updatedAt: now }).where(and(eq(appArtifactScanProviderHealth.providerId, "opswat-metadefender"), eq(appArtifactScanProviderHealth.circuitState, "open"), lte(appArtifactScanProviderHealth.openUntil, now))).returning({ providerId: appArtifactScanProviderHealth.providerId });
    if (!probe) return { claimed: 0, submitted: 0, manualReview: 0, skipped: "provider_circuit_probe_in_progress" as const };
  }
  const maxFileBytes = Math.min(config.maxFileBytes, WORKER_SAFE_MAX_BYTES);
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1) {
    return { claimed: 0, submitted: 0, manualReview: 0, skipped: "invalid_provider_file_limit" as const };
  }

  const exhaustedEvents = await config.database.select({ eventId: domainOutbox.eventId }).from(domainOutbox).where(and(eq(domainOutbox.eventType, "artifact.upload.quarantined.v1"), isNull(domainOutbox.dispatchedAt), gte(domainOutbox.attemptCount, 12), or(isNull(domainOutbox.leaseExpiresAt), lte(domainOutbox.leaseExpiresAt, now)))).limit(BATCH_SIZE);
  for (const item of exhaustedEvents) await updateOutbox(config.database, item.eventId, { dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "scan_dispatch_retry_limit" });
  const leaseOwner = crypto.randomUUID();
  const events = await config.database.transaction(async (tx) => {
    const rows = await tx.select().from(domainOutbox).where(and(
      eq(domainOutbox.eventType, "artifact.upload.quarantined.v1"),
      isNull(domainOutbox.dispatchedAt),
      lte(domainOutbox.availableAt, now),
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
  for (const event of events) {
    const payload = event.payload;
    const uploadSessionId = typeof payload.uploadSessionId === "string" ? payload.uploadSessionId : "";
    if (!uploadSessionId) {
      await updateOutbox(config.database, event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "invalid_event_payload"
      });
      manualReview += 1;
      continue;
    }

    const [record] = await config.database.select({
      sessionId: appArtifactUploadSessions.id,
      appVersionId: appArtifactUploadSessions.appVersionId,
      objectKey: appArtifactUploadSessions.objectKey,
      fileName: appArtifactUploadSessions.originalFileName,
      expectedSizeBytes: appArtifactUploadSessions.expectedSizeBytes,
      claimedSha256: appArtifactUploadSessions.claimedSha256,
      sessionStatus: appArtifactUploadSessions.status,
      objectEtag: appArtifactUploadSessions.objectEtag,
      storageObjectVersionId: storageObjectVersions.id,
      bucketName: storageObjectVersions.bucketName,
      storageObjectKey: storageObjectVersions.objectKey,
      storageSizeBytes: storageObjectVersions.sizeBytes,
      storageEtag: storageObjectVersions.objectEtag,
      storageStatus: storageObjectVersions.status
    }).from(appArtifactUploadSessions)
      .innerJoin(storageObjectVersions, eq(appArtifactUploadSessions.storageObjectVersionId, storageObjectVersions.id))
      .where(eq(appArtifactUploadSessions.id, uploadSessionId)).limit(1);

    const objectEtag = record?.objectEtag;
    if (!record || record.sessionStatus !== "uploaded_quarantined" || record.storageStatus !== "quarantined" ||
        record.bucketName !== config.bucketName || record.objectKey !== record.storageObjectKey ||
        !objectEtag || objectEtag !== record.storageEtag) {
      await updateOutbox(config.database, event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "quarantine_metadata_mismatch"
      });
      manualReview += 1;
      continue;
    }

    const head = await config.quarantine.head(record.objectKey);
    if (!head || head.etag !== objectEtag || head.size !== record.expectedSizeBytes) {
      await updateOutbox(config.database, event.eventId, {
        availableAt: retryAt(now, event.attemptCount + 1), leaseOwner: null, leaseExpiresAt: null,
        lastErrorCode: "r2_object_version_mismatch"
      });
      continue;
    }
    if (head.size > maxFileBytes) {
      await updateOutbox(config.database, event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "requires_streaming_provider_path"
      });
      manualReview += 1;
      continue;
    }

    const object = await config.quarantine.get(record.objectKey, { range: { offset: 0, length: head.size } });
    if (!object) {
      await updateOutbox(config.database, event.eventId, {
        availableAt: new Date(now.getTime() + 5 * 60_000), leaseOwner: null, leaseExpiresAt: null,
        lastErrorCode: "r2_object_unavailable"
      });
      continue;
    }
    const bytes = await object.arrayBuffer();
    if (bytes.byteLength !== head.size) {
      await updateOutbox(config.database, event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "r2_size_verification_failed"
      });
      manualReview += 1;
      continue;
    }
    const sha256 = await sha256Hex(bytes);
    if (record.claimedSha256 && record.claimedSha256 !== sha256) {
      await updateOutbox(config.database, event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "publisher_sha256_mismatch"
      });
      manualReview += 1;
      continue;
    }

    const idempotencyKey = await sha256Hex(await new Blob([[record.sessionId, record.storageObjectVersionId, sha256, "opswat-metadefender", "policy-v1"].join(":")]).arrayBuffer());
    const runId = createUuidV7(now.getTime());
    const jobId = createUuidV7(now.getTime() + 1);
    const prepared = await config.database.transaction(async (tx) => {
      const [run] = await tx.insert(appArtifactScanRuns).values({
        id: runId, uploadSessionId: record.sessionId, appVersionId: record.appVersionId,
        quarantineStorageObjectVersionId: record.storageObjectVersionId, objectEtag,
        scannerEngine: "opswat-metadefender", scannerVersion: "mdcloud-api-v4",
        signatureDatabaseVersion: "provider-managed", sha256, verdict: "pending",
        findings: [], scanDurationMs: 0, startedAt: now, completedAt: null, createdAt: now
      }).onConflictDoNothing().returning({ id: appArtifactScanRuns.id });
      const existingRun = run ?? (await tx.select({ id: appArtifactScanRuns.id }).from(appArtifactScanRuns)
        .where(and(eq(appArtifactScanRuns.uploadSessionId, record.sessionId),
          eq(appArtifactScanRuns.objectEtag, objectEtag),
          eq(appArtifactScanRuns.scannerEngine, "opswat-metadefender"),
          eq(appArtifactScanRuns.scannerVersion, "mdcloud-api-v4"),
          eq(appArtifactScanRuns.signatureDatabaseVersion, "provider-managed"))).limit(1))[0];
      if (!existingRun) throw new Error("Unable to persist idempotent scan run.");
      const [job] = await tx.insert(appArtifactScanProviderJobs).values({
        id: jobId, scanRunId: existingRun.id, providerId: "opswat-metadefender",
        idempotencyKey, status: "submitting", verdict: "pending",
        attemptCount: 1, estimatedCostMicrounits: config.estimatedCostMicrounits ?? null,
        createdAt: now, updatedAt: now
      }).onConflictDoNothing().returning({ id: appArtifactScanProviderJobs.id });
      if (job) return { jobId: job.id, runId: existingRun.id, fresh: true };
      const [existingJob] = await tx.select({
        id: appArtifactScanProviderJobs.id, status: appArtifactScanProviderJobs.status
      }).from(appArtifactScanProviderJobs).where(eq(appArtifactScanProviderJobs.idempotencyKey, idempotencyKey)).limit(1);
      return existingJob ? { jobId: existingJob.id, runId: existingRun.id, fresh: false, status: existingJob.status } : null;
    });
    if (!prepared) throw new Error("Unable to persist provider job.");
    if (!prepared.fresh) {
      if (prepared.status === "submitting") {
        await config.database.update(appArtifactScanProviderJobs).set({
          status: "manual_review", verdict: "error", lastErrorCode: "ambiguous_prior_submission",
          updatedAt: now
        }).where(eq(appArtifactScanProviderJobs.id, prepared.jobId));
        await config.database.update(appArtifactScanRuns).set({ verdict: "suspicious" })
          .where(eq(appArtifactScanRuns.id, prepared.runId));
      }
      await updateOutbox(config.database, event.eventId, {
        dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "idempotent_provider_job_exists"
      });
      if (prepared.status === "submitting" || (prepared.status !== "pending" && prepared.status !== "completed")) manualReview += 1;
      continue;
    }

    try {
      const adapter = createOpswatMetaDefenderAdapter({
        apiKey: config.opswatApiKey, maxFileBytes, commercialUseApproved: true, privateProcessingApproved: true
      });
      const submission = await adapter.submit({ bytes, fileName: record.fileName, sha256 });
      await config.database.transaction(async (tx) => {
        await tx.update(appArtifactScanProviderJobs).set({
          providerJobId: submission.jobId, status: "pending", submittedAt: now,
          nextPollAt: new Date(now.getTime() + 2 * 60_000), updatedAt: now
        }).where(eq(appArtifactScanProviderJobs.id, prepared.jobId));
        const evidence = JSON.stringify({ provider: "opswat-metadefender", jobId: submission.jobId, sha256, submittedAt: now.toISOString() });
        await tx.insert(appArtifactScanProviderEvidence).values({
          id: createUuidV7(now.getTime() + 2), providerJobId: prepared.jobId, evidenceType: "submission",
          providerApiVersion: "v4", evidenceSha256: await sha256Hex(await new Blob([evidence]).arrayBuffer()),
          normalizedEvidence: { jobId: submission.jobId, sha256, submittedAt: now.toISOString() },
          callbackVerified: false, createdAt: now
        }).onConflictDoNothing();
        await tx.update(domainOutbox).set({
          dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: null
        }).where(eq(domainOutbox.eventId, event.eventId));
        await tx.update(appArtifactScanProviderHealth).set({ circuitState: "closed", consecutiveFailures: 0, openedAt: null, openUntil: null, lastSuccessAt: now, lastErrorCode: null, updatedAt: now }).where(eq(appArtifactScanProviderHealth.providerId, "opswat-metadefender"));
      });
      submitted += 1;
    } catch {
      await config.database.transaction(async (tx) => {
        await tx.update(appArtifactScanProviderJobs).set({
          status: "manual_review", verdict: "error", lastErrorCode: "provider_submission_ambiguous", updatedAt: now
        }).where(eq(appArtifactScanProviderJobs.id, prepared.jobId));
        await tx.update(appArtifactScanRuns).set({ verdict: "error" }).where(eq(appArtifactScanRuns.id, prepared.runId));
        await tx.update(domainOutbox).set({
          dispatchedAt: now, leaseOwner: null, leaseExpiresAt: null, lastErrorCode: "provider_submission_ambiguous"
        }).where(eq(domainOutbox.eventId, event.eventId));
        const failures = providerHealth.consecutiveFailures + 1;
        const open = failures >= 3;
        await tx.update(appArtifactScanProviderHealth).set({ circuitState: open ? "open" : "closed", consecutiveFailures: failures, openedAt: open ? now : providerHealth.openedAt, openUntil: open ? new Date(now.getTime() + 5 * 60_000) : null, lastFailureAt: now, lastErrorCode: "provider_submission_ambiguous", updatedAt: now }).where(eq(appArtifactScanProviderHealth.providerId, "opswat-metadefender"));
      });
      manualReview += 1;
    }
  }
  const polled = await pollPendingOpswatJobs({ database: config.database, apiKey: config.opswatApiKey, maxFileBytes, now, batchSize: BATCH_SIZE });
  return { claimed: events.length, submitted, polled, manualReview, skipped: null };
}
