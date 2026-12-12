"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { usePortalLocale, tx } from "@/components/locale";
import { authClient } from "@/lib/auth-client";
import { developerApi } from "@/lib/api";

type Organization = {
  id: string;
  slug: string;
  displayName: string;
  status: string;
  verificationStatus: string;
  createdAt: string;
  role: string;
};

type Workspace = {
  organization: Organization & {
    description: string | null;
    websiteUrl: string | null;
    supportEmail: string | null;
  };
  members: Array<{
    canonicalUserId: string;
    displayName: string;
    role: string;
    status: string;
    createdAt: string;
  }>;
  invitations: Array<{
    id: string;
    email: string;
    role: string;
    expiresAt: string;
    createdAt: string;
    canRevoke: boolean;
  }>;
};

function friendlyError(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function PortalShell({ children }: { children: ReactNode }) {
  const { data: session, isPending } = authClient.useSession();
  const { locale, setLocale } = usePortalLocale();
  return (
    <div className="portal">
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="logo" href="/">
            <span className="logo-mark">G</span>
            <span>Globe Play <span style={{ color: "#8793a8", fontWeight: 500 }}>Developers</span></span>
          </Link>
          <nav className="top-nav" aria-label="Main navigation">
            <Link href="/">{tx(locale, "Organizations", "组织")}</Link>
            <Link href="/organizations/new">{tx(locale, "Create organization", "创建组织")}</Link>
          </nav>
          <div className="top-actions">
            <button className="btn secondary small" type="button" onClick={() => setLocale(locale === "en" ? "zh-CN" : "en")}>{locale === "en" ? "简体中文" : "English"}</button>
            {session?.user?.email ? <span className="user-email">{session.user.email}</span> : null}
            {!isPending && session ? (
              <button className="btn secondary small" onClick={() => void authClient.signOut()}>Sign out</button>
            ) : !isPending ? (
              <Link className="btn secondary small" href="/login">Sign in</Link>
            ) : null}
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}

export function AuthForm({ mode = "login", embedded = false }: { mode?: "login" | "register"; embedded?: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const isRegister = mode === "register";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (isRegister) {
        const result = await authClient.signUp.email({ name: name.trim(), email: email.trim(), password });
        if (result.error) throw new Error(result.error.message ?? "Registration could not be completed.");
        setNotice("Your account was created. Check your email and complete verification before signing in.");
      } else {
        const result = await authClient.signIn.email({ email: email.trim(), password });
        if (result.error) throw new Error(result.error.message ?? "Sign-in failed.");
        if (embedded) {
          setNotice("Signed in. You can now accept the invitation.");
        } else {
          router.replace("/");
          router.refresh();
        }
      }
    } catch (caught) {
      setError(friendlyError(caught));
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <form className="form" onSubmit={submit}>
      {isRegister ? <div className="field"><label htmlFor="name">Full name</label><input id="name" autoComplete="name" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></div> : null}
      <div className="field"><label htmlFor={embedded ? "invite-email" : "email"}>Email</label><input id={embedded ? "invite-email" : "email"} type="email" autoComplete="email" required maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} /></div>
      <div className="field"><label htmlFor={embedded ? "invite-password" : "password"}>Password</label><input id={embedded ? "invite-password" : "password"} type="password" autoComplete={isRegister ? "new-password" : "current-password"} required minLength={12} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} /></div>
      {error ? <div className="error" role="alert">{error}</div> : null}
      {notice ? <div className="notice" role="status">{notice}</div> : null}
      <button className="btn" type="submit" disabled={busy}>{busy ? "Please wait…" : isRegister ? "Create account" : "Sign in"}</button>
    </form>
  );

  if (embedded) return form;
  return (
    <PortalShell>
      <main className="auth-wrap">
        <section className="auth-card">
          <div className="eyebrow">Globe Play Developer Console</div>
          <h1>{isRegister ? "Create your developer account" : "Welcome back"}</h1>
          <p className="lead">{isRegister ? "Create a BrightGlobe account to manage your publisher organization." : "Sign in to manage your publisher organizations and team."}</p>
          <div style={{ height: 22 }} />
          {form}
          <div className="auth-foot">
            {isRegister ? <>Already registered? <Link className="text-link" href="/login">Sign in</Link></> : <>New to Globe Play? <Link className="text-link" href="/register">Create an account</Link></>}
          </div>
          <p className="muted" style={{ marginTop: 18, textAlign: "center" }}>Email verification is required for sensitive ownership actions.</p>
        </section>
      </main>
    </PortalShell>
  );
}

export function Dashboard() {
  const { data: session, isPending } = authClient.useSession();
  const [organizations, setOrganizations] = useState<Organization[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function loadOrganizations() {
    setLoading(true);
    setError("");
    try {
      const result = await developerApi<Organization[]>("/developers");
      setOrganizations(result);
    } catch (caught) {
      setError(friendlyError(caught));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (session?.user?.id) void loadOrganizations();
    else setOrganizations(null);
  }, [session?.user?.id]);

  return (
    <PortalShell>
      <main className="container">
        <div className="page-head">
          <div><div className="eyebrow">Publisher workspace</div><h1>Organizations</h1><p className="lead">Manage your publisher teams, invitations and ownership.</p></div>
          {session ? <Link className="btn" href="/organizations/new">Create organization</Link> : null}
        </div>
        {isPending ? <div className="card muted">Checking your BrightGlobe session…</div> : !session ? (
          <div className="card" style={{ maxWidth: 620 }}>
            <h2>Sign in to continue</h2>
            <p className="lead">Your developer organizations and team information are private to your account.</p>
            <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
              <Link className="btn" href="/login">Sign in</Link><Link className="btn secondary" href="/register">Create account</Link>
            </div>
          </div>
        ) : (
          <section className="card">
            <div className="card-head"><div><h2>Your organizations</h2><p className="muted">Only organizations where you have an active membership are shown.</p></div><button className="btn secondary small" onClick={() => void loadOrganizations()} disabled={loading}>Refresh</button></div>
            {error ? <div className="error" role="alert">{error}</div> : null}
            {loading && organizations === null ? <p className="muted">Loading organizations…</p> : organizations?.length ? (
              <div className="list">{organizations.map((organization) => (
                <Link className="list-item" href={"/organizations/" + organization.id} key={organization.id}>
                  <div><div className="item-title">{organization.displayName}</div><div className="item-meta">{organization.slug} · {organization.role.replace(/_/g, " ")}</div></div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}><span className="pill gray">{organization.status}</span><span aria-hidden="true">→</span></div>
                </Link>
              ))}</div>
            ) : !loading ? <div className="empty">You have not joined a developer organization yet.<br />Create one to start managing your publisher profile and team.<div style={{ marginTop: 16 }}><Link className="btn" href="/organizations/new">Create your organization</Link></div></div> : null}
          </section>
        )}
      </main>
    </PortalShell>
  );
}

export function CreateOrganizationForm() {
  const { data: session, isPending } = authClient.useSession();
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await developerApi<{ id: string }>("/developers", {
        method: "POST",
        body: JSON.stringify({
          displayName,
          slug,
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(websiteUrl.trim() ? { websiteUrl: websiteUrl.trim() } : {}),
          ...(supportEmail.trim() ? { supportEmail: supportEmail.trim() } : {})
        })
      });
      router.push("/organizations/" + result.id);
      router.refresh();
    } catch (caught) {
      setError(friendlyError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PortalShell>
      <main className="container" style={{ maxWidth: 820 }}>
        <div className="breadcrumb"><Link href="/">Organizations</Link><span>/</span><span>Create organization</span></div>
        <div className="page-head"><div><div className="eyebrow">Publisher onboarding</div><h1>Create an organization</h1><p className="lead">Create your publisher workspace. You will become its first Owner.</p></div></div>
        {!isPending && !session ? <div className="card"><p className="lead">Sign in before creating an organization.</p><Link className="btn" href="/login" style={{ marginTop: 16 }}>Sign in</Link></div> : (
          <form className="card form" onSubmit={submit}>
            <div className="field"><label htmlFor="displayName">Organization name</label><input id="displayName" required minLength={1} maxLength={120} value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Example Studio" /></div>
            <div className="field"><label htmlFor="slug">Public organization slug</label><input id="slug" required minLength={3} maxLength={100} pattern="[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*" value={slug} onChange={(event) => setSlug(event.target.value.toLowerCase())} placeholder="example-studio" /><span className="muted">3–100 letters, numbers or single hyphens. The slug is reserved for your publisher profile.</span></div>
            <div className="field"><label htmlFor="description">Description <span className="muted">(optional)</span></label><textarea id="description" maxLength={5000} value={description} onChange={(event) => setDescription(event.target.value)} /></div>
            <div className="form-row">
              <div className="field"><label htmlFor="websiteUrl">Website <span className="muted">(HTTPS)</span></label><input id="websiteUrl" type="url" value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} placeholder="https://example.com" /></div>
              <div className="field"><label htmlFor="supportEmail">Support email</label><input id="supportEmail" type="email" value={supportEmail} onChange={(event) => setSupportEmail(event.target.value)} placeholder="support@example.com" /></div>
            </div>
            {error ? <div className="error" role="alert">{error}</div> : null}
            <div className="security-note">Your organization starts in Pending status. Publisher verification and app ownership checks are separate review steps.</div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}><Link className="btn secondary" href="/">Cancel</Link><button className="btn" disabled={busy || isPending || !session}>{busy ? "Creating…" : "Create organization"}</button></div>
          </form>
        )}
      </main>
    </PortalShell>
  );
}

export function OrganizationWorkspace({ developerId }: { developerId: string }) {
  const { data: session, isPending } = authClient.useSession();
  const { locale } = usePortalLocale();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("release_manager");
  const [ownerEmail, setOwnerEmail] = useState("");

  async function load() {
    setError("");
    try {
      const result = await developerApi<Workspace>("/developers/" + encodeURIComponent(developerId));
      setWorkspace(result);
    } catch (caught) {
      setError(friendlyError(caught));
    }
  }

  useEffect(() => {
    if (session?.user?.id) void load();
  }, [session?.user?.id, developerId]);

  async function createInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await developerApi("/developers/" + encodeURIComponent(developerId) + "/invitations", {
        method: "POST", body: JSON.stringify({ email: inviteEmail, role: inviteRole })
      });
      setInviteEmail("");
      setNotice("Invitation email sent.");
      await load();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  async function transferOwner(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await developerApi("/developers/" + encodeURIComponent(developerId) + "/owner-transfer", {
        method: "POST", body: JSON.stringify({ email: ownerEmail })
      });
      setOwnerEmail("");
      setNotice("Ownership transfer invitation sent. Ownership changes only after the recipient accepts.");
      await load();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  async function revokeInvitation(invitationId: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      await developerApi("/developers/" + encodeURIComponent(developerId) + "/invitations/" + encodeURIComponent(invitationId), { method: "DELETE" });
      setNotice("Invitation revoked.");
      await load();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  const role = workspace?.organization.role;
  const canManage = role === "owner" || role === "admin";
  const canViewAnalytics = role === "owner" || role === "admin" || role === "analyst";

  return (
    <PortalShell>
      <main className="container">
        <div className="breadcrumb"><Link href="/">Organizations</Link><span>/</span><span>Workspace</span></div>
        {isPending ? <div className="card muted">Checking your session…</div> : !session ? <div className="card"><p className="lead">Sign in to open this organization workspace.</p><Link className="btn" href="/login" style={{ marginTop: 16 }}>Sign in</Link></div> : (
          <>
            {error ? <div className="error" role="alert" style={{ marginBottom: 18 }}>{error}</div> : null}
            {notice ? <div className="notice" role="status" style={{ marginBottom: 18 }}>{notice}</div> : null}
            {workspace ? <>
              <div className="page-head"><div><div className="eyebrow">Developer organization</div><h1>{workspace.organization.displayName}</h1><p className="lead">{workspace.organization.slug} · {workspace.organization.websiteUrl ?? "No website added"}</p></div><div style={{ display: "grid", gap: 8, justifyItems: "end" }}>{canViewAnalytics ? <Link className="btn secondary small" href={"/organizations/" + developerId + "/analytics"}>{tx(locale, "Developer analytics", "开发者分析")}</Link> : null}<span className="pill gray">{workspace.organization.status}</span><span className="muted">Your role: <strong>{role?.replace(/_/g, " ")}</strong></span></div></div>
              <div className="grid">
                <div className="stack">
                  <DeveloperAppsPanel developerId={developerId} role={role ?? ""} />
                  <section className="card">
                    <div className="card-head"><div><h2>Team members</h2><p className="muted">{workspace.members.length} active member(s)</p></div></div>
                    <div className="list">{workspace.members.map((member) => <div className="list-item" key={member.canonicalUserId}><div><div className="item-title">{member.displayName}</div><div className="item-meta">Joined {new Date(member.createdAt).toLocaleDateString()}</div></div><span className="pill">{member.role.replace(/_/g, " ")}</span></div>)}</div>
                  </section>
                  {canManage ? <section className="card">
                    <div className="card-head"><div><h2>Pending invitations</h2><p className="muted">Only organization Owners and Admins can see invitee email addresses.</p></div></div>
                    {workspace.invitations.length ? <div className="list">{workspace.invitations.map((invitation) => <div className="list-item" key={invitation.id}><div><div className="item-title">{invitation.email}</div><div className="item-meta">{invitation.role.replace(/_/g, " ")} · expires {new Date(invitation.expiresAt).toLocaleDateString()}</div></div>{invitation.canRevoke ? <button className="btn danger small" disabled={busy} onClick={() => void revokeInvitation(invitation.id)}>Revoke</button> : <span className="pill gray">Awaiting recipient</span>}</div>)}</div> : <div className="empty">There are no pending invitations.</div>}
                  </section> : null}
                  {role === "owner" ? <section className="card">
                    <h2>Transfer ownership</h2><p className="muted">The recipient must sign in with the invited verified email and explicitly accept. You remain Owner until that happens.</p>
                    <form className="form" onSubmit={transferOwner} style={{ marginTop: 16 }}><div className="field"><label htmlFor="ownerEmail">New Owner email</label><input id="ownerEmail" type="email" required value={ownerEmail} onChange={(event) => setOwnerEmail(event.target.value)} /></div><button className="btn secondary" disabled={busy || !session.user.emailVerified}>Send ownership transfer</button>{!session.user.emailVerified ? <span className="muted">Verify your account email before initiating an ownership transfer.</span> : null}</form>
                  </section> : null}
                </div>
                <aside className="stack">
                  {canManage ? <section className="card">
                    <h2>Invite a team member</h2><p className="muted">Invitations expire after seven days. Owner is assigned only through the separate transfer process.</p>
                    <form className="form" onSubmit={createInvitation} style={{ marginTop: 16 }}>
                      <div className="field"><label htmlFor="inviteEmail">Email address</label><input id="inviteEmail" type="email" required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} /></div>
                      <div className="field"><label htmlFor="inviteRole">Organization role</label><select id="inviteRole" value={inviteRole} onChange={(event) => setInviteRole(event.target.value)}><option value="admin">Admin</option><option value="release_manager">Release Manager</option><option value="analyst">Analyst</option><option value="support_readonly">Support (read-only)</option></select></div>
                      <button className="btn" disabled={busy}>Send invitation</button>
                    </form>
                  </section> : null}
                  <section className="card"><h2>Publisher status</h2><p className="muted">Organization: <strong>{workspace.organization.status}</strong><br />Verification: <strong>{workspace.organization.verificationStatus}</strong></p><div className="security-note" style={{ marginTop: 14 }}>Organization creation does not automatically verify publisher identity or app ownership. Those checks are handled separately.</div></section>
                </aside>
              </div>
            </> : <div className="card muted">Loading organization workspace…</div>}
          </>
        )}
      </main>
    </PortalShell>
  );
}

export function InvitationAcceptance() {
  const { data: session, isPending } = authClient.useSession();
  const router = useRouter();
  const tokenRef = useRef(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (tokenRef.current) return;
    tokenRef.current = true;
    const fragment = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash;
    const found = new URLSearchParams(fragment).get("token") ?? "";
    // Remove the raw invitation token from the visible URL and browser history immediately.
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    if (/^[a-f0-9]{64}$/i.test(found)) setToken(found);
    else setError("This invitation link is invalid or incomplete.");
  }, []);

  async function accept() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await developerApi<{ developerId: string; role: string; ownerTransferred: boolean }>("/invitations/accept", {
        method: "POST", body: JSON.stringify({ token })
      });
      setToken("");
      setNotice(result.ownerTransferred ? "Ownership transfer accepted." : "You joined the developer organization.");
      router.replace("/organizations/" + result.developerId);
      router.refresh();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  return (
    <PortalShell>
      <main className="auth-wrap">
        <section className="auth-card">
          <div className="eyebrow">Developer invitation</div>
          <h1>Join an organization</h1>
          <p className="lead">Accepting an invitation requires a verified BrightGlobe email session matching the address the invitation was sent to.</p>
          <div style={{ height: 20 }} />
          {error ? <div className="error" role="alert">{error}</div> : null}
          {notice ? <div className="notice" role="status">{notice}</div> : null}
          {isPending ? <p className="muted">Checking your sign-in…</p> : !session ? <>
            <h2>Sign in to accept</h2>
            <AuthForm mode="login" embedded />
            <p className="muted" style={{ marginTop: 14 }}>If you do not have a verified account yet, register and verify your email first, then reopen the invitation from the original email.</p>
          </> : token ? <>
            <div className="security-note">Signed in as <strong>{session.user.email}</strong>. The server will verify that this email matches the invitation.</div>
            <button className="btn" style={{ width: "100%", marginTop: 18 }} onClick={() => void accept()} disabled={busy}>{busy ? "Accepting…" : "Accept invitation"}</button>
          </> : <p className="muted">No invitation token is available. Reopen the original invitation email link.</p>}
        </section>
      </main>
    </PortalShell>
  );
}


type AppPlatform = "android" | "ios" | "web" | "windows" | "macos" | "linux";
type AppDeviceFamily = "phone" | "tablet" | "desktop" | "tv" | "wearable" | "automotive";
type AppPlatformTarget = {
  platform: AppPlatform; architecture: "universal" | "arm64" | "x64" | "arm32";
  minimumOsVersion: string | null; maximumOsVersion?: string | null; deviceFamilies: AppDeviceFamily[];
  availabilityStatus: "available" | "unavailable" | "planned"; regionAllowlist: string[];
};
type AppCategory = { id: string; slug: string; parentId: string | null; name: string | null; sortOrder: number };
type AppListItem = {
  id: string; slug: string; appType: "app" | "game"; status: string;
  createdAt: string; updatedAt: string;
  localizations: Array<{ locale: string; name: string; status: string; revisionNumber: number }>;
};
type AppLocalization = {
  id: string; revisionNumber: number; locale: string; name: string; tagline: string | null;
  description: string; websiteUrl: string | null; privacyPolicyUrl: string | null; supportUrl: string | null;
  status: string; categories: Array<{ id: string; slug: string }>; platforms: AppPlatform[];
  contentRating: string | null; privacyDisclosure: Record<string, unknown>; rightsConfirmed: boolean; platformTargets: AppPlatformTarget[];
};
type AppDetail = {
  id: string; developerId: string; slug: string; appType: "app" | "game"; status: string;
  slugLockedAt: string | null; createdAt: string; updatedAt: string; localizations: AppLocalization[];
};
type AppVersion = {
  id: string; platform: string; versionName: string; packageIdentifier: string | null; versionCode: string | null;
  status: string; createdAt: string; updatedAt: string;
};
type UploadedArtifactPart = { partNumber: number; etag: string; sizeBytes: number };
type UploadedListingMediaPart = { partNumber: number; etag: string; sizeBytes: number };
type ListingRevisionMedia = {
  id: string; revisionId: string; mediaType: "icon" | "screenshot" | "banner" | "video";
  objectVersionId: string; altText: string; sortOrder: number; detectedMime: string | null;
  sizeBytes: number | null; scanStatus: string; attachable: boolean;
};
type ListingMediaUploadSession = {
  id: string; objectVersionId: string; status: string; expectedSizeBytes: number;
  expectedPartCount?: number; partSizeBytes?: number; expiresAt: string; completedAt?: string | null;
  createdAt?: string; declaredMime?: string; uploadedParts?: UploadedListingMediaPart[];
  scanStatus?: string; attachable?: boolean;
};
type ArtifactUploadSession = {
  id: string; status: string; originalFileName: string; expectedSizeBytes: number;
  claimedSha256: string | null; uploadedSizeBytes: number | null;
  expiresAt: string; completedAt: string | null; createdAt: string;
};
const appPlatforms: AppPlatform[] = ["android", "ios", "web", "windows", "macos", "linux"];
const appDeviceFamilies: AppDeviceFamily[] = ["phone", "tablet", "desktop", "tv", "wearable", "automotive"];
const platformDeviceFamilies: Record<AppPlatform, AppDeviceFamily[]> = {
  android: ["phone", "tablet", "tv", "wearable", "automotive"],
  ios: ["phone", "tablet"], web: ["phone", "tablet", "desktop"],
  windows: ["desktop", "tablet"], macos: ["desktop"], linux: ["desktop"]
};
function buildPlatformTargets(platforms: AppPlatform[], selectedFamilies: AppDeviceFamily[]): AppPlatformTarget[] {
  return platforms.map((platform) => ({
    platform, architecture: "universal", minimumOsVersion: null, maximumOsVersion: null,
    deviceFamilies: selectedFamilies.filter((family) => platformDeviceFamilies[platform].includes(family)),
    availabilityStatus: "available", regionAllowlist: []
  }));
}
function parsePrivacyDisclosure(value: string): Record<string, unknown> | undefined {
  if (!value.trim()) return undefined;
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Privacy disclosure must be a JSON object.");
  return parsed as Record<string, unknown>;
}

async function loadCategories(developerId: string, locale: string) {
  return developerApi<AppCategory[]>("/developers/" + encodeURIComponent(developerId) + "/categories?locale=" + encodeURIComponent(locale));
}

function CategoryPicker({ categories, selected, onChange, disabled = false }: {
  categories: AppCategory[]; selected: string[]; onChange: (ids: string[]) => void; disabled?: boolean;
}) {
  const { locale } = usePortalLocale();
  const label = (category: AppCategory) => category.name || category.slug;
  return (
    <div className="choice-grid">
      {categories.length ? categories.map((category) => {
        const checked = selected.includes(category.id);
        return <label className="choice" key={category.id}>
          <input type="checkbox" checked={checked} disabled={disabled || (!checked && selected.length >= 3)} onChange={() => onChange(checked ? selected.filter((id) => id !== category.id) : [...selected, category.id])} />
          <span>{label(category)}</span>
        </label>;
      }) : <p className="muted">{tx(locale, "The platform category catalogue is not configured yet. You can save this draft and select categories later.", "平台分类目录尚未配置。你可以先保存草稿，之后再选择分类。")}</p>}
    </div>
  );
}

function PlatformPicker({ selected, onChange, disabled = false }: {
  selected: AppPlatform[]; onChange: (platforms: AppPlatform[]) => void; disabled?: boolean;
}) {
  const { locale } = usePortalLocale();
  const names: Record<AppPlatform, string> = {
    android: "Android", ios: "iOS / iPadOS", web: "Web", windows: "Windows", macos: "macOS", linux: "Linux"
  };
  return <div className="choice-grid">
    {appPlatforms.map((platform) => <label className="choice" key={platform}>
      <input type="checkbox" checked={selected.includes(platform)} disabled={disabled} onChange={() => onChange(selected.includes(platform) ? selected.filter((item) => item !== platform) : [...selected, platform])} />
      <span>{names[platform]}</span>
    </label>)}
    <span className="muted full-row">{tx(locale, "Platform selection describes compatibility. It does not authorize Globe-hosted binary distribution.", "平台选择仅表示兼容性，不代表 Globe 获准托管该平台的安装包。")}</span>
  </div>;
}

function DeviceFamilyPicker({ selected, onChange, disabled = false }: {
  selected: AppDeviceFamily[]; onChange: (families: AppDeviceFamily[]) => void; disabled?: boolean;
}) {
  const { locale } = usePortalLocale();
  const names: Record<AppDeviceFamily, string> = {
    phone: "Phone", tablet: "Tablet", desktop: "Desktop", tv: "TV", wearable: "Wearable", automotive: "Automotive"
  };
  return <div className="choice-grid">
    {appDeviceFamilies.map((family) => <label className="choice" key={family}>
      <input type="checkbox" checked={selected.includes(family)} disabled={disabled}
        onChange={() => onChange(selected.includes(family) ? selected.filter((item) => item !== family) : [...selected, family])} />
      <span>{names[family]}</span>
    </label>)}
    <span className="muted full-row">{tx(locale, "Choose only device families your app actually supports. Each selected platform receives the compatible subset.", "只选择应用实际支持的设备类型。每个平台只会保存与其兼容的设备类型。")}</span>
  </div>;
}

export function DeveloperAppsPanel({ developerId, role }: { developerId: string; role: string }) {
  const { locale } = usePortalLocale();
  const [apps, setApps] = useState<AppListItem[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const canCreate = ["owner", "admin", "release_manager"].includes(role);
  async function load() {
    setLoading(true); setError("");
    try { setApps(await developerApi<AppListItem[]>("/developers/" + encodeURIComponent(developerId) + "/apps")); }
    catch (caught) { setError(friendlyError(caught)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [developerId]);
  return <section className="card">
    <div className="card-head">
      <div><h2>{tx(locale, "Apps & games", "应用与游戏")}</h2><p className="muted">{tx(locale, "Manage app identity and localized store listings.", "管理应用身份和多语言商店资料。")}</p></div>
      <div className="inline-actions">
        <button className="btn secondary small" onClick={() => void load()} disabled={loading}>{tx(locale, "Refresh", "刷新")}</button>
        {canCreate ? <Link className="btn small" href={"/organizations/" + developerId + "/apps/new"}>{tx(locale, "Create app", "创建应用")}</Link> : null}
      </div>
    </div>
    {error ? <div className="error" role="alert">{error}</div> : null}
    {loading && apps === null ? <p className="muted">{tx(locale, "Loading apps…", "正在加载应用…")}</p> : apps?.length ? <div className="list">
      {apps.map((app) => <Link className="list-item" href={"/organizations/" + developerId + "/apps/" + app.id} key={app.id}>
        <div><div className="item-title">{app.localizations.find((item) => item.locale === locale)?.name || app.localizations[0]?.name || app.slug}</div>
          <div className="item-meta">{app.slug} · {app.appType.toUpperCase()} · {app.localizations.map((item) => item.locale).join(", ")}</div></div>
        <div className="inline-actions"><span className="pill gray">{app.status}</span><span aria-hidden="true">→</span></div>
      </Link>)}
    </div> : !loading ? <div className="empty">{tx(locale, "No apps or games yet.", "还没有应用或游戏。")}{canCreate ? <div style={{ marginTop: 14 }}><Link className="btn" href={"/organizations/" + developerId + "/apps/new"}>{tx(locale, "Create your first app", "创建第一个应用")}</Link></div> : null}</div> : null}
  </section>;
}

export function CreateAppForm({ developerId }: { developerId: string }) {
  const { data: session, isPending } = authClient.useSession();
  const { locale } = usePortalLocale();
  const router = useRouter();
  const [slug, setSlug] = useState("");
  const [appType, setAppType] = useState<"app" | "game">("app");
  const [platforms, setPlatforms] = useState<AppPlatform[]>(["android", "ios"]);
  const [deviceFamilies, setDeviceFamilies] = useState<AppDeviceFamily[]>([]);
  const [contentRating, setContentRating] = useState("everyone");
  const [privacyDisclosureJson, setPrivacyDisclosureJson] = useState("");
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [categories, setCategories] = useState<AppCategory[]>([]);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [enName, setEnName] = useState(""); const [enTagline, setEnTagline] = useState(""); const [enDescription, setEnDescription] = useState("");
  const [zhName, setZhName] = useState(""); const [zhTagline, setZhTagline] = useState(""); const [zhDescription, setZhDescription] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState(""); const [privacyPolicyUrl, setPrivacyPolicyUrl] = useState(""); const [supportUrl, setSupportUrl] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { if (session?.user?.id) void loadCategories(developerId, locale).then(setCategories).catch((caught) => setError(friendlyError(caught))); }, [session?.user?.id, developerId, locale]);
  function togglePlatform(platform: AppPlatform) { setPlatforms((current) => current.includes(platform) ? current.filter((item) => item !== platform) : [...current, platform]); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    let privacyDisclosure: Record<string, unknown> | undefined;
    try { privacyDisclosure = parsePrivacyDisclosure(privacyDisclosureJson); }
    catch (caught) { setError(friendlyError(caught)); setBusy(false); return; }
    const compliance = { contentRating, rightsConfirmed, ...(privacyDisclosure ? { privacyDisclosure } : {}) };
    const platformTargets = buildPlatformTargets(platforms, deviceFamilies);
    const localizations = [
      ...(enName.trim() && enDescription.trim() ? [{ locale: "en", name: enName, tagline: enTagline || null, description: enDescription, websiteUrl: websiteUrl || null, privacyPolicyUrl: privacyPolicyUrl || null, supportUrl: supportUrl || null, ...compliance }] : []),
      ...(zhName.trim() && zhDescription.trim() ? [{ locale: "zh-CN", name: zhName, tagline: zhTagline || null, description: zhDescription, websiteUrl: websiteUrl || null, privacyPolicyUrl: privacyPolicyUrl || null, supportUrl: supportUrl || null, ...compliance }] : [])
    ];
    if (!localizations.length) { setError(tx(locale, "Complete at least one language listing with a name and description.", "至少填写一种语言的应用名称和介绍。")); setBusy(false); return; }
    if (!platforms.length) { setError(tx(locale, "Select at least one platform.", "至少选择一个平台。")); setBusy(false); return; }
    try {
      const created = await developerApi<{ id: string }>("/developers/" + encodeURIComponent(developerId) + "/apps", {
        method: "POST", body: JSON.stringify({ slug, appType, platforms, platformTargets, categoryIds, localizations })
      });
      router.push("/organizations/" + developerId + "/apps/" + created.id); router.refresh();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }
  return <PortalShell><main className="container narrow">
    <div className="breadcrumb"><Link href={"/organizations/" + developerId}>Organization</Link><span>/</span><span>{tx(locale, "Create app", "创建应用")}</span></div>
    <div className="page-head"><div><div className="eyebrow">Globe Play · Publisher</div><h1>{tx(locale, "Create an app or game", "创建应用或游戏")}</h1><p className="lead">{tx(locale, "Start with a private draft. Nothing is published until a later review and release workflow.", "先创建私有草稿。后续完成审核和发布流程前，内容不会公开。")}</p></div></div>
    {!isPending && !session ? <div className="card"><p className="lead">{tx(locale, "Sign in to create an app.", "登录后才能创建应用。")}</p><Link className="btn" href="/login">{tx(locale, "Sign in", "登录")}</Link></div> : <form className="stack" onSubmit={submit}>
      <section className="card form">
        <h2>{tx(locale, "App identity", "应用基本信息")}</h2>
        <div className="form-row">
          <div className="field"><label htmlFor="app-type">{tx(locale, "Type", "类型")}</label><select id="app-type" value={appType} onChange={(event) => setAppType(event.target.value as "app" | "game")}><option value="app">{tx(locale, "App", "应用")}</option><option value="game">{tx(locale, "Game", "游戏")}</option></select></div>
          <div className="field"><label htmlFor="app-slug">Slug</label><input id="app-slug" required minLength={3} maxLength={140} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={slug} onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-"))} placeholder="example-game" /><span className="muted">{tx(locale, "Unique public identifier; locked after first publication.", "全局唯一标识；首次发布后不可修改。")}</span></div>
        </div>
        <div className="field"><label>{tx(locale, "Supported platforms", "支持的平台")}</label><PlatformPicker selected={platforms} onChange={setPlatforms} /></div>
          <div className="field"><label>{tx(locale, "Supported device families", "支持的设备类型")}</label><DeviceFamilyPicker selected={deviceFamilies} onChange={setDeviceFamilies} /></div>
        <div className="field"><label>{tx(locale, "Supported device families", "支持的设备类型")}</label><DeviceFamilyPicker selected={deviceFamilies} onChange={setDeviceFamilies} /></div>
        <div className="field"><label>{tx(locale, "Categories (up to 3)", "分类（最多 3 个）")}</label><CategoryPicker categories={categories} selected={categoryIds} onChange={setCategoryIds} /></div>
          <div className="field"><label htmlFor="edit-content-rating">{tx(locale, "Content rating", "内容分级")}</label><select id="edit-content-rating" value={contentRating} onChange={(event) => setContentRating(event.target.value)}><option value="everyone">Everyone</option><option value="everyone_10_plus">Everyone 10+</option><option value="teen">Teen</option><option value="mature_17_plus">Mature 17+</option><option value="adults_only_18_plus">Adults only 18+</option><option value="unrated">Unrated</option></select></div>
          <label className="choice"><input type="checkbox" checked={rightsConfirmed} onChange={(event) => setRightsConfirmed(event.target.checked)} /><span>{tx(locale, "I confirm that I own or have all required rights and licenses for this app and every submitted asset.", "我确认拥有此应用及所有提交素材所需的权利或授权。")}</span></label>
          <div className="field"><label htmlFor="edit-privacy-disclosure-json">{tx(locale, "Privacy/data disclosure (JSON)", "隐私与数据收集声明（JSON）")}</label><textarea id="edit-privacy-disclosure-json" rows={8} value={privacyDisclosureJson} onChange={(event) => setPrivacyDisclosureJson(event.target.value)} placeholder={'{"schemaVersion":1,"dataCollected":[],"dataNotCollectedDeclaration":true,"securityPractices":{"encryptedInTransit":true,"deletionRequestAvailable":true}}'} /></div>
      </section>
      <section className="card form">
        <h2>{tx(locale, "English listing", "英文资料")}</h2>
        <div className="field"><label htmlFor="en-name">{tx(locale, "App name", "应用名称")}</label><input id="en-name" maxLength={160} value={enName} onChange={(event) => setEnName(event.target.value)} /></div>
        <div className="field"><label htmlFor="en-tagline">{tx(locale, "Short description", "简短介绍")}</label><input id="en-tagline" maxLength={240} value={enTagline} onChange={(event) => setEnTagline(event.target.value)} /></div>
        <div className="field"><label htmlFor="en-description">{tx(locale, "Full description", "完整介绍")}</label><textarea id="en-description" required={!(zhName.trim() && zhDescription.trim())} maxLength={20000} value={enDescription} onChange={(event) => setEnDescription(event.target.value)} /></div>
      </section>
      <section className="card form">
        <h2>{tx(locale, "简体中文资料", "简体中文资料")}</h2>
        <div className="field"><label htmlFor="zh-name">{tx(locale, "App name", "应用名称")}</label><input id="zh-name" maxLength={160} value={zhName} onChange={(event) => setZhName(event.target.value)} /></div>
        <div className="field"><label htmlFor="zh-tagline">{tx(locale, "Short description", "简短介绍")}</label><input id="zh-tagline" maxLength={240} value={zhTagline} onChange={(event) => setZhTagline(event.target.value)} /></div>
        <div className="field"><label htmlFor="zh-description">{tx(locale, "Full description", "完整介绍")}</label><textarea id="zh-description" required={!(enName.trim() && enDescription.trim())} maxLength={20000} value={zhDescription} onChange={(event) => setZhDescription(event.target.value)} /></div>
      </section>
      <section className="card form">
        <h2>{tx(locale, "Content rating and privacy declarations", "内容分级与隐私声明")}</h2>
        <div className="field"><label htmlFor="content-rating">{tx(locale, "Content rating", "内容分级")}</label>
          <select id="content-rating" value={contentRating} onChange={(event) => setContentRating(event.target.value)}>
            <option value="everyone">Everyone</option><option value="everyone_10_plus">Everyone 10+</option><option value="teen">Teen</option><option value="mature_17_plus">Mature 17+</option><option value="adults_only_18_plus">Adults only 18+</option><option value="unrated">Unrated</option>
          </select>
        </div>
        <label className="choice"><input type="checkbox" checked={rightsConfirmed} onChange={(event) => setRightsConfirmed(event.target.checked)} />
          <span>{tx(locale, "I confirm that I own or have all required rights and licenses for this app and every submitted asset.", "我确认拥有此应用及所有提交素材所需的权利或授权。")}</span>
        </label>
        <div className="field"><label htmlFor="privacy-disclosure-json">{tx(locale, "Privacy/data disclosure (JSON)", "隐私与数据收集声明（JSON）")}</label>
          <textarea id="privacy-disclosure-json" rows={8} value={privacyDisclosureJson} onChange={(event) => setPrivacyDisclosureJson(event.target.value)} placeholder={'{"schemaVersion":1,"dataCollected":[],"dataNotCollectedDeclaration":true,"securityPractices":{"encryptedInTransit":true,"deletionRequestAvailable":true}}'} />
          <span className="muted">{tx(locale, "Leave blank while drafting. Before submission, provide the full typed declaration or explicitly declare that no data is collected.", "草稿阶段可暂时留空。提交前必须填写完整的数据声明，或明确声明不收集数据。")}</span>
        </div>
      </section>
      <section className="card form">
        <h2>{tx(locale, "Publisher links", "发布者链接")}</h2>
        <div className="field"><label htmlFor="app-website">{tx(locale, "Official website (HTTPS)", "官方网站（HTTPS）")}</label><input id="app-website" type="url" placeholder="https://example.com" value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} /></div>
        <div className="form-row">
          <div className="field"><label htmlFor="app-privacy">{tx(locale, "Privacy policy URL", "隐私政策链接")}</label><input id="app-privacy" type="url" placeholder="https://example.com/privacy" value={privacyPolicyUrl} onChange={(event) => setPrivacyPolicyUrl(event.target.value)} /></div>
          <div className="field"><label htmlFor="app-support">{tx(locale, "Support URL", "支持链接")}</label><input id="app-support" type="url" placeholder="https://example.com/support" value={supportUrl} onChange={(event) => setSupportUrl(event.target.value)} /></div>
        </div>
        {error ? <div className="error" role="alert">{error}</div> : null}
        <div className="inline-actions end"><Link className="btn secondary" href={"/organizations/" + developerId}>{tx(locale, "Cancel", "取消")}</Link><button className="btn" disabled={busy || isPending || !session}>{busy ? tx(locale, "Creating…", "正在创建…") : tx(locale, "Save draft", "保存草稿")}</button></div>
      </section>
    </form>}
  </main></PortalShell>;
}

export function EditAppForm({ developerId, appId }: { developerId: string; appId: string }) {
  const { data: session, isPending } = authClient.useSession();
  const { locale } = usePortalLocale();
  const router = useRouter();
  const [app, setApp] = useState<AppDetail | null>(null);
  const [categories, setCategories] = useState<AppCategory[]>([]);
  const [selectedLocale, setSelectedLocale] = useState("en");
  const [slug, setSlug] = useState("");
  const [name, setName] = useState(""); const [tagline, setTagline] = useState(""); const [description, setDescription] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState(""); const [privacyPolicyUrl, setPrivacyPolicyUrl] = useState(""); const [supportUrl, setSupportUrl] = useState("");
  const [platforms, setPlatforms] = useState<AppPlatform[]>([]); const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [deviceFamilies, setDeviceFamilies] = useState<AppDeviceFamily[]>([]);
  const [contentRating, setContentRating] = useState("everyone"); const [privacyDisclosureJson, setPrivacyDisclosureJson] = useState(""); const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [versions, setVersions] = useState<AppVersion[]>([]);
  const [selectedVersionId, setSelectedVersionId] = useState("");
  const [uploads, setUploads] = useState<ArtifactUploadSession[]>([]);
  const [listingMediaUploads, setListingMediaUploads] = useState<ListingMediaUploadSession[]>([]);
  const [revisionMedia, setRevisionMedia] = useState<ListingRevisionMedia[]>([]);
  const [selectedMediaObjectVersionId, setSelectedMediaObjectVersionId] = useState("");
  const [listingMediaType, setListingMediaType] = useState<ListingRevisionMedia["mediaType"]>("screenshot");
  const [listingMediaAltText, setListingMediaAltText] = useState("");
  const [listingMediaFile, setListingMediaFile] = useState<File | null>(null);
  const [listingMediaProgress, setListingMediaProgress] = useState("");
  const [versionName, setVersionName] = useState("");
  const [packageIdentifier, setPackageIdentifier] = useState("");
  const [versionCode, setVersionCode] = useState("");
  const [releaseNotes, setReleaseNotes] = useState("");
  const [artifactFile, setArtifactFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState("");
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const submissionIdempotencyKey = useRef<string | null>(null);
  async function load() {
    setLoading(true); setError("");
    try {
      const [detail, versionRows] = await Promise.all([
        developerApi<AppDetail>("/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId)),
        developerApi<AppVersion[]>("/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/versions")
      ]);
      setApp(detail); setSlug(detail.slug); setVersions(versionRows);
      setPackageIdentifier(versionRows.find((item) => item.packageIdentifier)?.packageIdentifier ?? "");
      setSelectedVersionId((current) => versionRows.some((item) => item.id === current) ? current : versionRows[0]?.id ?? "");
      const chosen = detail.localizations.find((item) => item.locale === selectedLocale) ?? detail.localizations[0];
      if (chosen) {
        setSelectedLocale(chosen.locale); setName(chosen.name); setTagline(chosen.tagline ?? ""); setDescription(chosen.description);
        setWebsiteUrl(chosen.websiteUrl ?? ""); setPrivacyPolicyUrl(chosen.privacyPolicyUrl ?? ""); setSupportUrl(chosen.supportUrl ?? "");
        setPlatforms(chosen.platforms); setCategoryIds(chosen.categories.map((item) => item.id));
        setDeviceFamilies([...new Set(chosen.platformTargets.flatMap((target) => target.deviceFamilies ?? []))]);
        setContentRating(chosen.contentRating ?? "everyone"); setPrivacyDisclosureJson(chosen.privacyDisclosure && Object.keys(chosen.privacyDisclosure).length ? JSON.stringify(chosen.privacyDisclosure, null, 2) : ""); setRightsConfirmed(Boolean(chosen.rightsConfirmed));
      }
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setLoading(false); }
  }
  useEffect(() => { if (session?.user?.id) void load(); }, [session?.user?.id, developerId, appId]);
  useEffect(() => { if (session?.user?.id) void loadCategories(developerId, locale).then(setCategories).catch((caught) => setError(friendlyError(caught))); }, [session?.user?.id, developerId, locale]);
  function chooseLocale(next: string) {
    const selected = app?.localizations.find((item) => item.locale === next);
    if (!selected) return;
    setSelectedLocale(next); setName(selected.name); setTagline(selected.tagline ?? ""); setDescription(selected.description);
    setWebsiteUrl(selected.websiteUrl ?? ""); setPrivacyPolicyUrl(selected.privacyPolicyUrl ?? ""); setSupportUrl(selected.supportUrl ?? "");
    setPlatforms(selected.platforms); setCategoryIds(selected.categories.map((item) => item.id));
    setDeviceFamilies([...new Set(selected.platformTargets.flatMap((target) => target.deviceFamilies ?? []))]);
    setContentRating(selected.contentRating ?? "everyone"); setPrivacyDisclosureJson(selected.privacyDisclosure && Object.keys(selected.privacyDisclosure).length ? JSON.stringify(selected.privacyDisclosure, null, 2) : ""); setRightsConfirmed(Boolean(selected.rightsConfirmed));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const privacyDisclosure = parsePrivacyDisclosure(privacyDisclosureJson);
      const platformTargets = buildPlatformTargets(platforms, deviceFamilies);
      await developerApi("/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/localizations/" + encodeURIComponent(selectedLocale), {
        method: "PATCH", body: JSON.stringify({
          slug, name, tagline: tagline || null, description, websiteUrl: websiteUrl || null,
          privacyPolicyUrl: privacyPolicyUrl || null, supportUrl: supportUrl || null, platforms, platformTargets, categoryIds,
          contentRating, rightsConfirmed, ...(privacyDisclosure ? { privacyDisclosure } : {})
        })
      });
      setNotice(tx(locale, "Draft saved.", "草稿已保存。")); await load();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }
  async function submitListing() {
    if (!app || app.status !== "draft") return;
    setBusy(true); setError(""); setNotice("");
    try {
      if (!rightsConfirmed) throw new Error("Confirm that you own or have the required rights for the app and every submitted asset.");
      const privacyDisclosure = parsePrivacyDisclosure(privacyDisclosureJson);
      if (!privacyDisclosure) throw new Error("Complete the privacy/data disclosure before submitting this listing.");
      const platformTargets = buildPlatformTargets(platforms, deviceFamilies);
      await developerApi("/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/localizations/" + encodeURIComponent(selectedLocale), {
        method: "PATCH", body: JSON.stringify({
          slug, name, tagline: tagline || null, description, websiteUrl: websiteUrl || null,
          privacyPolicyUrl: privacyPolicyUrl || null, supportUrl: supportUrl || null, platforms, platformTargets, categoryIds,
          contentRating, rightsConfirmed, privacyDisclosure
        })
      });
      const idempotencyKey = submissionIdempotencyKey.current ?? crypto.randomUUID();
      submissionIdempotencyKey.current = idempotencyKey;
      const submission = await developerApi<{ submissionNumber: number; revisionCount: number; status: string }>(
        "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/submissions",
        { method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({}) }
      );
      submissionIdempotencyKey.current = null;
      setNotice(tx(locale, "Listing submission #", "资料提交 #") + submission.submissionNumber + tx(locale, " was created for ", " 已创建，包含 ") + submission.revisionCount + tx(locale, " locale revision(s). It is awaiting review.", " 个语言版本，正在等待审核。"));
      await load();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  async function createVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const created = await developerApi<AppVersion>("/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/versions", {
        method: "POST", body: JSON.stringify({ versionName, packageIdentifier, versionCode, releaseNotes: releaseNotes || null })
      });
      setVersionName(""); setVersionCode(""); setReleaseNotes("");
      const next = await developerApi<AppVersion[]>("/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/versions");
      setVersions(next); setSelectedVersionId(created.id);
      setNotice(tx(locale, "Android version created. Upload its APK to private quarantine.", "Android 版本已创建。请将 APK 上传到私有隔离区。"));
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  async function loadUploads(versionId: string) {
    if (!versionId) { setUploads([]); return; }
    try {
      const rows = await developerApi<ArtifactUploadSession[]>("/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/versions/" + encodeURIComponent(versionId) + "/artifact-uploads");
      setUploads(rows);
    } catch (caught) { setError(friendlyError(caught)); }
  }

  useEffect(() => {
    if (!session?.user?.id || !selectedVersionId) { setUploads([]); return; }
    let active = true;
    const path = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/versions/" + encodeURIComponent(selectedVersionId) + "/artifact-uploads";
    void developerApi<ArtifactUploadSession[]>(path).then((rows) => {
      if (active) setUploads(rows);
    }).catch((caught) => {
      if (active) setError(friendlyError(caught));
    });
    return () => { active = false; };
  }, [session?.user?.id, developerId, appId, selectedVersionId]);

  async function loadListingMediaUploads() {
    try {
      const rows = await developerApi<ListingMediaUploadSession[]>(
        "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/listing-media-uploads"
      );
      setListingMediaUploads(rows);
    } catch (caught) { setError(friendlyError(caught)); }
  }

  useEffect(() => {
    if (!session?.user?.id) { setListingMediaUploads([]); return; }
    let active = true;
    const path = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/listing-media-uploads";
    void developerApi<ListingMediaUploadSession[]>(path).then((rows) => {
      if (active) setListingMediaUploads(rows);
    }).catch((caught) => {
      if (active) setError(friendlyError(caught));
    });
    return () => { active = false; };
  }, [session?.user?.id, developerId, appId]);


  async function loadRevisionMedia(revisionId: string) {
    const path = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) +
      "/revisions/" + encodeURIComponent(revisionId) + "/media";
    const rows = await developerApi<ListingRevisionMedia[]>(path);
    setRevisionMedia(rows);
  }

  const selectedRevisionId = app?.localizations.find((item) => item.locale === selectedLocale)?.id ?? "";
  useEffect(() => {
    if (!session?.user?.id || !selectedRevisionId) { setRevisionMedia([]); return; }
    let active = true;
    const path = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) +
      "/revisions/" + encodeURIComponent(selectedRevisionId) + "/media";
    void developerApi<ListingRevisionMedia[]>(path).then((rows) => {
      if (active) setRevisionMedia(rows);
    }).catch((caught) => {
      if (active) setError(friendlyError(caught));
    });
    return () => { active = false; };
  }, [session?.user?.id, developerId, appId, selectedRevisionId]);

  async function uploadListingMedia(file: File, existingUploadId?: string) {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/avif", "video/mp4", "video/webm"];
    if (!allowed.includes(file.type) || file.size < 1 || file.size > 500 * 1024 * 1024) {
      setError(tx(locale, "Choose a supported image or video no larger than 500 MiB.", "请选择受支持且不超过 500 MiB 的图片或视频。"));
      return;
    }
    setBusy(true); setError(""); setNotice(""); setListingMediaProgress("");
    const basePath = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/listing-media-uploads";
    try {
      let upload: ListingMediaUploadSession;
      if (existingUploadId) {
        upload = await developerApi<ListingMediaUploadSession>(basePath + "/" + encodeURIComponent(existingUploadId));
        if (upload.status !== "uploading" || upload.expectedSizeBytes !== file.size || upload.declaredMime !== file.type) {
          throw new Error("The selected file does not match this resumable media upload session.");
        }
      } else {
        upload = await developerApi<ListingMediaUploadSession>(basePath, {
          method: "POST",
          headers: { "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({ declaredMime: file.type, expectedSizeBytes: file.size })
        });
      }
      if (!upload.expectedPartCount || !upload.partSizeBytes) throw new Error("The media upload session is missing its part plan.");
      const parts: Array<{ partNumber: number; etag: string }> = (upload.uploadedParts ?? []).map(({ partNumber, etag }) => ({ partNumber, etag }));
      const completed = new Set(parts.map((part) => part.partNumber));
      for (let partNumber = 1; partNumber <= upload.expectedPartCount; partNumber += 1) {
        if (completed.has(partNumber)) continue;
        const start = (partNumber - 1) * upload.partSizeBytes;
        const chunk = file.slice(start, Math.min(file.size, start + upload.partSizeBytes));
        const part = await developerApi<{ partNumber: number; etag: string }>(
          basePath + "/" + encodeURIComponent(upload.id) + "/parts/" + partNumber,
          { method: "PUT", body: chunk, headers: { "Content-Type": "application/octet-stream" } }
        );
        parts.push(part);
        setListingMediaProgress(tx(locale, "Uploading media part ", "正在上传媒体分片 ") + partNumber + "/" + upload.expectedPartCount);
      }
      await developerApi(basePath + "/" + encodeURIComponent(upload.id) + "/complete", { method: "POST", body: JSON.stringify({}) });
      setNotice(tx(locale, "Media is in private quarantine. Trusted validation and scanning are pending; it cannot be attached or published yet.", "媒体已进入私有隔离区。可信验证和安全扫描尚未完成，目前不能关联到资料或发布。"));
      setListingMediaFile(null); setListingMediaProgress("");
      await loadListingMediaUploads();
    } catch (caught) {
      setError(friendlyError(caught));
      await loadListingMediaUploads();
    } finally { setBusy(false); }
  }

  async function abortListingMediaUpload(uploadId: string) {
    setBusy(true); setError(""); setNotice("");
    const basePath = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/listing-media-uploads";
    try {
      await developerApi(basePath + "/" + encodeURIComponent(uploadId) + "/abort", { method: "POST", body: JSON.stringify({}) });
      setNotice(tx(locale, "The incomplete media upload was aborted.", "未完成的媒体上传已中止。"));
      await loadListingMediaUploads();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }


  async function attachListingMedia() {
    if (!selectedRevisionId || !selectedMediaObjectVersionId) return;
    setBusy(true); setError(""); setNotice("");
    const path = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) +
      "/revisions/" + encodeURIComponent(selectedRevisionId) + "/media";
    try {
      await developerApi(path, {
        method: "POST",
        body: JSON.stringify({ objectVersionId: selectedMediaObjectVersionId, mediaType: listingMediaType, altText: listingMediaAltText })
      });
      setSelectedMediaObjectVersionId(""); setListingMediaAltText("");
      setNotice(tx(locale, "Media attached to this draft locale.", "媒体已关联到当前语言草稿。"));
      await loadRevisionMedia(selectedRevisionId);
      await loadListingMediaUploads();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  async function replaceListingMedia(mediaId: string) {
    if (!selectedRevisionId || !selectedMediaObjectVersionId) return;
    setBusy(true); setError(""); setNotice("");
    const path = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) +
      "/revisions/" + encodeURIComponent(selectedRevisionId) + "/media/" + encodeURIComponent(mediaId);
    try {
      await developerApi(path, {
        method: "PATCH",
        body: JSON.stringify({ objectVersionId: selectedMediaObjectVersionId, altText: listingMediaAltText })
      });
      setSelectedMediaObjectVersionId(""); setListingMediaAltText("");
      setNotice(tx(locale, "Listing media replaced.", "资料媒体已替换。"));
      await loadRevisionMedia(selectedRevisionId);
      await loadListingMediaUploads();
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  async function removeListingMedia(mediaId: string) {
    if (!selectedRevisionId) return;
    setBusy(true); setError(""); setNotice("");
    const path = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) +
      "/revisions/" + encodeURIComponent(selectedRevisionId) + "/media/" + encodeURIComponent(mediaId);
    try {
      await developerApi(path, { method: "DELETE" });
      setNotice(tx(locale, "Media removed from this draft locale.", "媒体已从当前语言草稿移除。"));
      await loadRevisionMedia(selectedRevisionId);
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  async function moveListingMedia(mediaId: string, direction: -1 | 1) {
    if (!selectedRevisionId) return;
    const current = [...revisionMedia].sort((a, b) => a.sortOrder - b.sortOrder);
    const index = current.findIndex((item) => item.id === mediaId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= current.length) return;
    [current[index], current[target]] = [current[target]!, current[index]!];
    setBusy(true); setError(""); setNotice("");
    const path = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) +
      "/revisions/" + encodeURIComponent(selectedRevisionId) + "/media/order";
    try {
      await developerApi(path, { method: "PATCH", body: JSON.stringify({ mediaIds: current.map((item) => item.id) }) });
      await loadRevisionMedia(selectedRevisionId);
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  async function abortUpload(uploadId: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const versionPath = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/versions/" + encodeURIComponent(selectedVersionId);
      await developerApi(versionPath + "/artifact-uploads/" + encodeURIComponent(uploadId) + "/abort", {
        method: "POST", body: JSON.stringify({})
      });
      setNotice(tx(locale, "The incomplete upload was aborted.", "未完成的上传已中止。"));
      await loadUploads(selectedVersionId);
    } catch (caught) { setError(friendlyError(caught)); }
    finally { setBusy(false); }
  }

  async function uploadApk(file: File, existingUploadId?: string) {
    if (!selectedVersionId) { setError(tx(locale, "Create or select an Android version first.", "请先创建或选择 Android 版本。")); return; }
    if (!file.name.toLowerCase().endsWith(".apk") || file.size < 1 || file.size > 2 * 1024 * 1024 * 1024) {
      setError(tx(locale, "Choose an APK file no larger than 2 GiB.", "请选择不超过 2 GiB 的 APK 文件。")); return;
    }
    setBusy(true); setError(""); setNotice(""); setUploadProgress("");
    const versionPath = "/developers/" + encodeURIComponent(developerId) + "/apps/" + encodeURIComponent(appId) + "/versions/" + encodeURIComponent(selectedVersionId);
    try {
      let upload: { id: string; status: string; expectedPartCount: number; partSizeBytes: number; expectedSizeBytes: number; uploadedParts: UploadedArtifactPart[] };
      if (existingUploadId) {
        upload = await developerApi<typeof upload>(versionPath + "/artifact-uploads/" + encodeURIComponent(existingUploadId));
        if (upload.status !== "uploading" || upload.expectedSizeBytes !== file.size) {
          throw new Error("The selected file does not match this resumable upload session.");
        }
      } else {
        upload = await developerApi<typeof upload>(versionPath + "/artifact-uploads", {
          method: "POST",
          headers: { "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({ fileName: file.name, sizeBytes: file.size, contentType: "application/vnd.android.package-archive" })
        });
      }
      const parts: Array<{ partNumber: number; etag: string }> = upload.uploadedParts.map(({ partNumber, etag }) => ({ partNumber, etag }));
      const uploadedPartNumbers = new Set(parts.map((part) => part.partNumber));
      for (let partNumber = 1; partNumber <= upload.expectedPartCount; partNumber += 1) {
        if (uploadedPartNumbers.has(partNumber)) continue;
        const start = (partNumber - 1) * upload.partSizeBytes;
        const chunk = file.slice(start, Math.min(file.size, start + upload.partSizeBytes));
        const part = await developerApi<{ partNumber: number; etag: string }>(
          versionPath + "/artifact-uploads/" + encodeURIComponent(upload.id) + "/parts/" + partNumber,
          { method: "PUT", body: chunk, headers: { "Content-Type": "application/octet-stream" } }
        );
        parts.push(part);
        setUploadProgress(tx(locale, "Uploading part ", "正在上传分片 ") + partNumber + "/" + upload.expectedPartCount);
      }
      parts.sort((a, b) => a.partNumber - b.partNumber);
      await developerApi(versionPath + "/artifact-uploads/" + encodeURIComponent(upload.id) + "/complete", {
        method: "POST", body: JSON.stringify({ parts })
      });
      setNotice(tx(locale, "APK uploaded to private quarantine. Security scanning is pending; this package is not approved or downloadable.", "APK 已上传至私有隔离区。安全扫描尚未完成，当前不能批准或下载。"));
      setArtifactFile(null); setUploadProgress("");
      await loadUploads(selectedVersionId);
    } catch (caught) {
      setError(friendlyError(caught));
      await loadUploads(selectedVersionId);
    } finally { setBusy(false); }
  }

  const revision = app?.localizations.find((item) => item.locale === selectedLocale);
  const editable = app?.status === "draft" && revision?.status === "draft";
  const canUploadListingMedia = app?.status === "draft";
  return <PortalShell><main className="container narrow">
    <div className="breadcrumb"><Link href={"/organizations/" + developerId}>{tx(locale, "Organization", "组织")}</Link><span>/</span><span>{tx(locale, "App details", "应用详情")}</span></div>
    {loading ? <div className="card muted">{tx(locale, "Loading app…", "正在加载应用…")}</div> : !session ? <div className="card"><p>{tx(locale, "Sign in to manage this app.", "登录后才能管理此应用。")}</p><Link className="btn" href="/login">{tx(locale, "Sign in", "登录")}</Link></div> : error && !app ? <div className="error" role="alert">{error}</div> : app ? <>
      <div className="page-head"><div><div className="eyebrow">Globe Play · {app.appType}</div><h1>{name || app.slug}</h1><p className="lead">{app.slug} · {tx(locale, "Draft status", "草稿状态")}: {app.status}</p></div><span className="pill gray">{revision?.status ?? "—"}</span></div>
      {error ? <div className="error" role="alert" style={{ marginBottom: 18 }}>{error}</div> : null}
      {notice ? <div className="notice" role="status" style={{ marginBottom: 18 }}>{notice}</div> : null}
      {!editable ? <div className="security-note">{tx(locale, "This app or locale is not an editable draft. Submitted and published content is kept immutable in this workflow.", "此应用或语言版本不是可编辑草稿。已提交或已发布内容在此流程中保持不可变。")}</div> : <form className="stack" onSubmit={save}>
        <section className="card form">
          <h2>{tx(locale, "Listing language", "资料语言")}</h2>
          <div className="field"><label htmlFor="listing-locale">{tx(locale, "Locale", "语言")}</label><select id="listing-locale" value={selectedLocale} onChange={(event) => chooseLocale(event.target.value)}>{app.localizations.map((item) => <option value={item.locale} key={item.locale}>{item.locale} · {item.status}</option>)}</select></div>
          <div className="field"><label htmlFor="edit-slug">Slug</label><input id="edit-slug" value={slug} disabled={Boolean(app.slugLockedAt)} onChange={(event) => setSlug(event.target.value.toLowerCase())} /></div>
        </section>
        <section className="card form">
          <h2>{tx(locale, "Localized listing", "多语言资料")}</h2>
          <div className="field"><label htmlFor="edit-name">{tx(locale, "App name", "应用名称")}</label><input id="edit-name" required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} /></div>
          <div className="field"><label htmlFor="edit-tagline">{tx(locale, "Short description", "简短介绍")}</label><input id="edit-tagline" maxLength={240} value={tagline} onChange={(event) => setTagline(event.target.value)} /></div>
          <div className="field"><label htmlFor="edit-description">{tx(locale, "Full description", "完整介绍")}</label><textarea id="edit-description" required maxLength={20000} value={description} onChange={(event) => setDescription(event.target.value)} /></div>
          <div className="field"><label htmlFor="edit-website">{tx(locale, "Official website (HTTPS)", "官方网站（HTTPS）")}</label><input id="edit-website" type="url" value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} /></div>
          <div className="form-row"><div className="field"><label htmlFor="edit-privacy">{tx(locale, "Privacy policy URL", "隐私政策链接")}</label><input id="edit-privacy" type="url" value={privacyPolicyUrl} onChange={(event) => setPrivacyPolicyUrl(event.target.value)} /></div><div className="field"><label htmlFor="edit-support">{tx(locale, "Support URL", "支持链接")}</label><input id="edit-support" type="url" value={supportUrl} onChange={(event) => setSupportUrl(event.target.value)} /></div></div>
        </section>
        <section className="card form">
          <h2>{tx(locale, "Content rating and privacy declarations", "内容分级与隐私声明")}</h2>
          <div className="field"><label htmlFor="edit-content-rating">{tx(locale, "Content rating", "内容分级")}</label>
            <select id="edit-content-rating" value={contentRating} onChange={(event) => setContentRating(event.target.value)}>
              <option value="everyone">Everyone</option><option value="everyone_10_plus">Everyone 10+</option><option value="teen">Teen</option><option value="mature_17_plus">Mature 17+</option><option value="adults_only_18_plus">Adults only 18+</option><option value="unrated">Unrated</option>
            </select>
          </div>
          <label className="choice"><input type="checkbox" checked={rightsConfirmed} onChange={(event) => setRightsConfirmed(event.target.checked)} />
            <span>{tx(locale, "I confirm that I own or have all required rights and licenses for this app and every submitted asset.", "我确认拥有此应用及所有提交素材所需的权利或授权。")}</span>
          </label>
          <div className="field"><label htmlFor="edit-privacy-disclosure">{tx(locale, "Privacy/data disclosure (JSON)", "隐私与数据收集声明（JSON）")}</label>
            <textarea id="edit-privacy-disclosure" rows={8} value={privacyDisclosureJson} onChange={(event) => setPrivacyDisclosureJson(event.target.value)} placeholder={'{"schemaVersion":1,"dataCollected":[],"dataNotCollectedDeclaration":true,"securityPractices":{"encryptedInTransit":true,"deletionRequestAvailable":true}}'}/>
            <span className="muted">{tx(locale, "Before submission, provide the full typed declaration or explicitly declare that no data is collected.", "提交前必须填写完整的数据声明，或明确声明不收集数据。")}</span>
          </div>
        </section>
        <section className="card form"><h2>{tx(locale, "Platforms and categories for this locale", "此语言版本的平台和分类")}</h2>
          <div className="field"><label>{tx(locale, "Supported platforms", "支持的平台")}</label><PlatformPicker selected={platforms} onChange={setPlatforms} /></div>
          <div className="field"><label>{tx(locale, "Categories (up to 3)", "分类（最多 3 个）")}</label><CategoryPicker categories={categories} selected={categoryIds} onChange={setCategoryIds} /></div>
          <div className="inline-actions end"><Link className="btn secondary" href={"/organizations/" + developerId}>{tx(locale, "Back", "返回")}</Link><button className="btn secondary" disabled={busy}>{busy ? tx(locale, "Saving…", "正在保存…") : tx(locale, "Save draft", "保存草稿")}</button><button type="button" className="btn" disabled={busy || !rightsConfirmed || !privacyDisclosureJson.trim()} onClick={() => void submitListing()}>{busy ? tx(locale, "Submitting…", "正在提交…") : tx(locale, "Submit all draft locales for review", "提交所有语言草稿进行审核")}</button></div>
        </section>
      </form>}
      <section className="card stack" style={{ marginTop: 22 }}>
        <div><div className="eyebrow">Listing media</div><h2>{tx(locale, "Icons, screenshots & video", "图标、截图与视频")}</h2><p className="muted">{tx(locale, "Upload listing assets to private quarantine using resumable 8 MiB parts. Files remain unavailable until trusted byte validation and security scanning are completed.", "使用可续传的 8 MiB 分片将资料素材上传到私有隔离区。完成可信字节验证和安全扫描前，文件不会开放使用。")}</p></div>
        <div className="form-row">
          <div className="field"><label htmlFor="listing-media-file">{tx(locale, "Image or video (max 500 MiB)", "图片或视频（最大 500 MiB）")}</label><input id="listing-media-file" type="file" accept="image/jpeg,image/png,image/webp,image/avif,video/mp4,video/webm" onChange={(event) => setListingMediaFile(event.target.files?.[0] ?? null)} /></div>
          <div className="field" style={{ alignContent: "end" }}><button type="button" className="btn" disabled={busy || !canUploadListingMedia || !listingMediaFile} onClick={() => listingMediaFile && void uploadListingMedia(listingMediaFile)}>{busy ? tx(locale, "Uploading…", "正在上传…") : tx(locale, "Upload media to quarantine", "上传媒体至隔离区")}</button></div>
        </div>
        {listingMediaProgress ? <p className="muted" role="status">{listingMediaProgress}</p> : null}
        {listingMediaUploads.length ? <div className="list">
          {listingMediaUploads.map((item) => <div className="list-item" key={item.id}>
            <div><div className="item-title">{item.declaredMime ?? "Listing media"}</div><div className="item-meta">{(item.expectedSizeBytes / 1024 / 1024).toFixed(1)} MiB · {new Date(item.createdAt ?? item.expiresAt).toLocaleString()}</div><div className="item-meta">{tx(locale, "Scan:", "扫描：")} {item.scanStatus ?? (item.status === "uploaded_quarantined" ? "pending" : "not started")} · {tx(locale, "Attachable:", "可关联：")} {item.attachable ? tx(locale, "Yes", "是") : tx(locale, "No", "否")}</div></div>
            <div className="inline-actions"><span className="pill gray">{item.status}</span>{item.status === "uploading" && listingMediaFile ? <button type="button" className="btn secondary small" disabled={busy || !canUploadListingMedia} onClick={() => void uploadListingMedia(listingMediaFile, item.id)}>{tx(locale, "Resume", "继续上传")}</button> : null}{item.status === "uploading" ? <button type="button" className="btn danger small" disabled={busy || !canUploadListingMedia} onClick={() => void abortListingMediaUpload(item.id)}>{tx(locale, "Abort", "中止")}</button> : null}</div>
          </div>)}
        </div> : <div className="empty">{tx(locale, "No listing media uploads yet.", "还没有上传资料媒体。")}</div>}

        <div className="divider" />
        <div className="stack">
          <div><h3>{tx(locale, "Attached to this locale's draft", "已关联到当前语言草稿")}</h3><p className="muted">{tx(locale, "Only objects with a current trusted clean scan receipt can be attached. Uploading or quarantined files stay unavailable.", "只有具有有效可信扫描通过凭据的对象才能关联。上传中或隔离中的文件仍不可使用。")}</p></div>
          <div className="form-row">
            <div className="field">
              <label htmlFor="listing-media-eligible">{tx(locale, "Validated media object", "已验证媒体对象")}</label>
              <select id="listing-media-eligible" value={selectedMediaObjectVersionId} onChange={(event) => setSelectedMediaObjectVersionId(event.target.value)}>
                <option value="">{tx(locale, "Select a clean scanned upload", "选择已扫描通过的上传文件")}</option>
                {listingMediaUploads.filter((item) => item.attachable && item.status === "uploaded_quarantined").map((item) =>
                  <option key={item.objectVersionId} value={item.objectVersionId}>{item.declaredMime ?? "Media"} · {(item.expectedSizeBytes / 1024 / 1024).toFixed(1)} MiB</option>
                )}
              </select>
            </div>
            <div className="field">
              <label htmlFor="listing-media-slot">{tx(locale, "Media slot", "媒体类型")}</label>
              <select id="listing-media-slot" value={listingMediaType} onChange={(event) => setListingMediaType(event.target.value as ListingRevisionMedia["mediaType"])}>
                <option value="icon">{tx(locale, "App icon", "应用图标")}</option>
                <option value="screenshot">{tx(locale, "Screenshot", "截图")}</option>
                <option value="banner">{tx(locale, "Banner", "横幅")}</option>
                <option value="video">{tx(locale, "Video", "视频")}</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="listing-media-alt">{tx(locale, "Alternative text", "替代文本")}</label>
              <input id="listing-media-alt" maxLength={240} value={listingMediaAltText} onChange={(event) => setListingMediaAltText(event.target.value)} />
            </div>
          </div>
          <div className="inline-actions end">
            <button type="button" className="btn" disabled={busy || !selectedRevisionId || !selectedMediaObjectVersionId || !listingMediaAltText.trim()} onClick={() => void attachListingMedia()}>{tx(locale, "Attach media", "关联媒体")}</button>
          </div>
          {revisionMedia.length ? <div className="list">
            {revisionMedia.map((item, index) => <div className="list-item" key={item.id}>
              <div><div className="item-title">{item.mediaType} · {item.altText}</div><div className="item-meta">{item.detectedMime ?? "—"} · {item.scanStatus} · {item.attachable ? tx(locale, "Ready", "可用") : tx(locale, "Evidence expired or missing", "凭据过期或缺失")}</div></div>
              <div className="inline-actions">
                <button type="button" className="btn secondary small" disabled={busy || index === 0} onClick={() => void moveListingMedia(item.id, -1)}>{tx(locale, "Up", "上移")}</button>
                <button type="button" className="btn secondary small" disabled={busy || index === revisionMedia.length - 1} onClick={() => void moveListingMedia(item.id, 1)}>{tx(locale, "Down", "下移")}</button>
                <button type="button" className="btn secondary small" disabled={busy || !selectedMediaObjectVersionId || !listingMediaAltText.trim()} onClick={() => void replaceListingMedia(item.id)}>{tx(locale, "Replace", "替换")}</button>
                <button type="button" className="btn danger small" disabled={busy} onClick={() => void removeListingMedia(item.id)}>{tx(locale, "Remove", "移除")}</button>
              </div>
            </div>)}
          </div> : <div className="empty">{tx(locale, "No media is attached to this locale yet.", "当前语言还没有关联媒体。")}</div>}
        </div>
        <p className="security-note">{tx(locale, "Quarantined media is not attached to a listing revision, not publicly accessible and not submission-ready. Clean scan evidence and media-slot validation are separate required gates.", "隔离中的媒体不会关联到资料版本，不会公开访问，也不能用于提交。可信扫描证据和媒体槽位验证仍是独立的必需关卡。")}</p>
      </section>
      <section className="card stack" style={{ marginTop: 22 }}>
        <div><div className="eyebrow">Android publishing</div><h2>{tx(locale, "Versions & APK uploads", "版本与 APK 上传")}</h2><p className="muted">{tx(locale, "Create Android version metadata, then upload the APK in resumable 8 MiB parts to private quarantine. Upload completion is not security approval or distribution authorization.", "创建 Android 版本信息，然后以可续传的 8 MiB 分片上传 APK 到私有隔离区。上传完成不代表安全批准或允许分发。")}</p></div>
        <form className="form" onSubmit={createVersion}>
          <div className="form-row">
            <div className="field"><label htmlFor="android-version-name">{tx(locale, "Version name", "版本名称")}</label><input id="android-version-name" required maxLength={80} placeholder="1.0.0" value={versionName} onChange={(event) => setVersionName(event.target.value)} /></div>
            <div className="field"><label htmlFor="android-package-identifier">{tx(locale, "Android package identifier", "Android 包名")}</label><input id="android-package-identifier" required maxLength={255} pattern="[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+" placeholder="com.example.app" value={packageIdentifier} disabled={versions.some((item) => Boolean(item.packageIdentifier))} onChange={(event) => setPackageIdentifier(event.target.value)} /></div>
            <div className="field"><label htmlFor="android-version-code">{tx(locale, "Version code", "版本代码")}</label><input id="android-version-code" required inputMode="numeric" pattern="[0-9]{1,10}" value={versionCode} onChange={(event) => setVersionCode(event.target.value)} /></div>
          </div>
          <div className="field"><label htmlFor="android-release-notes">{tx(locale, "Release notes", "版本说明")}</label><textarea id="android-release-notes" maxLength={20000} value={releaseNotes} onChange={(event) => setReleaseNotes(event.target.value)} /></div>
          <div className="inline-actions end"><button className="btn secondary" disabled={busy}>{tx(locale, "Create Android version", "创建 Android 版本")}</button></div>
        </form>
        {versions.length ? <>
          <div className="field"><label htmlFor="android-version-select">{tx(locale, "Select version", "选择版本")}</label><select id="android-version-select" value={selectedVersionId} onChange={(event) => setSelectedVersionId(event.target.value)}>{versions.map((item) => <option key={item.id} value={item.id}>{item.versionName} · {item.versionCode ?? "—"} · {item.status}</option>)}</select></div>
          <div className="form-row">
            <div className="field"><label htmlFor="apk-file">{tx(locale, "Android APK (max 2 GiB)", "Android APK（最大 2 GiB）")}</label><input id="apk-file" type="file" accept=".apk,application/vnd.android.package-archive" onChange={(event) => setArtifactFile(event.target.files?.[0] ?? null)} /></div>
            <div className="field" style={{ alignContent: "end" }}><button type="button" className="btn" disabled={busy || !artifactFile} onClick={() => artifactFile && void uploadApk(artifactFile)}>{busy ? tx(locale, "Uploading…", "正在上传…") : tx(locale, "Upload to quarantine", "上传至隔离区")}</button></div>
          </div>
          {uploadProgress ? <p className="muted" role="status">{uploadProgress}</p> : null}
          <div className="list">
            {uploads.map((item) => <div className="list-item" key={item.id}>
              <div><div className="item-title">{item.originalFileName}</div><div className="item-meta">{(item.expectedSizeBytes / 1024 / 1024).toFixed(1)} MiB · {new Date(item.createdAt).toLocaleString()}</div></div>
              <div className="inline-actions"><span className="pill gray">{item.status}</span>{item.status === "uploading" && artifactFile ? <button type="button" className="btn secondary small" disabled={busy} onClick={() => void uploadApk(artifactFile, item.id)}>{tx(locale, "Resume", "继续上传")}</button> : null}{item.status === "uploading" ? <button type="button" className="btn danger small" disabled={busy} onClick={() => void abortUpload(item.id)}>{tx(locale, "Abort", "中止")}</button> : null}</div>
            </div>)}
          </div>
          <p className="muted">{tx(locale, "uploaded_quarantined means the object is private and awaiting a trusted security scanner. It is not an approved artifact and cannot be downloaded.", "uploaded_quarantined 表示文件仍处于私有隔离状态，等待可信安全扫描。它不是已批准的安装包，不能下载。")}</p>
        </> : <div className="empty">{tx(locale, "Create an Android version to start APK intake.", "创建 Android 版本后即可上传 APK。")}</div>}
      </section>
    </> : null}
  </main></PortalShell>;
}


type AnalyticsMetricKey =
  | "impression" | "detail_view" | "search_result_click" | "outbound_store_click"
  | "download_authorized" | "download_started" | "download_completed" | "install_verified";
type DeveloperAnalyticsMetrics = Record<AnalyticsMetricKey, number | null>;
type DeveloperAnalyticsResponse = {
  from: string;
  toExclusive: string;
  appId: string | null;
  totals: DeveloperAnalyticsMetrics;
  daily: Array<{ date: string } & DeveloperAnalyticsMetrics>;
};

function utcDateDaysAgo(days: number) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function analyticsCsvCell(value: string | number) {
  const raw = String(value);
  const safe = /^[\\u0000-\\u0020]*[=+\\-@]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function AnalyticsWorkspace({ developerId }: { developerId: string }) {
  const { data: session, isPending } = authClient.useSession();
  const { locale } = usePortalLocale();
  const [apps, setApps] = useState<AppListItem[]>([]);
  const [analytics, setAnalytics] = useState<DeveloperAnalyticsResponse | null>(null);
  const [initialRange] = useState(() => ({ from: utcDateDaysAgo(6), to: utcDateDaysAgo(0) }));
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [selectedAppId, setSelectedAppId] = useState("");
  const [applied, setApplied] = useState(() => ({ ...initialRange, appId: "" }));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const metricDefinitions: Array<{ key: AnalyticsMetricKey; label: string; help: string; available: boolean }> = [
    { key: "impression", label: tx(locale, "Impressions", "展示次数"), help: tx(locale, "Observed listing impressions", "观察到的资料展示"), available: true },
    { key: "detail_view", label: tx(locale, "Detail views", "详情浏览"), help: tx(locale, "Observed app detail views", "观察到的应用详情浏览"), available: true },
    { key: "search_result_click", label: tx(locale, "Search result clicks", "搜索结果点击"), help: tx(locale, "Clicks from search results", "来自搜索结果的点击"), available: true },
    { key: "outbound_store_click", label: tx(locale, "Store outbound clicks", "外部商店跳转"), help: tx(locale, "Clicks to external store listings", "跳转至外部商店的点击"), available: true },
    { key: "download_authorized", label: tx(locale, "Download authorized", "下载授权"), help: tx(locale, "Trusted download authorization producer is not integrated yet", "可信下载授权事件源尚未接入"), available: false },
    { key: "download_started", label: tx(locale, "Download started", "下载开始"), help: tx(locale, "Trusted download-start producer is not integrated yet", "可信下载开始事件源尚未接入"), available: false },
    { key: "download_completed", label: tx(locale, "Download completed", "下载完成"), help: tx(locale, "Trusted completion producer is not integrated yet; completion is not an install", "可信下载完成事件源尚未接入；下载完成不等于安装"), available: false },
    { key: "install_verified", label: tx(locale, "Verified installs", "已验证安装"), help: tx(locale, "No trusted verified-install evidence producer is integrated yet", "可信安装验证证据事件源尚未接入"), available: false }
  ];

  useEffect(() => {
    if (!session?.user?.id) return;
    let active = true;
    setLoading(true);
    setError("");
    setAnalytics(null);
    const params = new URLSearchParams({ from: applied.from, to: applied.to });
    if (applied.appId) params.set("appId", applied.appId);
    const appRequest = developerApi<AppListItem[]>(
      "/developers/" + encodeURIComponent(developerId) + "/apps"
    );
    const analyticsRequest = developerApi<DeveloperAnalyticsResponse>(
      "/developers/" + encodeURIComponent(developerId) + "/analytics?" + params.toString()
    );
    void Promise.allSettled([appRequest, analyticsRequest]).then(([appResult, analyticsResult]) => {
      if (!active) return;
      if (appResult.status === "fulfilled") setApps(appResult.value);
      if (analyticsResult.status === "rejected") throw analyticsResult.reason;
      setAnalytics(analyticsResult.value);
    }).catch((caught) => {
      if (active) setError(friendlyError(caught));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [session?.user?.id, developerId, applied.from, applied.to, applied.appId]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fromTime = Date.parse(from + "T00:00:00.000Z");
    const toTime = Date.parse(to + "T00:00:00.000Z");
    if (!Number.isFinite(fromTime) || !Number.isFinite(toTime) || toTime < fromTime || toTime - fromTime > 89 * 24 * 60 * 60 * 1000) {
      setError(tx(locale, "Choose a valid date range of 1–90 days.", "请选择有效的 1–90 天日期范围。"));
      return;
    }
    setError("");
    setApplied({ from, to, appId: selectedAppId });
  }

  function formatMetric(value: number | null) {
    if (value === null) return tx(locale, "Suppressed", "已隐藏");
    return value.toLocaleString(locale === "zh-CN" ? "zh-CN" : "en-US");
  }

  const appLabel = (app: AppListItem) =>
    app.localizations.find((item) => item.locale === locale)?.name || app.localizations[0]?.name || app.slug;
  const appliedApp = apps.find((app) => app.id === applied.appId);
  const appliedAppLabel = applied.appId
    ? appliedApp ? appLabel(appliedApp) : applied.appId
    : tx(locale, "All apps", "全部应用");

  function exportCsv() {
    if (!analytics) return;
    const rows: Array<Array<string | number>> = [
      [tx(locale, "Globe Play developer analytics", "Globe Play 开发者数据分析")],
      [tx(locale, "UTC range", "UTC 日期范围"), applied.from, applied.to],
      [tx(locale, "App", "应用"), appliedAppLabel],
      [],
      ["scope", "date_utc", ...metricDefinitions.map((metric) => metric.key)],
      ["total", applied.from + "/" + applied.to, ...metricDefinitions.map((metric) => {
        if (!metric.available) return "NOT_INSTRUMENTED";
        const value = analytics.totals[metric.key];
        return value === null ? "SUPPRESSED" : value;
      })],
      ...analytics.daily.map((day) => [
        "daily", day.date,
        ...metricDefinitions.map((metric) => {
          if (!metric.available) return "NOT_INSTRUMENTED";
          const value = day[metric.key];
          return value === null ? "SUPPRESSED" : value;
        })
      ])
    ];
    const csv = "\\uFEFF" + rows.map((row) => row.map(analyticsCsvCell).join(",")).join("\\r\\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "globe-play-analytics-" + applied.from + "-to-" + applied.to + ".csv";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <PortalShell><main className="container">
    <div className="breadcrumb"><Link href={"/organizations/" + developerId}>{tx(locale, "Organization", "组织")}</Link><span>/</span><span>{tx(locale, "Analytics", "数据分析")}</span></div>
    <div className="page-head"><div><div className="eyebrow">Globe Play · Developer</div><h1>{tx(locale, "Developer analytics", "开发者数据分析")}</h1><p className="lead">{tx(locale, "Private, aggregate-only activity for your organization. No individual user or session data is exposed. Access is limited to active owners, admins and analysts.", "仅显示组织级汇总活动数据，不展示个人用户或会话信息。仅限有效的所有者、管理员和分析员访问。")}</p></div>{analytics ? <button type="button" className="btn secondary" onClick={exportCsv}>{tx(locale, "Export CSV", "导出 CSV")}</button> : null}</div>
    {!isPending && !session ? <div className="card"><p className="lead">{tx(locale, "Sign in to view developer analytics.", "登录后查看开发者数据分析。")}</p><Link className="btn" href="/login">{tx(locale, "Sign in", "登录")}</Link></div> : isPending ? <div className="card muted">{tx(locale, "Checking your session…", "正在检查登录状态…")}</div> : <>
      <section className="card analytics-filter-card">
        <form className="analytics-filters" onSubmit={applyFilters}>
          <div className="field"><label htmlFor="analytics-from">{tx(locale, "From (UTC)", "开始日期（UTC）")}</label><input id="analytics-from" type="date" required value={from} onChange={(event) => setFrom(event.target.value)} /></div>
          <div className="field"><label htmlFor="analytics-to">{tx(locale, "To (UTC)", "结束日期（UTC）")}</label><input id="analytics-to" type="date" required value={to} onChange={(event) => setTo(event.target.value)} /></div>
          <div className="field"><label htmlFor="analytics-app">{tx(locale, "App", "应用")}</label><select id="analytics-app" value={selectedAppId} onChange={(event) => setSelectedAppId(event.target.value)}><option value="">{tx(locale, "All apps", "全部应用")}</option>{apps.map((app) => <option key={app.id} value={app.id}>{appLabel(app)}</option>)}</select></div>
          <button className="btn" type="submit" disabled={loading}>{tx(locale, "Apply filters", "应用筛选")}</button>
        </form>
      </section>
      {error ? <div className="error" role="alert" style={{ marginTop: 18 }}>{error}</div> : null}
      <div className="analytics-context muted">{tx(locale, "UTC reporting window:", "UTC 统计区间：")} {applied.from} — {applied.to} · {appliedAppLabel}</div>
      {loading ? <div className="card muted">{tx(locale, "Loading aggregate analytics…", "正在加载汇总数据…")}</div> : analytics ? <>
        <section className="analytics-metrics" aria-label={tx(locale, "Analytics totals", "分析汇总")}>
          {metricDefinitions.map((metric) => <article className="card analytics-metric" key={metric.key}>
            <span className="analytics-metric-label">{metric.label}</span>
            <strong>{metric.available ? formatMetric(analytics.totals[metric.key]) : tx(locale, "Not instrumented", "尚未接入")}</strong>
            <span className="analytics-metric-help">{metric.help}</span>
          </article>)}
        </section>
        <section className="card analytics-daily-card">
          <div className="card-head"><div><h2>{tx(locale, "Daily activity", "每日活动")}</h2><p className="muted">{tx(locale, "Counts are grouped by UTC day.", "按 UTC 日期汇总。")}</p></div></div>
          {analytics.daily.length ? <div className="analytics-table-wrap"><table className="analytics-table">
            <thead><tr><th>{tx(locale, "Date (UTC)", "日期（UTC）")}</th>{metricDefinitions.map((metric) => <th key={metric.key}>{metric.label}</th>)}</tr></thead>
            <tbody>{analytics.daily.map((day) => <tr key={day.date}><th scope="row">{day.date}</th>{metricDefinitions.map((metric) => <td key={metric.key}>{metric.available ? formatMetric(day[metric.key]) : "—"}</td>)}</tr>)}</tbody>
          </table></div> : <div className="empty">{tx(locale, "No qualifying activity in this period.", "此期间没有符合条件的活动。")}</div>}
        </section>
        <div className="security-note analytics-privacy-note">{tx(locale, "Privacy: metrics with fewer than five distinct signed-in users are suppressed. A displayed 0 means no qualifying events. Known bots and suspected automation are excluded. Download authorization/start/completion and verified-install metrics remain unavailable until trusted server-side producers are integrated; download completion is not an install.", "隐私保护：少于 5 个不同登录用户的指标会被隐藏。显示 0 表示没有符合条件的事件。已知机器人和疑似自动化流量会被排除。下载授权、下载开始、下载完成和已验证安装指标将在可信服务端事件源接入前保持不可用；下载完成不等于安装。")}</div>
      </> : null}
    </>}
  </main></PortalShell>;
}
