export type SupportCaseStatus =
  | "open"
  | "in_progress"
  | "waiting_requester"
  | "waiting_internal"
  | "escalated"
  | "resolved"
  | "closed";

export type SupportCaseAction =
  | "start"
  | "wait_for_requester"
  | "wait_for_internal"
  | "escalate"
  | "resolve"
  | "close"
  | "reopen";

export type SupportCasePermission =
  | "globe.play.support.read"
  | "globe.play.support.respond"
  | "globe.play.support.assign"
  | "globe.play.evidence.read";

const transitions: Record<SupportCaseStatus, Partial<Record<SupportCaseAction, SupportCaseStatus>>> = {
  open: { start: "in_progress", wait_for_requester: "waiting_requester", escalate: "escalated", resolve: "resolved" },
  in_progress: { wait_for_requester: "waiting_requester", wait_for_internal: "waiting_internal", escalate: "escalated", resolve: "resolved" },
  waiting_requester: { start: "in_progress", escalate: "escalated", close: "closed" },
  waiting_internal: { start: "in_progress", escalate: "escalated", resolve: "resolved" },
  escalated: { start: "in_progress", resolve: "resolved" },
  resolved: { close: "closed", reopen: "in_progress" },
  closed: {}
};

export function transitionSupportCase(
  current: SupportCaseStatus,
  action: SupportCaseAction,
  permissions: ReadonlySet<string>
): SupportCaseStatus | null {
  const next = transitions[current][action];
  if (!next) return null;
  const required = action === "start" || action === "wait_for_requester" || action === "wait_for_internal" || action === "resolve"
    ? "globe.play.support.respond"
    : "globe.play.support.assign";
  if (!permissions.has(required)) return null;
  return next;
}

export interface SupportCaseAccessInput {
  actorKind: "requester" | "staff";
  actorCanonicalUserId?: string | null;
  actorStaffPrincipalId?: string | null;
  requesterCanonicalUserId: string;
  assignedStaffPrincipalId?: string | null;
  privacyClassification: "standard" | "restricted";
  permissions: ReadonlySet<string>;
}

export type SupportCaseAccess =
  | { allowed: true; messageVisibility: "requester" | "all" }
  | { allowed: false; reason: "NOT_REQUESTER" | "MISSING_SUPPORT_PERMISSION" | "RESTRICTED_CASE" };

export function authorizeSupportCaseRead(input: SupportCaseAccessInput): SupportCaseAccess {
  if (input.actorKind === "requester") {
    return input.actorCanonicalUserId === input.requesterCanonicalUserId
      ? { allowed: true, messageVisibility: "requester" }
      : { allowed: false, reason: "NOT_REQUESTER" };
  }
  if (!input.permissions.has("globe.play.support.read")) {
    return { allowed: false, reason: "MISSING_SUPPORT_PERMISSION" };
  }
  if (input.privacyClassification === "restricted" && !input.permissions.has("globe.play.evidence.read")) {
    return { allowed: false, reason: "RESTRICTED_CASE" };
  }
  return { allowed: true, messageVisibility: "all" };
}

export function canAssignSupportCase(permissions: ReadonlySet<string>): boolean {
  return permissions.has("globe.play.support.assign");
}

export function canSendSupportMessage(
  authorKind: "requester" | "staff",
  visibility: "requester" | "internal",
  permissions: ReadonlySet<string>
): boolean {
  if (authorKind === "requester") return visibility === "requester";
  return permissions.has("globe.play.support.respond")
    && (visibility === "requester" || visibility === "internal");
}
