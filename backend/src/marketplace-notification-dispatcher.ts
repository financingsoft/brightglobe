import { and, asc, desc, eq, inArray, lte, or } from "drizzle-orm";
import type { Database } from "./db/client.js";
import {
  marketplaceNotificationDeliveries,
  marketplaceNotifications
} from "./db/marketplace-schema.js";
import { providerIdentities, user } from "./db/schema.js";
import {
  MarketplaceNotificationProviderError,
  type MarketplaceNotificationEmailItem
} from "./marketplace-notification-email.js";

interface NotificationEmailSender {
  send(input: {
    recipientEmail: string;
    classification: "mandatory" | "optional";
    notifications: MarketplaceNotificationEmailItem[];
    idempotencyKey: string;
  }): Promise<string | null>;
}

const BATCH_SIZE = 10;
const MAX_DIGEST_ITEMS = 20;
const LEASE_MS = 120_000;
const MAX_ATTEMPTS = 8;

export function marketplaceNotificationRetryAt(now: Date, attempt: number): Date {
  const delay = Math.min(60 * 60_000, 60_000 * 2 ** Math.min(Math.max(attempt - 1, 0), 6));
  return new Date(now.getTime() + delay);
}

async function digestIdempotencyKey(rows: Array<{ deliveryId: string }>, recipientCanonicalUserId: string) {
  const stableIds = rows.map((row) => row.deliveryId).sort().join("|");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableIds));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return "bg-notification:" + recipientCanonicalUserId + ":" + hex;
}

function providerErrorCode(error: unknown): string {
  if (error instanceof MarketplaceNotificationProviderError) {
    return error.status === null ? "provider_network_error" : "provider_http_" + error.status;
  }
  return "provider_unexpected_error";
}

export function isPermanentMarketplaceNotificationFailure(error: unknown): boolean {
  return error instanceof MarketplaceNotificationProviderError &&
    error.status !== null && error.status >= 400 && error.status < 500 && error.status !== 429;
}

export async function dispatchMarketplaceNotificationEmails(db: Database, input: {
  sender: NotificationEmailSender;
  now?: Date;
  batchSize?: number;
}) {
  const now = input.now ?? new Date();
  const batchSize = Math.max(1, Math.min(input.batchSize ?? BATCH_SIZE, 25));
  const leaseOwner = crypto.randomUUID();
  const candidates = await db.select({ id: marketplaceNotificationDeliveries.id })
    .from(marketplaceNotificationDeliveries)
    .where(and(
      lte(marketplaceNotificationDeliveries.nextAttemptAt, now),
      or(
        eq(marketplaceNotificationDeliveries.status, "pending"),
        and(
          eq(marketplaceNotificationDeliveries.status, "processing"),
          lte(marketplaceNotificationDeliveries.leaseExpiresAt, now)
        )
      )
    ))
    .orderBy(asc(marketplaceNotificationDeliveries.nextAttemptAt), asc(marketplaceNotificationDeliveries.createdAt), asc(marketplaceNotificationDeliveries.id))
    .limit(batchSize);
  if (!candidates.length) return { claimed: 0, submitted: 0, retried: 0, deadLettered: 0, skipped: 0 };

  const candidateIds = candidates.map((row) => row.id);
  const claimed = await db.update(marketplaceNotificationDeliveries).set({
    status: "processing",
    leaseOwner,
    leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
    updatedAt: now
  }).where(and(
    inArray(marketplaceNotificationDeliveries.id, candidateIds),
    lte(marketplaceNotificationDeliveries.nextAttemptAt, now),
    or(
      eq(marketplaceNotificationDeliveries.status, "pending"),
      and(
        eq(marketplaceNotificationDeliveries.status, "processing"),
        lte(marketplaceNotificationDeliveries.leaseExpiresAt, now)
      )
    )
  )).returning({ id: marketplaceNotificationDeliveries.id });
  if (!claimed.length) return { claimed: 0, submitted: 0, retried: 0, deadLettered: 0, skipped: 0 };

  const rows = await db.select({
    deliveryId: marketplaceNotificationDeliveries.id,
    attemptCount: marketplaceNotificationDeliveries.attemptCount,
    frequency: marketplaceNotificationDeliveries.frequency,
    notificationId: marketplaceNotifications.id,
    recipientCanonicalUserId: marketplaceNotifications.recipientCanonicalUserId,
    classification: marketplaceNotifications.classification,
    title: marketplaceNotifications.title,
    body: marketplaceNotifications.body,
    targetPath: marketplaceNotifications.targetPath,
    createdAt: marketplaceNotifications.createdAt,
    nextAttemptAt: marketplaceNotificationDeliveries.nextAttemptAt,
    email: user.email,
    emailVerified: user.emailVerified
  }).from(marketplaceNotificationDeliveries)
    .innerJoin(marketplaceNotifications, eq(marketplaceNotifications.id, marketplaceNotificationDeliveries.notificationId))
    .innerJoin(providerIdentities, and(
      eq(providerIdentities.canonicalUserId, marketplaceNotifications.recipientCanonicalUserId),
      eq(providerIdentities.provider, "better_auth_email"),
      eq(user.emailVerified, true)
    ))
    .innerJoin(user, eq(user.id, providerIdentities.providerSubject))
    .where(and(
      inArray(marketplaceNotificationDeliveries.id, claimed.map((row) => row.id)),
      eq(marketplaceNotificationDeliveries.status, "processing"),
      eq(marketplaceNotificationDeliveries.leaseOwner, leaseOwner)
    )).orderBy(desc(providerIdentities.verifiedAt), desc(providerIdentities.createdAt));

  const uniqueRows = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!uniqueRows.has(row.deliveryId)) uniqueRows.set(row.deliveryId, row);
  const deliveryRows = Array.from(uniqueRows.values());
  const foundIds = new Set(deliveryRows.map((row) => row.deliveryId));
  const missingIds = claimed.map((row) => row.id).filter((id) => !foundIds.has(id));
  if (missingIds.length) {
    await db.update(marketplaceNotificationDeliveries).set({
      status: "skipped",
      leaseOwner: null,
      leaseExpiresAt: null,
      lastErrorCode: "recipient_identity_missing",
      updatedAt: now
    }).where(and(
      inArray(marketplaceNotificationDeliveries.id, missingIds),
      eq(marketplaceNotificationDeliveries.leaseOwner, leaseOwner)
    ));
  }

  const groups = new Map<string, typeof rows>();
  for (const row of deliveryRows) {
    const bucket = row.frequency === "immediate" ? row.deliveryId : row.nextAttemptAt.toISOString();
    const key = [row.recipientCanonicalUserId, row.classification, row.frequency, bucket].join(":");
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  let submitted = 0;
  let retried = 0;
  let deadLettered = 0;
  let skipped = missingIds.length;

  const tasks: Array<() => Promise<void>> = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.deliveryId.localeCompare(b.deliveryId));
    for (let offset = 0; offset < group.length; offset += MAX_DIGEST_ITEMS) {
      const chunk = group.slice(offset, offset + MAX_DIGEST_ITEMS);
      tasks.push(async () => {
        const first = chunk[0];
        if (!first) return;
        if (!first.emailVerified) {
          await db.update(marketplaceNotificationDeliveries).set({
            status: "skipped", leaseOwner: null, leaseExpiresAt: null,
            lastErrorCode: "recipient_email_unverified", updatedAt: now
          }).where(and(inArray(marketplaceNotificationDeliveries.id, chunk.map((row) => row.deliveryId)),
            eq(marketplaceNotificationDeliveries.leaseOwner, leaseOwner)));
          skipped += chunk.length;
          return;
        }
        try {
          const providerMessageId = await input.sender.send({
            recipientEmail: first.email,
            classification: first.classification as "mandatory" | "optional",
            notifications: chunk.map((row) => ({
              title: row.title,
              body: row.body,
              targetPath: row.targetPath
            })),
            idempotencyKey: await digestIdempotencyKey(chunk, first.recipientCanonicalUserId)
          });
          await db.update(marketplaceNotificationDeliveries).set({
            status: "submitted",
            leaseOwner: null,
            leaseExpiresAt: null,
            providerMessageId,
            submittedAt: now,
            lastErrorCode: null,
            updatedAt: now
          }).where(and(inArray(marketplaceNotificationDeliveries.id, chunk.map((row) => row.deliveryId)),
            eq(marketplaceNotificationDeliveries.leaseOwner, leaseOwner)));
          submitted += chunk.length;
        } catch (error) {
          const errorCode = providerErrorCode(error);
          const attempts = Math.max(...chunk.map((row) => row.attemptCount)) + 1;
          const permanent = isPermanentMarketplaceNotificationFailure(error);
          const exhausted = permanent || attempts >= MAX_ATTEMPTS;
          const nextAttemptAt = marketplaceNotificationRetryAt(now, attempts);
          for (const row of chunk) {
            await db.update(marketplaceNotificationDeliveries).set({
              status: exhausted ? "dead_letter" : "pending",
              attemptCount: row.attemptCount + 1,
              nextAttemptAt,
              leaseOwner: null,
              leaseExpiresAt: null,
              lastErrorCode: errorCode,
              updatedAt: now
            }).where(and(
              eq(marketplaceNotificationDeliveries.id, row.deliveryId),
              eq(marketplaceNotificationDeliveries.leaseOwner, leaseOwner)
            ));
            if (exhausted) deadLettered += 1;
            else retried += 1;
          }
        }
      });
    }
  }

  for (let index = 0; index < tasks.length; index += 2) {
    await Promise.all(tasks.slice(index, index + 2).map((task) => task()));
  }

  return { claimed: claimed.length, submitted, retried, deadLettered, skipped };
}
