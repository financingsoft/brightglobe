"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { newIdempotencyKey, staffAction, staffApi, StaffApiError } from "@/lib/staff-api";

type QueueName = "listings" | "artifact-security" | "release-approvals" | "releases" | "appeals" | "publisher-responses" | "reports" | "copyright" | "takedowns";
type JsonRecord = Record<string, unknown>;
type QueueItem = JsonRecord & { id: string; status?: string; createdAt?: string; submittedAt?: string };

const queueConfig: Record<QueueName, { label: string; path: string; singular: string }> = {
  listings: { label: "Listing review", path: "/api/v1/staff/play/submissions?limit=100", singular: "submission" },
  "artifact-security": { label: "APK security", path: "/api/v1/staff/play/artifacts/security-reviews?limit=100", singular: "artifact" },
  "release-approvals": { label: "Release approvals", path: "/api/v1/staff/play/artifacts/release-approvals?limit=100", singular: "artifact" },
  releases: { label: "Release operations", path: "/api/v1/staff/play/releases?limit=100", singular: "release" },
  appeals: { label: "Appeals", path: "/api/v1/staff/play/appeals?limit=100", singular: "appeal" },
  "publisher-responses": { label: "Publisher responses", path: "/api/v1/staff/play/publisher-responses?limit=100", singular: "publisher response" },
  reports: { label: "User reports", path: "/api/v1/staff/play-reports/?queue=reports&limit=100", singular: "report" },
  copyright: { label: "Copyright / IP", path: "/api/v1/staff/play-reports/?queue=copyright&limit=100", singular: "notice" },
  takedowns: { label: "Takedown history", path: "/api/v1/staff/play-reports/?queue=takedowns&limit=100", singular: "takedown" }
};

function record(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonRecord : null;
}

function list(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.map(record).filter((item): item is JsonRecord => item !== null) : [];
}

function value(value: unknown, fallback = "—") {
  return typeof value === "string" || typeof value === "number" ? String(value) : fallback;
}

function pretty(value: unknown) {
  return JSON.stringify(value ?? {}, null, 2);
}

function dateLabel(value: unknown) {
  if (typeof value !== "string") return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
}

function titleFor(item: QueueItem, queue: QueueName) {
  if (queue === "listings") return value(item.appSlug, value(item.appId, "Listing submission"));
  if (queue === "artifact-security" || queue === "release-approvals") return value(item.appSlug, "APK") + " · " + value(item.versionName, "Version") + " · " + value(item.id).slice(0, 8);
  if (queue === "releases") return value(item.appSlug, "Release") + " · " + value(item.trackType, "track") + " · " + value(item.versionName, "version");
  if (queue === "appeals") return "Appeal · " + value(item.submissionId, item.id).slice(0, 18);
  if (queue === "publisher-responses") return "Publisher response · " + value(item.reviewId, item.id).slice(0, 18);
  if (queue === "takedowns") return "Takedown · " + value(item.appId, item.id).slice(0, 18);
  return value(item.reportType, "Report") + " · " + value(item.reasonCode, item.id);
}

function StaffLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [loginTotp, setLoginTotp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (twoFactorRequired) {
        const result = await authClient.twoFactor.verifyTotp({ code: loginTotp.trim() });
        if (result.error) throw new Error(result.error.message ?? "Authenticator verification failed.");
        setLoginTotp("");
      } else {
        const result = await authClient.signIn.email({ email: email.trim(), password });
        if (result.error) throw new Error(result.error.message ?? "Sign-in failed.");
        const signInData = result.data as unknown as { twoFactorRedirect?: boolean } | undefined;
        if (signInData?.twoFactorRedirect) {
          setTwoFactorRequired(true);
          setPassword("");
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Sign-in failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-wrap">
      <section className="auth-card">
        <div className="eyebrow">BrightGlobe · Internal operations</div>
        <h1>Staff Review Console</h1>
        <p className="subheading">Sign in with your existing BrightGlobe staff account. This console has no public registration or self-service staff enrollment.</p>
        <form onSubmit={submit}>
          <div className="field">
            <label htmlFor="staff-email">Staff email</label>
            <input id="staff-email" type="email" autoComplete="username" required maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
          {!twoFactorRequired ? (
            <div className="field">
              <label htmlFor="staff-password">Password</label>
              <input id="staff-password" type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
            </div>
          ) : (
            <div className="field">
              <label htmlFor="login-totp">Authenticator code</label>
              <input id="login-totp" inputMode="numeric" autoComplete="one-time-code" required maxLength={6} value={loginTotp} onChange={(event) => setLoginTotp(event.target.value.replace(/\D/g, "").slice(0, 6))} />
            </div>
          )}
          {error ? <div className="error" role="alert">{error}</div> : null}
          <button className="btn" type="submit" disabled={busy || (twoFactorRequired && loginTotp.length !== 6)}>{busy ? "Signing in…" : twoFactorRequired ? "Verify and sign in" : "Sign in"}</button>
        </form>
        <p className="subheading" style={{ marginTop: 18 }}>Staff permissions and TOTP are verified by the Staff Review Worker on every protected request.</p>
      </section>
    </main>
  );
}

export function StaffConsole() {
  const { data: session, isPending } = authClient.useSession();
  const [queue, setQueue] = useState<QueueName>("listings");
  const [items, setItems] = useState<QueueItem[]>([]);
  const [selected, setSelected] = useState<QueueItem | null>(null);
  const [detail, setDetail] = useState<JsonRecord | null>(null);
  const [assignmentHistory, setAssignmentHistory] = useState<JsonRecord | null>(null);
  const [queueBusy, setQueueBusy] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [claimReason, setClaimReason] = useState("Claimed for review from the Staff Review Console.");
  const [signerFingerprint, setSignerFingerprint] = useState("");
  const [signerEvidenceHash, setSignerEvidenceHash] = useState("");
  const [releaseTrackType, setReleaseTrackType] = useState<"internal" | "beta" | "production">("beta");
  const [releasePublicAccess, setReleasePublicAccess] = useState(false);
  const [releaseRolloutPercent, setReleaseRolloutPercent] = useState("10");
  const [reasonCode, setReasonCode] = useState("policy.review");
  const [note, setNote] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [assignmentFilter, setAssignmentFilter] = useState("all");
  const idempotency = useRef(new Map<string, string>());

  const queueLabel = queueConfig[queue].label;
  const selectedId = selected?.id ?? "";

  const loadQueue = useCallback(async (name: QueueName) => {
    setQueueBusy(true);
    setError("");
    try {
      const path = queueConfig[name].path;
      const rows = await staffApi<QueueItem[]>(path + "&assignment=" + encodeURIComponent(assignmentFilter));
      setItems(rows);
    } catch (caught) {
      setItems([]);
      if (caught instanceof StaffApiError && (caught.status === 401 || caught.status === 403)) {
        setSelected(null);
        setDetail(null);
      }
      setError(caught instanceof Error ? caught.message : "The queue could not be loaded.");
    } finally {
      setQueueBusy(false);
    }
  }, [assignmentFilter]);

  const loadDetail = useCallback(async (item: QueueItem, name: QueueName) => {
    setSelected(item);
    setDetail(null);
    setAssignmentHistory(null);
    setDetailBusy(true);
    setError("");
    try {
      if (name === "publisher-responses") {
        setDetail(item);
        setAssignmentHistory(null);
        return;
      }
      const path = name === "listings"
        ? "/api/v1/staff/play/submissions/" + encodeURIComponent(item.id)
        : name === "artifact-security"
          ? "/api/v1/staff/play/artifacts/" + encodeURIComponent(item.id) + "/security-review"
          : name === "release-approvals"
            ? "/api/v1/staff/play/artifacts/" + encodeURIComponent(item.id) + "/release-review"
            : name === "releases"
            ? "/api/v1/staff/play/releases/" + encodeURIComponent(item.id)
            : name === "appeals"
              ? "/api/v1/staff/play/appeals/" + encodeURIComponent(item.id)
              : "/api/v1/staff/play-reports/" + encodeURIComponent(item.id);
      if (name === "listings") {
        const [data, history] = await Promise.all([
          staffApi<JsonRecord>(path),
          staffApi<JsonRecord>("/api/v1/staff/play/submissions/" + encodeURIComponent(item.id) + "/assignment-history")
        ]);
        setDetail(data);
        setAssignmentHistory(history);
      } else {
        const data = await staffApi<JsonRecord>(path);
        setDetail(data);
        setAssignmentHistory(null);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The case details could not be loaded.");
    } finally {
      setDetailBusy(false);
    }
  }, []);

  useEffect(() => {
    if (session) void loadQueue(queue);
    else {
      setItems([]);
      setSelected(null);
      setDetail(null);
    }
  }, [session, queue, loadQueue]);

  const selectedEvents = useMemo(() => list(detail?.events), [detail]);
  const assignmentRows = useMemo(() => list(assignmentHistory?.assignments), [assignmentHistory]);
  const assignmentEvents = useMemo(() => list(assignmentHistory?.events), [assignmentHistory]);
  const hasAppealFinding = useMemo(() => selectedEvents.some((event) => event.eventType === "finding"), [selectedEvents]);
  const statusOptions = useMemo(() => Array.from(new Set(items.map((item) => value(item.status, "unknown")))).sort(), [items]);
  const filteredItems = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return items.filter((item) => {
      const statusMatches = statusFilter === "all" || value(item.status, "unknown") === statusFilter;
      const searchable = [
        item.id, item.appId, item.appSlug, item.appType, item.reportType,
        item.reasonCode, item.submissionId, item.developerId, item.reviewId, item.responseId
      ].map((part) => value(part, "")).join(" ").toLowerCase();
      return statusMatches && (!query || searchable.includes(query));
    });
  }, [items, searchText, statusFilter]);

  function keyFor(action: string) {
    const key = queue + ":" + selectedId + ":" + action;
    let value = idempotency.current.get(key);
    if (!value) {
      value = newIdempotencyKey();
      idempotency.current.set(key, value);
    }
    return { key, value };
  }

  async function runAction(action: string, path: string, body?: JsonRecord, stepUpOperation?: string) {
    if (!selected) return;
    if (stepUpOperation && !/^\d{6}$/.test(totpCode.trim())) {
      setError("Enter the current six-digit authenticator code to continue.");
      return;
    }
    setActionBusy(true);
    setError("");
    setNotice("");
    const idempotencyKey = keyFor(action);
    try {
      await staffAction({
        path,
        body,
        idempotencyKey: idempotencyKey.value,
        ...(stepUpOperation ? { stepUp: { operation: stepUpOperation, code: totpCode.trim() } } : {})
      });
      idempotency.current.delete(idempotencyKey.key);
      setTotpCode("");
      setNote("");
      setNotice("Action recorded successfully. The case history has been refreshed.");
      await loadQueue(queue);
      if (queue === "publisher-responses") { setSelected(null); setDetail(null); }
      else await loadDetail(selected, queue);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The action could not be completed.");
    } finally {
      setActionBusy(false);
    }
  }

  async function claimListing() {
    if (!selected) return;
    setActionBusy(true);
    setError("");
    setNotice("");
    try {
      await staffAction({
        path: "/api/v1/staff/play/submissions/" + encodeURIComponent(selected.id) + "/claim",
        body: { reason: claimReason.trim() }
      });
      setNotice("Listing review assignment claimed.");
      await loadQueue(queue);
      await loadDetail(selected, queue);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The listing could not be claimed.");
    } finally {
      setActionBusy(false);
    }
  }

  async function signOut() {
    await authClient.signOut();
    setItems([]);
    setSelected(null);
    setDetail(null);
  }

  if (isPending) return <main className="loading">Checking staff session…</main>;
  if (!session) return <div className="console"><header className="topbar"><div className="brand"><span className="brand-mark">G</span> Globe Play · Staff Review</div></header><StaffLogin /></div>;

  const snapshot = detail?.snapshot;
  const copyrightNotice = record(detail?.copyrightNotice);
  const reportEvidence = detail?.evidence;
  const reportType = value(detail?.reportType);
  const restrictedEvidence = (queue === "reports" || queue === "copyright") && reportEvidence === undefined;

  return (
    <div className="console">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">G</span> Globe Play <span style={{ color: "#b7c6dc", fontWeight: 500 }}>Staff Review</span></div>
        <div className="topbar-right">
          <span className="staff-email">{session.user.email}</span>
          <button className="btn secondary small" type="button" onClick={() => void signOut()}>Sign out</button>
        </div>
      </header>
      <div className="shell">
        <aside className="sidebar" aria-label="Review queues">
          <div className="sidebar-label">Work queues</div>
          {(["listings", "artifact-security", "release-approvals", "releases", "appeals", "publisher-responses", "reports", "copyright", "takedowns"] as QueueName[]).map((name) => (
            <button key={name} type="button" className={"nav-button" + (queue === name ? " active" : "")} onClick={() => { setQueue(name); setSelected(null); setDetail(null); setSearchText(""); setStatusFilter("all"); setAssignmentFilter("all"); setNote(""); setTotpCode(""); setClaimReason("Claimed for review from the Staff Review Console."); setReasonCode(name === "publisher-responses" ? "other_policy_violation" : name === "artifact-security" ? "apk.security_review" : "policy.review"); setSignerFingerprint(""); setSignerEvidenceHash(""); setReleaseTrackType("beta"); setReleasePublicAccess(false); setReleaseRolloutPercent("10"); setError(""); setNotice(""); }}>
              <span>{queueConfig[name].label}</span>
              {queue === name ? <span className="nav-count">{items.length}</span> : null}
            </button>
          ))}
        </aside>
        <main className="main">
          <div className="page-heading">
            <div>
              <div className="eyebrow">Privileged operations · Private / no-store</div>
              <h1>{queueLabel}</h1>
              <div className="subheading">Server-side permissions apply to every queue read and action. SLA targets are not configured in this V1 surface.</div>
            </div>
            <button className="btn secondary" type="button" disabled={queueBusy} onClick={() => void loadQueue(queue)}>{queueBusy ? "Refreshing…" : "Refresh queue"}</button>
          </div>
          <div className="status-strip">Only assigned staff capabilities are available. Priority, risk and SLA policies are not configured yet; no review deadline is inferred. A 403 means this staff account is not authorized for the selected queue or action.</div>
          {error ? <div className="error" role="alert">{error}</div> : null}
          {notice ? <div className="notice" role="status">{notice}</div> : null}
          <div className="workspace">
            <section className="panel queue-panel" aria-label={queueLabel + " queue"}>
              <div className="panel-head"><h2>Queue</h2><span className="pill">{filteredItems.length} / {items.length} loaded</span></div>
              <div className="queue-filters">
                <input aria-label="Search loaded cases" placeholder="Search ID, app or reason" value={searchText} onChange={(event) => setSearchText(event.target.value)} />
                {queue !== "publisher-responses" ? (
                  <select aria-label="Filter by assignment" value={assignmentFilter} onChange={(event) => setAssignmentFilter(event.target.value)}>
                    <option value="all">All assignments</option>
                    <option value="mine">Assigned to me</option>
                    <option value="assigned">Any assigned</option>
                    <option value="unassigned">Unassigned</option>
                  </select>
                ) : null}
              <select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                  <option value="all">All statuses</option>
                  {statusOptions.map((status) => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
                </select>
              </div>
              {queueBusy ? <div className="empty">Loading queue…</div> : items.length === 0 ? <div className="empty">No cases are available, or this staff account does not have queue access.</div> : filteredItems.length === 0 ? <div className="empty">No loaded cases match these filters.</div> : (
                <div className="queue-list">
                  {filteredItems.map((item) => (
                    <button type="button" key={item.id} className={"queue-item" + (selected?.id === item.id ? " selected" : "")} onClick={() => void loadDetail(item, queue)}>
                      <div className="queue-title">{titleFor(item, queue)}</div>
                      <div className="queue-meta">{value(item.status, "unknown status")} · {dateLabel(item.submittedAt ?? item.createdAt)}</div>
                      <div style={{ marginTop: 7 }}><span className={"pill " + value(item.status, "")}>{value(item.status, "unknown")}</span></div>
                    </button>
                  ))}
                </div>
              )}
            </section>
            <section className="panel" aria-label="Case details">
              <div className="panel-head"><h2>Case details</h2>{selected ? <span className="pill">{value(detail?.status, value(selected.status, "selected"))}</span> : null}</div>
              {!selected ? <div className="empty">Select a case to inspect its submitted snapshot, evidence and review history.</div> : detailBusy ? <div className="empty">Loading case details…</div> : detail ? (
                <div className="panel-body">
                  <div className="detail-grid">
                    <div className="detail-cell"><div className="detail-label">Case ID</div><div className="detail-value">{selected.id}</div></div>
                    <div className="detail-cell"><div className="detail-label">Status</div><div className="detail-value">{value(detail.status, value(selected.status))}</div></div>
                    <div className="detail-cell"><div className="detail-label">App / submission</div><div className="detail-value">{value(detail.appSlug, value(detail.appId, value(detail.submissionId)))}</div></div>
                    <div className="detail-cell"><div className="detail-label">Created / submitted</div><div className="detail-value">{dateLabel(detail.submittedAt ?? detail.createdAt)}</div></div>
                  </div>

                  {queue === "publisher-responses" ? (
                    <div className="detail-section">
                      <h3>Publisher response · Pending revision</h3>
                      <div className="detail-grid">
                        <div className="detail-cell"><div className="detail-label">Response ID</div><div className="detail-value">{value(detail.responseId, selected.id)}</div></div>
                        <div className="detail-cell"><div className="detail-label">Review ID</div><div className="detail-value">{value(detail.reviewId)}</div></div>
                        <div className="detail-cell"><div className="detail-label">Developer organization</div><div className="detail-value">{value(detail.developerId)}</div></div>
                        <div className="detail-cell"><div className="detail-label">Submitted</div><div className="detail-value">{dateLabel(detail.createdAt)}</div></div>
                      </div>
                      <div className="detail-label" style={{ marginTop: 12 }}>Submitted response text</div>
                      <p className="detail-value">{value(detail.body, "No response text was supplied.")}</p>
                      <div className="detail-section">
                        <h3>Moderation decision</h3>
                        <div className="field"><label htmlFor="publisher-response-reason-code">Policy reason code</label><input id="publisher-response-reason-code" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} /></div>
                        <div className="field"><label htmlFor="publisher-response-note">Internal moderation note</label><textarea id="publisher-response-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Record the policy basis for this decision." /></div>
                        <div className="btn-row">
                          <button className="btn success" disabled={actionBusy || !note.trim()} onClick={() => void runAction("publisher-response-approve", "/api/v1/staff/play/publisher-responses/" + selected.id + "/decision", { decision: "approved", reasonCode, note })}>Approve response</button>
                          <button className="btn danger" disabled={actionBusy || !note.trim()} onClick={() => void runAction("publisher-response-reject", "/api/v1/staff/play/publisher-responses/" + selected.id + "/decision", { decision: "rejected", reasonCode, note })}>Reject response</button>
                        </div>
                        <p className="detail-value">Approval publishes only this response revision. Rejection of an edit preserves the previously approved response. The response never changes the user's review, rating or votes.</p>
                      </div>
                    </div>
                  ) : null}

                  {queue === "release-approvals" ? (
                    <>
                      <div className="detail-section">
                        <h3>Independent security clearance</h3>
                        <div className="detail-value">Application: {value(detail.appSlug)} · {value(detail.appName)}</div>
                        <div className="detail-value">Package: {value(detail.packageIdentifier)} · Version: {value(detail.versionName)} ({value(detail.versionCode)})</div>
                        <div className="detail-value">SHA-256: {value(detail.sha256)}</div>
                        <div className="detail-value">Security reviewer: {value(detail.reviewerStaffPrincipalId)} · Signer: {value(detail.signerFingerprint)}</div>
                        <div className="detail-value">Artifact state: {value(detail.approvalStatus)} · Security state: {value(detail.reviewStatus)}</div>
                        <pre className="json">{pretty(detail.provenance)}</pre>
                      </div>
                      <div className="detail-section">
                        <h3>Release approval · separate staff principal + TOTP</h3>
                        <div className="field"><label htmlFor="release-track-type">Release track</label><select id="release-track-type" value={releaseTrackType} onChange={(event) => setReleaseTrackType(event.target.value as "internal" | "beta" | "production")}><option value="internal">Internal</option><option value="beta">Beta</option><option value="production">Production</option></select></div>
                        {releaseTrackType === "beta" ? <label className="detail-value"><input type="checkbox" checked={releasePublicAccess} onChange={(event) => setReleasePublicAccess(event.target.checked)} /> Public beta downloads</label> : null}
                        <div className="field"><label htmlFor="release-approval-note">Approval note</label><textarea id="release-approval-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Explain the independent release approval." /></div>
                        <div className="field"><label htmlFor="release-approval-totp">Authenticator code</label><input id="release-approval-totp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totpCode} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></div>
                        <button className="btn success" type="button" disabled={actionBusy || !note.trim() || !/^\d{6}$/.test(totpCode)} onClick={() => void runAction("release-approve", "/api/v1/staff/play/artifacts/" + selected.id + "/releases/approve", { trackType: releaseTrackType, publicAccess: releaseTrackType === "production" ? true : releasePublicAccess, note }, "globe.play.release.approve")}>Promote and approve release</button>
                      </div>
                    </>
                  ) : null}

                  {queue === "releases" ? (
                    <>
                      <div className="detail-section">
                        <h3>Release status</h3>
                        <div className="detail-value">{value(detail.appSlug)} · {value(detail.trackType)} · {value(detail.versionName)} ({value(detail.versionCode)})</div>
                        <div className="detail-value">Status: {value(detail.status)} · Rollout: {value(detail.rolloutPercent)}% · Public access: {detail.publicAccess === true ? "enabled" : "disabled"}</div>
                        <div className="detail-value">Signer: {value(detail.signerFingerprint)} · SHA-256: {value(detail.sha256)}</div>
                        <h4>Immutable release history</h4>
                        {selectedEvents.map((event, index) => <div className="event" key={value(event.id, String(index))}><div className="event-title">{value(event.eventType)}</div><div className="event-meta">{dateLabel(event.createdAt)} · {value(event.reasonCode)}</div><div className="detail-value">{value(event.note)}</div></div>)}
                      </div>
                      <div className="detail-section">
                        <h3>Release operations · TOTP required</h3>
                        <div className="field"><label htmlFor="release-rollout-percent">Rollout percentage (1–100)</label><input id="release-rollout-percent" inputMode="numeric" value={releaseRolloutPercent} onChange={(event) => setReleaseRolloutPercent(event.target.value.replace(/\D/g, "").slice(0, 3))} /></div>
                        <div className="field"><label htmlFor="release-operation-note">Operation note</label><textarea id="release-operation-note" value={note} onChange={(event) => setNote(event.target.value)} /></div>
                        <div className="field"><label htmlFor="release-operation-totp">Authenticator code</label><input id="release-operation-totp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totpCode} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></div>
                        <div className="btn-row">
                          <button className="btn success" disabled={actionBusy || !note.trim() || !/^\d{6}$/.test(totpCode) || !["approved", "paused"].includes(value(detail.status))} onClick={() => void runAction("release-activate", "/api/v1/staff/play/releases/" + selected.id + "/activate", { rolloutPercent: Number(releaseRolloutPercent), note }, "globe.play.release.approve")}>Activate / resume</button>
                          <button className="btn secondary" disabled={actionBusy || !note.trim() || !/^\d{6}$/.test(totpCode) || detail.status !== "active"} onClick={() => void runAction("release-rollout", "/api/v1/staff/play/releases/" + selected.id + "/rollout", { rolloutPercent: Number(releaseRolloutPercent), note }, "globe.play.release.approve")}>Update rollout</button>
                          <button className="btn danger" disabled={actionBusy || !note.trim() || !/^\d{6}$/.test(totpCode) || !["active", "approved"].includes(value(detail.status))} onClick={() => void runAction("release-pause", "/api/v1/staff/play/releases/" + selected.id + "/pause", { note }, "globe.play.distribution.revoke")}>Pause</button>
                          <button className="btn danger" disabled={actionBusy || !note.trim() || !/^\d{6}$/.test(totpCode) || ["withdrawn", "rolled_back"].includes(value(detail.status))} onClick={() => void runAction("release-withdraw", "/api/v1/staff/play/releases/" + selected.id + "/withdraw", { note }, "globe.play.distribution.revoke")}>Withdraw</button>
                          {detail.rollbackTargetReleaseId ? <button className="btn danger" disabled={actionBusy || !note.trim() || !/^\d{6}$/.test(totpCode) || detail.status !== "active"} onClick={() => void runAction("release-rollback", "/api/v1/staff/play/releases/" + selected.id + "/rollback", { targetReleaseId: detail.rollbackTargetReleaseId, note }, "globe.play.distribution.revoke")}>Rollback to previous release</button> : null}
                        </div>
                      </div>
                    </>
                  ) : null}

                  {queue === "artifact-security" ? (
                    <>
                      <div className="detail-section">
                        <h3>Quarantined APK evidence</h3>
                        <div className="detail-value">Package: {value(detail.packageIdentifier)} · Version: {value(detail.versionName)} ({value(detail.versionCode)})</div>
                        <div className="detail-value">SHA-256: {value(detail.sha256)}</div>
                        <div className="detail-value">Provider scan state: {value(detail.scanStatus)} · Artifact approval: {value(detail.approvalStatus)}</div>
                        <h4>Scanner provenance</h4>
                        <pre className="json">{pretty(detail.provenance)}</pre>
                        <h4>Append-only review history</h4>
                        {selectedEvents.map((event, index) => (
                          <div className="event" key={value(event.id, String(index))}>
                            <div className="event-title">{value(event.eventType, "Review event")}</div>
                            <div className="event-meta">{dateLabel(event.createdAt)} · {value(event.reasonCode, "No reason code")}</div>
                            <div className="detail-value">{value(event.note)}</div>
                            {event.evidence ? <pre className="json">{pretty(event.evidence)}</pre> : null}
                          </div>
                        ))}
                      </div>
                      <div className="detail-section">
                        <h3>Security reviewer actions</h3>
                        <div className="field"><label htmlFor="artifact-claim-reason">Claim reason</label><input id="artifact-claim-reason" value={claimReason} onChange={(event) => setClaimReason(event.target.value)} /></div>
                        <button className="btn secondary" type="button" disabled={actionBusy || detail.reviewStatus !== "pending"} onClick={() => void runAction("artifact-claim", "/api/v1/staff/play/artifacts/" + selected.id + "/security-review/claim", { reason: claimReason.trim() })}>Claim APK review</button>
                        <div className="field"><label htmlFor="artifact-reason-code">Reason code</label><input id="artifact-reason-code" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} /></div>
                        <div className="field"><label htmlFor="artifact-note">Finding / decision note</label><textarea id="artifact-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Record exact evidence and verification steps." /></div>
                        <button className="btn secondary" type="button" disabled={actionBusy || !note.trim() || detail.reviewStatus !== "in_review"} onClick={() => void runAction("artifact-finding", "/api/v1/staff/play/artifacts/" + selected.id + "/security-review/findings", { reasonCode, note, evidence: {} })}>Record finding</button>
                        <div className="field"><label htmlFor="artifact-signer-fingerprint">Signer certificate SHA-256 fingerprint</label><input id="artifact-signer-fingerprint" value={signerFingerprint} onChange={(event) => setSignerFingerprint(event.target.value.toLowerCase().replace(/[^a-f0-9]/g, "").slice(0, 64))} maxLength={64} /></div>
                        <div className="field"><label htmlFor="artifact-signer-evidence">Signer verification evidence SHA-256</label><input id="artifact-signer-evidence" value={signerEvidenceHash} onChange={(event) => setSignerEvidenceHash(event.target.value.toLowerCase().replace(/[^a-f0-9]/g, "").slice(0, 64))} maxLength={64} /></div>
                        <p className="detail-value">Signer verification is recorded as manual security review until an approved Worker-compatible signature parser is qualified. A hash is required for the supporting certificate evidence.</p>
                        <div className="btn-row">
                          <button className="btn success" type="button" disabled={actionBusy || !note.trim() || signerFingerprint.length !== 64 || signerEvidenceHash.length !== 64 || detail.reviewStatus !== "in_review"} onClick={() => void runAction("artifact-clear", "/api/v1/staff/play/artifacts/" + selected.id + "/security-review/decision", { decision: "security_cleared", reasonCode, note, signerFingerprint, evidence: { verificationMethod: "manual_security_review", signerCertificateEvidenceHash: signerEvidenceHash } })}>Clear security review</button>
                          <button className="btn danger" type="button" disabled={actionBusy || !note.trim() || detail.reviewStatus !== "in_review"} onClick={() => void runAction("artifact-reject", "/api/v1/staff/play/artifacts/" + selected.id + "/security-review/decision", { decision: "rejected", reasonCode, note })}>Reject artifact</button>
                        </div>
                      </div>
                    </>
                  ) : null}

                  {queue === "listings" ? (
                    <>
                      <div className="detail-section"><h3>Immutable submitted snapshot</h3><pre className="json">{pretty(snapshot)}</pre></div>
                      {(assignmentRows.length > 0 || assignmentEvents.length > 0) ? (
                        <div className="detail-section">
                          <h3>Assignment history</h3>
                          {assignmentRows.map((assignment, index) => (
                            <div className="event" key={"assignment-" + index}>
                              <div className="event-title">{value(assignment.status, "Assignment")}</div>
                              <div className="event-meta">Assigned · {dateLabel(assignment.assignedAt)} · Completed · {dateLabel(assignment.completedAt)}</div>
                              {typeof assignment.reason === "string" ? <div className="detail-value">{assignment.reason}</div> : null}
                            </div>
                          ))}
                          {assignmentEvents.map((event, index) => (
                            <div className="event" key={"assignment-event-" + index}>
                              <div className="event-title">{value(event.eventType, "Assignment event")}</div>
                              <div className="event-meta">{dateLabel(event.createdAt)} · {value(event.reasonCode, "No reason code")}</div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                      <div className="detail-section">
                        <h3>Reviewer actions</h3>
                        <div className="field"><label htmlFor="claim-reason">Claim reason</label><input id="claim-reason" value={claimReason} onChange={(event) => setClaimReason(event.target.value)} /></div>
                        <button className="btn secondary" type="button" disabled={actionBusy} onClick={() => void claimListing()}>Claim listing review</button>
                        <div className="field"><label htmlFor="reason-code">Reason code</label><input id="reason-code" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} /></div>
                        <div className="field"><label htmlFor="review-note">Finding / decision note</label><textarea id="review-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Record a concise, actionable reason." /></div>
                        <div className="btn-row">
                          <button className="btn secondary" disabled={actionBusy || !note.trim()} onClick={() => void runAction("finding", "/api/v1/staff/play/submissions/" + selected.id + "/findings", { reasonCode, note, evidence: {} })}>Record finding</button>
                          <button className="btn secondary" disabled={actionBusy || !note.trim()} onClick={() => void runAction("changes", "/api/v1/staff/play/submissions/" + selected.id + "/request-changes", { reasonCode, note })}>Request changes</button>
                        </div>
                        <div className="field"><label htmlFor="totp">Authenticator code (required for final decision)</label><input id="totp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totpCode} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></div>
                        <div className="btn-row">
                          <button className="btn success" disabled={actionBusy || !note.trim()} onClick={() => void runAction("approve", "/api/v1/staff/play/submissions/" + selected.id + "/decision", { decision: "approved", reasonCode, note }, "globe.play.listing.approve")}>Approve listing</button>
                          <button className="btn danger" disabled={actionBusy || !note.trim()} onClick={() => void runAction("reject", "/api/v1/staff/play/submissions/" + selected.id + "/decision", { decision: "rejected", reasonCode, note }, "globe.play.listing.approve")}>Reject listing</button>
                        </div>
                      </div>
                    </>
                  ) : null}

                  {queue === "appeals" ? (
                    <div className="detail-section">
                      <h3>Appeal statement</h3>
                      <p className="detail-value">{value(detail.reason, "No appeal reason supplied.")}</p>
                      <div className="detail-label" style={{ marginTop: 12 }}>Submitted evidence metadata</div>
                      {detail.evidence === undefined ? <div className="restricted">Appeal evidence metadata is restricted. This view requires globe.play.evidence.read.</div> : <pre className="json">{pretty(detail.evidence)}</pre>}
                      <div className="detail-value" style={{ marginTop: 12 }}>Assignment: {detail.assigned === true ? "Claimed" : "Unassigned"}. {detail.assignedToCurrentStaff === true ? "You are the assigned reviewer; another staff approver must make the final decision." : "A different assigned reviewer must record a finding before you can decide."}</div>
                      <div className="field"><label htmlFor="appeal-claim-reason">Claim reason</label><input id="appeal-claim-reason" value={claimReason} onChange={(event) => setClaimReason(event.target.value)} /></div>
                      <button className="btn secondary" type="button" disabled={actionBusy || detail.assigned === true} onClick={() => void runAction("appeal-claim", "/api/v1/staff/play/appeals/" + selected.id + "/claim", { reason: claimReason })}>Claim appeal</button>
                      <div className="field"><label htmlFor="appeal-reason-code">Finding / decision reason code</label><input id="appeal-reason-code" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} /></div>
                      <div className="field"><label htmlFor="appeal-note">Finding / decision note</label><textarea id="appeal-note" value={note} onChange={(event) => setNote(event.target.value)} /></div>
                      <button className="btn secondary" type="button" disabled={actionBusy || !note.trim() || detail.assignedToCurrentStaff !== true} onClick={() => void runAction("appeal-finding", "/api/v1/staff/play/appeals/" + selected.id + "/findings", { reasonCode, note, evidence: {} })}>Record appeal finding</button>
                      <div className="field"><label htmlFor="appeal-totp">Authenticator code for independent decision</label><input id="appeal-totp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totpCode} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></div>
                      <div className="btn-row">
                        <button className="btn danger" disabled={actionBusy || !note.trim() || detail.assigned !== true || detail.assignedToCurrentStaff === true || !hasAppealFinding} onClick={() => void runAction("appeal-upheld", "/api/v1/staff/play/appeals/" + selected.id + "/decision", { outcome: "upheld", reasonCode, note }, "globe.play.appeal.decide")}>Uphold rejection</button>
                        <button className="btn success" disabled={actionBusy || !note.trim() || detail.assigned !== true || detail.assignedToCurrentStaff === true || !hasAppealFinding} onClick={() => void runAction("appeal-overturned", "/api/v1/staff/play/appeals/" + selected.id + "/decision", { outcome: "overturned", reasonCode, note }, "globe.play.appeal.decide")}>Overturn · create fresh draft</button>
                      </div>
                    </div>
                  ) : null}

                  {queue === "reports" || queue === "copyright" ? (
                    <>
                      <div className="detail-section"><h3>Report details</h3><p className="detail-value">{value(detail.details, "No additional report details.")}</p></div>
                      {reportType === "copyright" ? (
                        <div className="detail-section">
                          <h3>Copyright notice</h3>
                          {copyrightNotice ? <pre className="json">{pretty(copyrightNotice)}</pre> : <div className="restricted">Claimant contact fields and copyright declarations are restricted. This requires globe.play.copyright.read and an active assignment to you.</div>}
                        </div>
                      ) : null}
                      <div className="detail-section">
                        <h3>Evidence metadata</h3>
                        {restrictedEvidence ? <div className="restricted">Evidence metadata is restricted. This requires globe.play.evidence.read and an active assignment to you.</div> : <pre className="json">{pretty(reportEvidence)}</pre>}
                      </div>
                      <div className="detail-section">
                        <h3>Trust & safety actions</h3>
                        <p className="detail-value">Assignment: {detail.assigned === true ? "Claimed" : "Unassigned"}. {detail.assignedToCurrentStaff === true ? "You are the assigned reviewer; an independent staff approver must handle takedown." : detail.assigned === true ? "Another staff reviewer owns this case; you may act only where your independent approval permission allows." : "Claim the report before recording findings or dismissing it."}</p>
                        <button className="btn secondary" disabled={actionBusy || detail.assigned === true} onClick={() => void runAction("report-claim", "/api/v1/staff/play-reports/" + selected.id + "/claim")}>Claim report</button>
                        <div className="field"><label htmlFor="report-reason-code">Reason code</label><input id="report-reason-code" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} /></div>
                        <div className="field"><label htmlFor="report-note">Finding / decision note</label><textarea id="report-note" value={note} onChange={(event) => setNote(event.target.value)} /></div>
                        <div className="btn-row">
                          <button className="btn secondary" disabled={actionBusy || !note.trim() || detail.assignedToCurrentStaff !== true} onClick={() => void runAction("report-finding", "/api/v1/staff/play-reports/" + selected.id + "/findings", { reasonCode, note, evidence: {} })}>Record finding</button>
                          <button className="btn secondary" disabled={actionBusy || !note.trim() || detail.assignedToCurrentStaff !== true} onClick={() => void runAction("report-dismiss", "/api/v1/staff/play-reports/" + selected.id + "/dismiss", { reasonCode, note })}>Dismiss report</button>
                        </div>
                        <div className="field"><label htmlFor="report-totp">Authenticator code (required for takedown)</label><input id="report-totp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totpCode} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></div>
                        <button className="btn danger" disabled={actionBusy || !note.trim() || detail.assigned !== true || detail.assignedToCurrentStaff === true} onClick={() => void runAction("report-takedown", "/api/v1/staff/play-reports/" + selected.id + "/takedown", { reasonCode, note }, "globe.play.listing.takedown")}>Execute listing takedown</button>
                      </div>
                    </>
                  ) : null}

                  {queue === "takedowns" ? (
                    <div className="detail-section">
                      <h3>Enforcement record · Read only</h3>
                      <p className="detail-value">This queue records completed takedown decisions. Restoration is intentionally unavailable until the approved counter-notice, legal review, two-person approval and download-authorization recovery path are implemented and verified.</p>
                      <div className="detail-grid">
                        <div className="detail-cell"><div className="detail-label">Takedown committed</div><div className="detail-value">{dateLabel(detail.takedownAt)}</div></div>
                        <div className="detail-cell"><div className="detail-label">Restoration timestamp</div><div className="detail-value">{detail.restoredAt ? dateLabel(detail.restoredAt) : "Not restored"}</div></div>
                      </div>
                      <div className="detail-label" style={{ marginTop: 12 }}>Original report details</div>
                      <p className="detail-value">{value(detail.details, "No additional report details.")}</p>
                    </div>
                  ) : null}

                  {selectedEvents.length > 0 ? (
                    <div className="detail-section">
                      <h3>Append-only case history</h3>
                      {selectedEvents.map((event, index) => (
                        <div className="event" key={value(event.id, String(index))}>
                          <div className="event-title">{value(event.eventType, "Case event")}</div>
                          <div className="event-meta">{dateLabel(event.createdAt)} · {value(event.reasonCode, "No reason code")}</div>
                          {typeof event.note === "string" ? <div className="detail-value">{event.note}</div> : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : <div className="empty">Select a case to inspect its details.</div>}
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
