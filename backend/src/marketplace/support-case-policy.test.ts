import assert from "node:assert/strict";
import test from "node:test";
import { authorizeSupportCaseRead, canAssignSupportCase, canSendSupportMessage, transitionSupportCase } from "./support-case-policy.js";

const supportAgent = new Set(["globe.play.support.read", "globe.play.support.respond"]);
const supportLead = new Set([...supportAgent, "globe.play.support.assign"]);
const securitySupport = new Set([...supportLead, "globe.play.evidence.read"]);

test("support agent can respond but cannot assign or escalate", () => {
  assert.equal(transitionSupportCase("open", "start", supportAgent), "in_progress");
  assert.equal(transitionSupportCase("open", "escalate", supportAgent), null);
  assert.equal(canAssignSupportCase(supportAgent), false);
});

test("support lead can assign and escalate without gaining publication authority", () => {
  assert.equal(transitionSupportCase("open", "escalate", supportLead), "escalated");
  assert.equal(canAssignSupportCase(supportLead), true);
  assert.equal(supportLead.has("globe.play.release.approve"), false);
  assert.equal(supportLead.has("globe.play.artifact.review"), false);
});

test("closed cases are terminal and reopen requires assignment authority", () => {
  assert.equal(transitionSupportCase("closed", "reopen", supportLead), null);
  assert.equal(transitionSupportCase("resolved", "reopen", supportAgent), null);
  assert.equal(transitionSupportCase("resolved", "reopen", supportLead), "in_progress");
});

test("requesters can only read their own case and requester-visible messages", () => {
  assert.deepEqual(authorizeSupportCaseRead({
    actorKind: "requester",
    actorCanonicalUserId: "user-a",
    requesterCanonicalUserId: "user-a",
    privacyClassification: "restricted",
    permissions: new Set()
  }), { allowed: true, messageVisibility: "requester" });
  assert.equal(authorizeSupportCaseRead({
    actorKind: "requester",
    actorCanonicalUserId: "user-b",
    requesterCanonicalUserId: "user-a",
    privacyClassification: "standard",
    permissions: new Set()
  }).allowed, false);
});

test("support staff cannot read restricted cases without explicit evidence capability", () => {
  assert.deepEqual(authorizeSupportCaseRead({
    actorKind: "staff",
    actorStaffPrincipalId: "staff-1",
    requesterCanonicalUserId: "user-a",
    privacyClassification: "restricted",
    permissions: supportLead
  }), { allowed: false, reason: "RESTRICTED_CASE" });
  assert.deepEqual(authorizeSupportCaseRead({
    actorKind: "staff",
    actorStaffPrincipalId: "staff-1",
    requesterCanonicalUserId: "user-a",
    privacyClassification: "restricted",
    permissions: securitySupport
  }), { allowed: true, messageVisibility: "all" });
});

test("requesters cannot post internal notes and staff need response capability", () => {
  assert.equal(canSendSupportMessage("requester", "requester", new Set()), true);
  assert.equal(canSendSupportMessage("requester", "internal", new Set()), false);
  assert.equal(canSendSupportMessage("staff", "internal", new Set()), false);
  assert.equal(canSendSupportMessage("staff", "internal", supportAgent), true);
});
