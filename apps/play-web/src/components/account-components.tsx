"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client";
import { playUserApi, PlayUserApiError } from "@/lib/user-api";

type LibraryData = {
  bookmarks: Array<{ appId: string; slug: string; createdAt: string }>;
  follows: Array<{ developerId: string; slug: string; displayName: string; createdAt: string }>;
};

type ReviewRevision = {
  rating: number;
  title: string | null;
  body: string;
  moderationStatus: string;
  createdAt: string;
};

type UserReview = {
  id: string;
  appId: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  publishedRevision: ReviewRevision | null;
  pendingRevision: ReviewRevision | null;
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "The request could not be completed.";
}

export function AccountNav({ locale }: { locale: string }) {
  const t = useTranslations("account");
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  return (
    <div className="nav-right">
      {session ? (
        <>
          <Link className="locale-link" href={`/${locale}/library`}>{t("library")}</Link>
          <Link className="locale-link" href={`/${locale}/notifications`}>{t("notifications")}</Link>
          <Link className="locale-link" href={`/${locale}/my-reviews`}>{t("myReviews")}</Link>
          <button className="account-signout" type="button" onClick={async () => { await authClient.signOut(); router.refresh(); }}>{t("signOut")}</button>
        </>
      ) : !isPending ? (
        <Link className="locale-link" href={`/${locale}/login`}>{t("signIn")}</Link>
      ) : null}
    </div>
  );
}

export function FollowPublisherButton({ developerSlug, locale }: { developerSlug: string; locale: string }) {
  const t = useTranslations("appDetail");
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const [following, setFollowing] = useState(false);
  const [loadedForUser, setLoadedForUser] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingFollowState, setLoadingFollowState] = useState(true);
  const [error, setError] = useState("");
  const requestKey = `${session?.user?.id ?? "anonymous"}:${developerSlug}`;
  const visibleFollowing = loadedForUser === requestKey && following;

  useEffect(() => {
    let active = true;
    if (!session?.user?.id) {
      setFollowing(false);
      setLoadedForUser(requestKey);
      setLoadingFollowState(false);
      setError("");
      return () => { active = false; };
    }
    setFollowing(false);
    setLoadedForUser("");
    setLoadingFollowState(true);
    setError("");
    playUserApi<{ following: boolean }>(`/developers/by-slug/${encodeURIComponent(developerSlug)}/follow`)
      .then((result) => {
        if (active) {
          setFollowing(result.following);
          setLoadedForUser(requestKey);
        }
      })
      .catch((caught) => {
        if (active) {
          setError(errorMessage(caught));
          setLoadedForUser(requestKey);
        }
      })
      .finally(() => { if (active) setLoadingFollowState(false); });
    return () => { active = false; };
  }, [session?.user?.id, developerSlug, requestKey]);

  async function toggleFollow() {
    if (!session) {
      router.push(`/${locale}/login`);
      return;
    }
    const actorId = session.user.id;
    const nextFollowing = !visibleFollowing;
    setBusy(true);
    setError("");
    try {
      await playUserApi(`/developers/by-slug/${encodeURIComponent(developerSlug)}/follow`, {
        method: nextFollowing ? "POST" : "DELETE"
      });
      if (authClient.getSession) {
        const current = await authClient.getSession();
        if (current.data?.user?.id === actorId) setFollowing(nextFollowing);
      } else {
        setFollowing(nextFollowing);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="interaction-action">
      <button className="secondary-action" type="button" onClick={() => void toggleFollow()} disabled={busy || isPending || loadingFollowState || loadedForUser !== requestKey}>
        {busy ? (visibleFollowing ? t("unfollowing") : t("following")) : visibleFollowing ? t("unfollowPublisher") : t("followPublisher")}
      </button>
      {error ? <span className="interaction-error" role="alert">{error}</span> : null}
    </div>
  );
}

export function BookmarkAppButton({ appId, locale }: { appId: string; locale: string }) {
  const t = useTranslations("appDetail");
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const [saved, setSaved] = useState(false);
  const [loadedForUser, setLoadedForUser] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingBookmarkState, setLoadingBookmarkState] = useState(true);
  const [error, setError] = useState("");
  const requestKey = `${session?.user?.id ?? "anonymous"}:${appId}`;
  const visibleSaved = loadedForUser === requestKey && saved;

  useEffect(() => {
    let active = true;
    if (!session?.user?.id) {
      setSaved(false);
      setLoadedForUser(requestKey);
      setLoadingBookmarkState(false);
      setError("");
      return () => { active = false; };
    }
    setSaved(false);
    setLoadedForUser("");
    setLoadingBookmarkState(true);
    setError("");
    playUserApi<{ bookmarked: boolean }>(`/apps/${encodeURIComponent(appId)}/bookmark`)
      .then((result) => {
        if (active) {
          setSaved(result.bookmarked);
          setLoadedForUser(requestKey);
        }
      })
      .catch((caught) => {
        if (active) {
          setError(errorMessage(caught));
          setLoadedForUser(requestKey);
        }
      })
      .finally(() => { if (active) setLoadingBookmarkState(false); });
    return () => { active = false; };
  }, [session?.user?.id, appId, requestKey]);

  async function toggleBookmark() {
    if (!session) {
      router.push(`/${locale}/login`);
      return;
    }
    const actorId = session.user.id;
    const nextSaved = !visibleSaved;
    setBusy(true);
    setError("");
    try {
      await playUserApi(`/apps/${encodeURIComponent(appId)}/bookmark`, {
        method: nextSaved ? "POST" : "DELETE"
      });
      if (authClient.getSession) {
        const current = await authClient.getSession();
        if (current.data?.user?.id === actorId) setSaved(nextSaved);
      } else {
        setSaved(nextSaved);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="interaction-action">
      <button className="secondary-action" type="button" onClick={() => void toggleBookmark()} disabled={busy || isPending || loadingBookmarkState || loadedForUser !== requestKey}>
        {busy ? (visibleSaved ? t("removing") : t("saving")) : visibleSaved ? t("removeBookmark") : t("saveApp")}
      </button>
      {error ? <span className="interaction-error" role="alert">{error}</span> : null}
    </div>
  );
}

export function LoginForm({ locale }: { locale: string }) {
  const t = useTranslations("login");
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    if (!process.env.NEXT_PUBLIC_AUTH_URL) {
      setError(t("notConfigured"));
      setBusy(false);
      return;
    }
    try {
      const result = await authClient.signIn.email({ email: email.trim(), password });
      if (result.error) throw new Error(result.error.message ?? t("failed"));
      router.replace(`/${locale}/library`);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="account-form" onSubmit={submit}>
      <label htmlFor="play-login-email">{t("email")}</label>
      <input id="play-login-email" type="email" autoComplete="email" required maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} />
      <label htmlFor="play-login-password">{t("password")}</label>
      <input id="play-login-password" type="password" autoComplete="current-password" required minLength={12} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
      {error ? <p className="interaction-error" role="alert">{error}</p> : null}
      <button className="primary-link" type="submit" disabled={busy}>{busy ? t("working") : t("submit")}</button>
    </form>
  );
}

export function ReviewSubmissionForm({ appId, locale }: { appId: string; locale: string }) {
  const t = useTranslations("reviewForm");
  const authT = useTranslations("account");
  const { data: session, isPending } = authClient.useSession();
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setBusy(true);
    setError("");
    try {
      await playUserApi(`/apps/${encodeURIComponent(appId)}/reviews`, {
        method: "POST",
        body: JSON.stringify({ rating, title: title.trim() || null, body: body.trim() })
      });
      setSubmitted(true);
      setTitle("");
      setBody("");
    } catch (caught) {
      if (caught instanceof PlayUserApiError && caught.code === "CONFLICT") setError(t("alreadySubmitted"));
      else setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  if (isPending) return <p className="muted-copy">{t("checking")}</p>;
  if (!session) return <div className="review-submit-prompt"><p>{t("signInPrompt")}</p><Link className="primary-link" href={`/${locale}/login`}>{authT("signIn")}</Link></div>;
  if (submitted) return <p className="interaction-success" role="status">{t("pendingNotice")}</p>;

  return (
    <form className="account-form review-submit-form" onSubmit={submit}>
      <label htmlFor="play-review-rating">{t("rating")}</label>
      <select id="play-review-rating" value={rating} onChange={(event) => setRating(Number(event.target.value))}>
        {[5, 4, 3, 2, 1].map((value) => <option value={value} key={value}>{value} / 5</option>)}
      </select>
      <label htmlFor="play-review-title">{t("title")}</label>
      <input id="play-review-title" value={title} maxLength={160} onChange={(event) => setTitle(event.target.value)} />
      <label htmlFor="play-review-body">{t("body")}</label>
      <textarea id="play-review-body" value={body} required minLength={1} maxLength={5000} rows={5} onChange={(event) => setBody(event.target.value)} />
      {error ? <p className="interaction-error" role="alert">{error}</p> : null}
      <button className="primary-link" type="submit" disabled={busy || body.trim().length === 0}>{busy ? t("submitting") : t("submit")}</button>
      <p className="muted-copy">{t("moderationDisclosure")}</p>
    </form>
  );
}

type ReviewVote = "helpful" | "not_helpful";
type ReviewVoteState = { vote: ReviewVote | null; canVote: boolean };
type ReviewVoteContextValue = {
  states: Record<string, ReviewVoteState>;
  loading: boolean;
  error: string;
  updateVote(reviewId: string, vote: ReviewVote): void;
};
const ReviewVoteContext = createContext<ReviewVoteContextValue | null>(null);

export function ReviewVoteStateProvider({ reviewIds, children }: { reviewIds: string[]; children: ReactNode }) {
  const { data: session, isPending } = authClient.useSession();
  const [states, setStates] = useState<Record<string, ReviewVoteState>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [loadedKey, setLoadedKey] = useState("");
  const reviewIdKey = reviewIds.join(",");
  const requestKey = `${session?.user?.id ?? "anonymous"}:${reviewIdKey}`;

  useEffect(() => {
    if (!session?.user?.id || !reviewIdKey) {
      setStates({});
      setLoading(false);
      setError("");
      setLoadedKey(requestKey);
      return;
    }
    const controller = new AbortController();
    setStates({});
    setLoading(true);
    setError("");
    playUserApi<{ votes: Record<string, ReviewVoteState> }>(
      `/me/review-votes?reviewIds=${encodeURIComponent(reviewIdKey)}`, { signal: controller.signal }
    ).then((result) => {
      if (!controller.signal.aborted) {
        setStates(result.votes);
        setLoadedKey(requestKey);
      }
    }).catch((caught) => {
      if (!controller.signal.aborted) {
        setError(errorMessage(caught));
        setLoadedKey(requestKey);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [session?.user?.id, reviewIdKey, requestKey]);

  const value: ReviewVoteContextValue = {
    states, loading: isPending || loading || loadedKey !== requestKey, error,
    updateVote: (reviewId, vote) => setStates((current) => ({
      ...current, [reviewId]: { vote, canVote: true }
    }))
  };
  return <ReviewVoteContext.Provider value={value}>{children}</ReviewVoteContext.Provider>;
}

export function ReviewVoteControls({ reviewId, locale }: { reviewId: string; locale: string }) {
  const t = useTranslations("appReviews");
  const { data: session, isPending } = authClient.useSession();
  const voteContext = useContext(ReviewVoteContext);
  const state = voteContext?.states[reviewId];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function cast(nextVote: ReviewVote) {
    if (!session || !state?.canVote) return;
    setBusy(true);
    setError("");
    try {
      await playUserApi(`/reviews/${encodeURIComponent(reviewId)}/votes`, {
        method: "POST",
        body: JSON.stringify({ vote: nextVote })
      });
      voteContext?.updateVote(reviewId, nextVote);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  if (isPending) return null;
  if (!session) return <Link className="text-link" href={`/${locale}/login`}>{t("signInToVote")}</Link>;
  if (!voteContext || voteContext.loading || !state && !voteContext.error) return null;
  if (!state && voteContext.error) return <span className="interaction-error" role="alert">{voteContext.error}</span>;
  if (state && !state.canVote) return <span className="muted-copy">{t("notEligibleToVote")}</span>;
  return (
    <div className="review-vote-controls">
      {state?.vote ? <span className="interaction-success" role="status">{state.vote === "helpful" ? t("yourVoteHelpful") : t("yourVoteNotHelpful")}</span> : null}
      <button type="button" className="text-button" disabled={busy} onClick={() => void cast("helpful")}>{t("helpful")}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => void cast("not_helpful")}>{t("notHelpful")}</button>
      {error ? <span className="interaction-error" role="alert">{error}</span> : null}
    </div>
  );
}

export function PrivateLibrary({ locale }: { locale: string }) {
  const t = useTranslations("library");
  const authT = useTranslations("account");
  const { data: session, isPending } = authClient.useSession();
  const [data, setData] = useState<LibraryData | null>(null);
  const [loadedForUser, setLoadedForUser] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function load(signal?: AbortSignal) {
    const actorId = session?.user?.id;
    if (!actorId) return;
    setLoading(true);
    setError("");
    try {
      const result = await playUserApi<LibraryData>("/me/library?limit=50", signal ? { signal } : {});
      if (!signal?.aborted && authClient.getSession) {
        const current = await authClient.getSession();
        if (current.data?.user?.id === actorId) {
          setData(result);
          setLoadedForUser(actorId);
        }
      } else if (!signal?.aborted) {
        setData(result);
        setLoadedForUser(actorId);
      }
    } catch (caught) {
      if (!signal?.aborted) setError(errorMessage(caught));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    const actorId = session?.user?.id;
    if (!actorId) {
      setData(null);
      setLoadedForUser("");
      setError("");
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setData(null);
    setLoadedForUser("");
    void load(controller.signal);
    return () => controller.abort();
  }, [session?.user?.id]);

  async function removeBookmark(appId: string) {
    const actorId = session?.user?.id;
    if (!actorId) return;
    try {
      await playUserApi(`/apps/${encodeURIComponent(appId)}/bookmark`, { method: "DELETE" });
      const current = authClient.getSession ? await authClient.getSession() : null;
      if (!current || current.data?.user?.id === actorId) {
        setData((value) => value ? { ...value, bookmarks: value.bookmarks.filter((item) => item.appId !== appId) } : value);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  async function unfollowDeveloper(developerId: string) {
    const actorId = session?.user?.id;
    if (!actorId) return;
    try {
      await playUserApi(`/developers/${encodeURIComponent(developerId)}/follow`, { method: "DELETE" });
      const current = authClient.getSession ? await authClient.getSession() : null;
      if (!current || current.data?.user?.id === actorId) {
        setData((value) => value ? { ...value, follows: value.follows.filter((item) => item.developerId !== developerId) } : value);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  if (isPending) return <div className="empty-state">{t("checking")}</div>;
  if (!session) return <div className="empty-state"><p>{authT("privatePrompt")}</p><Link className="primary-link" href={`/${locale}/login`}>{authT("signIn")}</Link></div>;
  const visibleData = loadedForUser === session.user.id ? data : null;

  return (
    <div className="account-content">
      {error ? <p className="interaction-error" role="alert">{error}</p> : null}
      <section className="detail-panel">
        <div className="account-panel-heading"><h2>{t("savedApps")}</h2><button className="secondary-action" type="button" onClick={() => void load()} disabled={loading}>{t("refresh")}</button></div>
        {loading && !visibleData ? <p className="muted-copy">{t("loading")}</p> : visibleData?.bookmarks.length ? (
          <ul className="account-list">{visibleData.bookmarks.map((item) => <li key={item.appId}><div><Link href={`/${locale}/apps/${item.slug}`} className="text-link">{item.slug}</Link><time>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(item.createdAt))}</time></div><button className="text-button" type="button" onClick={() => void removeBookmark(item.appId)}>{t("remove")}</button></li>)}</ul>
        ) : <p className="muted-copy">{t("noSavedApps")}</p>}
      </section>
      <section className="detail-panel">
        <h2>{t("followedPublishers")}</h2>
        {visibleData?.follows.length ? <ul className="account-list">{visibleData.follows.map((item) => <li key={item.developerId}><div><strong>{item.displayName}</strong><time>{item.slug}</time></div><button className="text-button" type="button" onClick={() => void unfollowDeveloper(item.developerId)}>{t("remove")}</button></li>)}</ul> : <p className="muted-copy">{t("noFollows")}</p>}
      </section>
    </div>
  );
}

export function PrivateReviewHistory({ locale }: { locale: string }) {
  const t = useTranslations("myReviews");
  const authT = useTranslations("account");
  const { data: session, isPending } = authClient.useSession();
  const [reviews, setReviews] = useState<UserReview[] | null>(null);
  const [loadedForUser, setLoadedForUser] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const actorId = session?.user?.id;
    if (!actorId) {
      setReviews(null);
      setLoadedForUser("");
      setError("");
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setReviews(null);
    setLoadedForUser("");
    setLoading(true);
    setError("");
    playUserApi<UserReview[]>("/me/reviews?limit=50", { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setReviews(result);
          setLoadedForUser(actorId);
        }
      })
      .catch((caught) => {
        if (!controller.signal.aborted) {
          setError(errorMessage(caught));
          setLoadedForUser(actorId);
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [session?.user?.id]);

  if (isPending) return <div className="empty-state">{t("checking")}</div>;
  if (!session) return <div className="empty-state"><p>{authT("privatePrompt")}</p><Link className="primary-link" href={`/${locale}/login`}>{authT("signIn")}</Link></div>;
  const visibleReviews = loadedForUser === session.user.id ? reviews : null;

  return (
    <section className="account-content">
      {error ? <p className="interaction-error" role="alert">{error}</p> : null}
      {loading && !visibleReviews ? <div className="empty-state">{t("loading")}</div> : visibleReviews?.length ? visibleReviews.map((review) => {
        const visible = review.publishedRevision ?? review.pendingRevision;
        return (
          <article className="review-card" key={review.id}>
            <div className="review-card-head"><strong>{t("reviewForApp")}</strong><span className="pill gray">{review.status === "pending" ? t("status.pending") : review.status === "published" ? t("status.published") : review.status === "rejected" ? t("status.rejected") : t("status.other")}</span></div>
            <p className="muted-copy">{t("appReference")}: {review.appId}</p>
            {review.publishedRevision ? <div className="revision-block"><strong>{t("publishedVersion")}</strong><p>★ {review.publishedRevision.rating} {review.publishedRevision.title}</p><p>{review.publishedRevision.body}</p></div> : null}
            {review.pendingRevision ? <div className="revision-block pending"><strong>{t("pendingVersion")}</strong><p>★ {review.pendingRevision.rating} {review.pendingRevision.title}</p><p>{review.pendingRevision.body}</p></div> : null}
            {!visible ? <p className="muted-copy">{t("noRevision")}</p> : null}
            <time>{t("updatedAt")}: {new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(review.updatedAt))}</time>
          </article>
        );
      }) : <div className="empty-state">{t("empty")}</div>}
    </section>
  );
}

type MarketplaceNotification = {
  id: string;
  eventType: string;
  category: "security" | "account" | "app_update" | "review" | "policy" | "support";
  classification: "mandatory" | "optional";
  title: string;
  body: string;
  targetPath: string | null;
  readAt: string | null;
  createdAt: string;
};
type NotificationInboxData = { items: MarketplaceNotification[]; unreadCount: number };
type NotificationPreferences = {
  emailOptionalEnabled: boolean;
  emailFrequency: "immediate" | "daily" | "weekly";
};

export function PrivateNotifications({ locale }: { locale: string }) {
  const t = useTranslations("notifications");
  const authT = useTranslations("account");
  const { data: session, isPending } = authClient.useSession();
  const [data, setData] = useState<NotificationInboxData | null>(null);
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null);
  const [loadedForUser, setLoadedForUser] = useState("");
  const [loading, setLoading] = useState(false);
  const [markingId, setMarkingId] = useState("");
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [savedPreferences, setSavedPreferences] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const actorId = session?.user?.id;
    if (!actorId) {
      setData(null);
      setPreferences(null);
      setLoadedForUser("");
      setLoading(false);
      setError("");
      return;
    }
    const controller = new AbortController();
    setData(null);
    setPreferences(null);
    setLoadedForUser("");
    setLoading(true);
    setError("");
    setSavedPreferences(false);
    Promise.all([
      playUserApi<NotificationInboxData>("/me/notifications?limit=50", { signal: controller.signal }),
      playUserApi<NotificationPreferences>("/me/notification-preferences", { signal: controller.signal })
    ]).then(([inbox, preferenceData]) => {
      if (!controller.signal.aborted) {
        setData(inbox);
        setPreferences(preferenceData);
        setLoadedForUser(actorId);
      }
    }).catch((caught) => {
      if (!controller.signal.aborted) {
        setError(errorMessage(caught));
        setLoadedForUser(actorId);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [session?.user?.id]);

  async function markRead(notificationId: string) {
    const actorId = session?.user?.id;
    if (!actorId) return;
    setMarkingId(notificationId);
    setError("");
    try {
      await playUserApi(`/me/notifications/${encodeURIComponent(notificationId)}/read`, {
        method: "POST",
        body: "{}"
      });
      const stillActor = authClient.getSession
        ? (await authClient.getSession()).data?.user?.id === actorId
        : session?.user?.id === actorId;
      if (stillActor) {
        setData((value) => {
          if (!value) return value;
          const target = value.items.find((item) => item.id === notificationId);
          if (!target || target.readAt) return value;
          return {
            ...value,
            unreadCount: Math.max(0, value.unreadCount - 1),
            items: value.items.map((item) => item.id === notificationId
              ? { ...item, readAt: new Date().toISOString() }
              : item)
          };
        });
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setMarkingId("");
    }
  }

  async function savePreferences(patch: Partial<NotificationPreferences>) {
    const actorId = session?.user?.id;
    if (!actorId || !preferences) return;
    const next = { ...preferences, ...patch };
    setSavingPreferences(true);
    setSavedPreferences(false);
    setError("");
    try {
      const saved = await playUserApi<NotificationPreferences>("/me/notification-preferences", {
        method: "PATCH",
        body: JSON.stringify(next)
      });
      const stillActor = authClient.getSession
        ? (await authClient.getSession()).data?.user?.id === actorId
        : session?.user?.id === actorId;
      if (stillActor) {
        setPreferences(saved);
        setSavedPreferences(true);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSavingPreferences(false);
    }
  }

  if (isPending) return <div className="empty-state">{t("checking")}</div>;
  if (!session) return <div className="empty-state"><p>{t("privatePrompt")}</p><Link className="primary-link" href={`/${locale}/login`}>{authT("signIn")}</Link></div>;
  const visibleData = loadedForUser === session.user.id ? data : null;
  const visiblePreferences = loadedForUser === session.user.id ? preferences : null;

  return (
    <div className="account-content">
      {error ? <p className="interaction-error" role="alert">{error}</p> : null}
      <section className="detail-panel">
        <div className="account-panel-heading">
          <h2>{t("title")}</h2>
          {visibleData ? <span className="pill gray">{t("unreadCount")}: {visibleData.unreadCount}</span> : null}
        </div>
        {loading && !visibleData ? <p className="muted-copy">{t("loading")}</p> : visibleData?.items.length ? (
          <ul className="notification-list">
            {visibleData.items.map((item) => (
              <li className={item.readAt ? "notification-card" : "notification-card unread"} key={item.id}>
                <div className="notification-card-heading">
                  <strong>{item.title}</strong>
                  <span className="pill gray">{t(`categories.${item.category}`)}</span>
                </div>
                <p>{item.body}</p>
                <div className="notification-card-meta">
                  <span>{item.classification === "mandatory" ? t("mandatory") : t("optional")}</span>
                  <time dateTime={item.createdAt}>{new Intl.DateTimeFormat(locale === "zh-CN" ? "zh-CN" : "en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}</time>
                  <div className="notification-card-actions">
                    {item.targetPath ? <Link className="text-link" href={item.targetPath}>{t("open")}</Link> : null}
                    {!item.readAt ? <button className="text-button" type="button" disabled={markingId === item.id} onClick={() => void markRead(item.id)}>{t("markRead")}</button> : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : visibleData ? <p className="muted-copy">{t("empty")}</p> : null}
      </section>
      {visiblePreferences ? (
        <section className="detail-panel notification-preferences">
          <h2>{t("emailTitle")}</h2>
          <p className="muted-copy">{t("emailDescription")}</p>
          <label className="notification-toggle">
            <input
              type="checkbox"
              checked={visiblePreferences.emailOptionalEnabled}
              disabled={savingPreferences}
              onChange={(event) => void savePreferences({ emailOptionalEnabled: event.target.checked })}
            />
            <span>{t("emailEnabled")}</span>
          </label>
          <label className="notification-frequency" htmlFor="play-notification-frequency">{t("frequency")}</label>
          <select
            id="play-notification-frequency"
            value={visiblePreferences.emailFrequency}
            disabled={savingPreferences}
            onChange={(event) => void savePreferences({ emailFrequency: event.target.value as NotificationPreferences["emailFrequency"] })}
          >
            <option value="immediate">{t("immediate")}</option>
            <option value="daily">{t("daily")}</option>
            <option value="weekly">{t("weekly")}</option>
          </select>
          {savingPreferences ? <span className="muted-copy" role="status">{t("saving")}</span> : savedPreferences ? <span className="interaction-success" role="status">{t("saved")}</span> : null}
        </section>
      ) : null}
    </div>
  );
}
