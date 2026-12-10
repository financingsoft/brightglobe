import { and, eq, gt, isNull, lte, or } from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  staffPrincipals,
  staffRoleAssignments,
  staffRolePermissions,
  staffRoles,
  staffPermissions
} from "../db/schema.js";

export type StaffPermission =
  | "bg.treasury.read"
  | "bg.treasury.recovery.propose"
  | "bg.treasury.recovery.approve"
  | "bg.treasury.recovery.execute"
  | "bg.staff.access.read"
  | "bg.staff.access.propose"
  | "bg.staff.access.approve"
  | "bg.staff.access.execute"
  | "bg.rewards.evidence.review"
  | "bg.rewards.appeal.review"
  | "globe.play.listing.read"
  | "globe.play.listing.review"
  | "globe.play.listing.approve"
  | "globe.play.artifact.review"
  | "globe.play.release.approve"
  | "globe.play.distribution.revoke"
  | "globe.play.report.read"
  | "globe.play.report.review"
  | "globe.play.copyright.read"
  | "globe.play.evidence.read"
  | "globe.play.appeal.read"
  | "globe.play.appeal.decide"
  | "globe.play.listing.takedown"
  | "globe.play.review.read"
  | "globe.play.review.moderate"
  | "globe.play.review.enforce"
  | "globe.play.review.appeal.read"
  | "globe.play.review.appeal.decide"
  | "globe.play.support.read"
  | "globe.play.support.respond"
  | "globe.play.support.assign"
  | "globe.play.audit.read"
  | "globe.play.audit.export"
  | "globe.play.analytics.read"
  | "globe.play.analytics.export"
  | "globe.play.incident.read"
  | "globe.play.incident.manage";

export interface StaffAuthorization {
  staffPrincipalId: string;
  authUserId: string;
  permissions: ReadonlySet<string>;
}

export type StaffAuthorizationResult =
  | { ok: true; staff: StaffAuthorization }
  | { ok: false; reason: "NOT_STAFF" | "STAFF_INACTIVE" };

export async function resolveStaffAuthorization(
  db: Database,
  authUserId: string,
  now = new Date()
): Promise<StaffAuthorizationResult> {
  if (!authUserId || Number.isNaN(now.getTime())) {
    return { ok: false, reason: "NOT_STAFF" };
  }

  const [principal] = await db.select({
    id: staffPrincipals.id,
    status: staffPrincipals.status
  }).from(staffPrincipals)
    .where(eq(staffPrincipals.authUserId, authUserId))
    .limit(1);

  if (!principal) return { ok: false, reason: "NOT_STAFF" };
  if (principal.status !== "active") return { ok: false, reason: "STAFF_INACTIVE" };

  const grants = await db.select({
    permissionKey: staffPermissions.permissionKey
  }).from(staffRoleAssignments)
    .innerJoin(staffRoles, eq(staffRoleAssignments.roleId, staffRoles.id))
    .innerJoin(staffRolePermissions, eq(staffRolePermissions.roleId, staffRoles.id))
    .innerJoin(staffPermissions, eq(staffRolePermissions.permissionId, staffPermissions.id))
    .where(and(
      eq(staffRoleAssignments.staffPrincipalId, principal.id),
      eq(staffRoleAssignments.status, "active"),
      lte(staffRoleAssignments.validFrom, now),
      or(isNull(staffRoleAssignments.validUntil), gt(staffRoleAssignments.validUntil, now)),
      isNull(staffRoleAssignments.revokedAt),
      eq(staffRoles.status, "active")
    ));

  return {
    ok: true,
    staff: {
      staffPrincipalId: principal.id,
      authUserId,
      permissions: new Set(grants.map((grant) => grant.permissionKey))
    }
  };
}

export async function staffHasPermission(
  db: Database,
  authUserId: string,
  permission: string,
  now = new Date()
): Promise<boolean> {
  const result = await resolveStaffAuthorization(db, authUserId, now);
  return result.ok && result.staff.permissions.has(permission);
}
