import { and, count, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import type { Database } from "./db/client.js";
import {
  marketplaceNotificationDeliveries,
  marketplaceNotificationPreferences,
  marketplaceNotifications
} from "./db/marketplace-schema.js";
import { providerIdentities, user } from "./db/schema.js";
import { createUuidV7 } from "./identity/ids.js";

type MarketplaceTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type NotificationCategory = "security" | "account" | "app_update" | "review" | "policy" | "support";
export type NotificationClassification = "mandatory" | "optional";
export type NotificationEmailFrequency = "immediate" | "daily" | "weekly";

export interface CreateMarketplaceNotificationInput {
  recipientCanonicalUserId: string;
  eventType: string;
  category: NotificationCategory;
  classification: NotificationClassification;
  title: string;
  body: string;
  targetPath?: string | null;
  idempotencyKey: string;
  now?: Date;
}

export function nextNotificationEmailAt(now: Date, frequency: NotificationEmailFrequency): Date {
  if (frequency === "immediate") return now;
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (frequency === "daily") {
    next.setUTCDate(next.getUTCDate() + 1);
    return next;
  }
  const daysUntilMonday = ((8 - now.getUTCDay()) % 7) || 7;
  next.setUTCDate(next.getUTCDate() + daysUntilMonday);
  return next;
}

function validTargetPath(value: string | null | undefined): boolean {
  return value == null || (
    value.startsWith("/") && !value.startsWith("//") &&
    !value.includes("..") && !value.includes("#") && !value.includes("\\")
  );
}

export async function createMarketplaceNotificationInTransaction(
  tx: MarketplaceTransaction,
  input: CreateMarketplaceNotificationInput
): Promise<{ id: string; replayed: boolean }> {
  const title = input.title.trim();
  const body = input.body.trim();
  if (!/^[a-z][a-z0-9_.-]{1,63}$/.test(input.eventType) ||
      !/^[A-Za-z0-9._:-]{16,160}$/.test(input.idempotencyKey) ||
      title.length < 1 || title.length > 180 || body.length < 1 || body.length > 1000 ||
      (input.targetPath != null && input.targetPath.length > 500) || !validTargetPath(input.targetPath) ||
      (["security", "account", "policy"].includes(input.category) && input.classification !== "mandatory")) {
    throw new TypeError("Marketplace notification input is invalid.");
  }

  const now = input.now ?? new Date();
  const notificationId = createUuidV7(now.getTime());
  const [inserted] = await tx.insert(marketplaceNotifications).values({
    id: notificationId,
    recipientCanonicalUserId: input.recipientCanonicalUserId,
    eventType: input.eventType,
    category: input.category,
    classification: input.classification,
    title,
    body,
    targetPath: input.targetPath ?? null,
    idempotencyKey: input.idempotencyKey,
    createdAt: now
  }).onConflictDoNothing({ target: marketplaceNotifications.idempotencyKey })
    .returning({ id: marketplaceNotifications.id });
  if (!inserted) {
    const [existing] = await tx.select({
      id: marketplaceNotifications.id,
      recipientCanonicalUserId: marketplaceNotifications.recipientCanonicalUserId,
      eventType: marketplaceNotifications.eventType,
      category: marketplaceNotifications.category,
      classification: marketplaceNotifications.classification,
      title: marketplaceNotifications.title,
      body: marketplaceNotifications.body,
      targetPath: marketplaceNotifications.targetPath
    }).from(marketplaceNotifications)
      .where(eq(marketplaceNotifications.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (!existing) throw new Error("Notification idempotency conflict could not be reconciled.");
    if (existing.recipientCanonicalUserId !== input.recipientCanonicalUserId ||
        existing.eventType !== input.eventType || existing.category !== input.category ||
        existing.classification !== input.classification || existing.title !== title ||
        existing.body !== body || existing.targetPath !== (input.targetPath ?? null)) {
      throw new TypeError("Notification idempotency key was reused for a different event.");
    }
    return { id: existing.id, replayed: true };
  }

  const [preference] = await tx.select().from(marketplaceNotificationPreferences)
    .where(eq(marketplaceNotificationPreferences.canonicalUserId, input.recipientCanonicalUserId))
    .limit(1);
  const frequency: NotificationEmailFrequency = input.classification === "mandatory"
    ? "immediate"
    : (preference?.emailFrequency ?? "immediate") as NotificationEmailFrequency;
  const shouldCreateEmailDelivery = input.classification === "mandatory" || preference?.emailOptionalEnabled === true;

  if (shouldCreateEmailDelivery) {
    const [identity] = await tx.select({
      email: user.email,
      emailVerified: user.emailVerified
    }).from(providerIdentities)
      .innerJoin(user, eq(user.id, providerIdentities.providerSubject))
      .where(and(
        eq(providerIdentities.canonicalUserId, input.recipientCanonicalUserId),
        eq(providerIdentities.provider, "better_auth_email"),
        eq(user.emailVerified, true)
      )).orderBy(desc(providerIdentities.verifiedAt), desc(providerIdentities.createdAt)).limit(1);
    const verified = identity?.emailVerified === true;
    await tx.insert(marketplaceNotificationDeliveries).values({
      id: createUuidV7(now.getTime() + 1),
      notificationId,
      channel: "email",
      frequency,
      status: verified ? "pending" : "skipped",
      attemptCount: 0,
      nextAttemptAt: nextNotificationEmailAt(now, frequency),
      leaseOwner: null,
      leaseExpiresAt: null,
      idempotencyKey: "notification:" + notificationId + ":email",
      lastErrorCode: verified ? null : "recipient_email_unverified",
      createdAt: now,
      updatedAt: now
    });
  }

  return { id: notificationId, replayed: false };
}
export async function createMarketplaceNotification(db: Database, input: CreateMarketplaceNotificationInput) {
  return db.transaction((tx) => createMarketplaceNotificationInTransaction(tx, input));
}

export async function getMarketplaceNotificationPreferences(db: Database, canonicalUserId: string) {
  const [preference] = await db.select({
    emailOptionalEnabled: marketplaceNotificationPreferences.emailOptionalEnabled,
    emailFrequency: marketplaceNotificationPreferences.emailFrequency,
    updatedAt: marketplaceNotificationPreferences.updatedAt
  }).from(marketplaceNotificationPreferences)
    .where(eq(marketplaceNotificationPreferences.canonicalUserId, canonicalUserId)).limit(1);
  return preference ?? {
    emailOptionalEnabled: false,
    emailFrequency: "immediate" as const,
    updatedAt: null
  };
}

export async function updateMarketplaceNotificationPreferences(db: Database, input: {
  canonicalUserId: string;
  emailOptionalEnabled: boolean;
  emailFrequency: NotificationEmailFrequency;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  await db.transaction(async (tx) => {
    await tx.insert(marketplaceNotificationPreferences).values({
      canonicalUserId: input.canonicalUserId,
      emailOptionalEnabled: input.emailOptionalEnabled,
      emailFrequency: input.emailFrequency,
      updatedAt: now
    }).onConflictDoUpdate({
      target: marketplaceNotificationPreferences.canonicalUserId,
      set: {
        emailOptionalEnabled: input.emailOptionalEnabled,
        emailFrequency: input.emailFrequency,
        updatedAt: now
      }
    });

    const optionalNotificationIds = tx.select({ id: marketplaceNotifications.id })
      .from(marketplaceNotifications)
      .where(and(
        eq(marketplaceNotifications.recipientCanonicalUserId, input.canonicalUserId),
        eq(marketplaceNotifications.classification, "optional")
      ));

    if (!input.emailOptionalEnabled) {
      await tx.update(marketplaceNotificationDeliveries).set({
        status: "skipped",
        leaseOwner: null,
        leaseExpiresAt: null,
        lastErrorCode: "preference_disabled",
        updatedAt: now
      }).where(and(
        inArray(marketplaceNotificationDeliveries.notificationId, optionalNotificationIds),
        eq(marketplaceNotificationDeliveries.status, "pending")
      ));
      return;
    }

    await tx.update(marketplaceNotificationDeliveries).set({
      frequency: input.emailFrequency,
      nextAttemptAt: nextNotificationEmailAt(now, input.emailFrequency),
      updatedAt: now
    }).where(and(
      inArray(marketplaceNotificationDeliveries.notificationId, optionalNotificationIds),
      eq(marketplaceNotificationDeliveries.status, "pending")
    ));
  });
  return getMarketplaceNotificationPreferences(db, input.canonicalUserId);
}

export async function listMarketplaceNotifications(db: Database, input: {
  canonicalUserId: string;
  limit?: number;
  before?: Date;
}) {
  const limit = Math.max(1, Math.min(input.limit ?? 30, 50));
  const filters = [
    eq(marketplaceNotifications.recipientCanonicalUserId, input.canonicalUserId),
    ...(input.before ? [lt(marketplaceNotifications.createdAt, input.before)] : [])
  ];
  const [unread] = await db.select({ value: count() }).from(marketplaceNotifications)
    .where(and(
      eq(marketplaceNotifications.recipientCanonicalUserId, input.canonicalUserId),
      isNull(marketplaceNotifications.readAt)
    ));
  const items = await db.select({
    id: marketplaceNotifications.id,
    eventType: marketplaceNotifications.eventType,
    category: marketplaceNotifications.category,
    classification: marketplaceNotifications.classification,
    title: marketplaceNotifications.title,
    body: marketplaceNotifications.body,
    targetPath: marketplaceNotifications.targetPath,
    readAt: marketplaceNotifications.readAt,
    createdAt: marketplaceNotifications.createdAt
  }).from(marketplaceNotifications)
    .where(and(...filters))
    .orderBy(desc(marketplaceNotifications.createdAt), desc(marketplaceNotifications.id))
    .limit(limit);
  return { items, unreadCount: Number(unread?.value ?? 0) };
}

export async function markMarketplaceNotificationRead(db: Database, input: {
  canonicalUserId: string;
  notificationId: string;
  now?: Date;
}): Promise<boolean> {
  const [existing] = await db.select({ id: marketplaceNotifications.id, readAt: marketplaceNotifications.readAt })
    .from(marketplaceNotifications).where(and(
      eq(marketplaceNotifications.id, input.notificationId),
      eq(marketplaceNotifications.recipientCanonicalUserId, input.canonicalUserId)
    )).limit(1);
  if (!existing) return false;
  if (existing.readAt) return true;
  await db.update(marketplaceNotifications).set({ readAt: input.now ?? new Date() })
    .where(and(
      eq(marketplaceNotifications.id, input.notificationId),
      eq(marketplaceNotifications.recipientCanonicalUserId, input.canonicalUserId),
      isNull(marketplaceNotifications.readAt)
    ));
  return true;
}
