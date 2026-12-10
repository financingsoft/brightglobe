export type PublicLocale = "en" | "zh-CN";

export type PublicAppDetail = {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  description: string;
  appType: "app" | "game";
  contentLocale: string;
  publisher: {
    slug: string;
    name: string;
    verificationStatus: "verified" | "unverified";
    websiteUrl: string | null;
  };
  categories: Array<{ slug: string; name: string }>;
  media: Array<{
    type: "icon" | "screenshot" | "video" | "banner";
    url: string;
    alt: string;
    width: number | null;
    height: number | null;
  }>;
  platforms: Array<{
    platform: string;
    minimumOsVersion: string | null;
    availabilityStatus: "available" | "unavailable" | "limited";
  }>;
  latestVersions: Array<{
    platform: string;
    versionName: string;
    releaseId?: string | null;
    releasedAt: string | null;
    releaseNotes: string | null;
    distribution: Array<{
      type: "official_store_link" | "developer_download";
      label: string;
      url: string;
    }>;
  }>;
  privacyPolicyUrl: string | null;
  supportUrl: string | null;
  websiteUrl: string | null;
  rating?: { average: number; count: number };
  publishedAt: string;
  updatedAt: string;
};

export type PublicReviewPage = {
  app: { slug: string; name: string };
  rating?: { average: number; count: number };
  items: Array<{
    id: string;
    title: string | null;
    body: string;
    rating: number | null;
    author: { displayName: string; publisherAffiliation: "none" | "developer" | "employee" | "other" };
    appVersion: string | null;
    createdAt: string;
    publisherResponse?: { body: string; publishedAt: string } | null;
  }>;
  pageInfo: { nextCursor: string | null; hasNextPage: boolean };
};

type ApiEnvelope<T> = {
  data: T;
  meta: { schemaVersion: 1; contentLocale: string; requestedLocale: string };
};

const origin = process.env.PLAY_API_ORIGIN?.replace(/\/$/, "");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class PublicApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly requestId: string | null
  ) {
    super(message);
    this.name = "PublicApiError";
  }
}

async function readEnvelope<T>(path: string, revalidateSeconds = 600): Promise<T | null> {
  if (!origin) throw new PublicApiError("The public catalogue is not configured.", 503, "PUBLIC_API_NOT_CONFIGURED", null);
  try {
    const response = await fetch(new URL(path, origin), {
      headers: { accept: "application/json" },
      next: { revalidate: revalidateSeconds }
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      const error = isRecord(body) && isRecord(body.error) ? body.error : null;
      throw new PublicApiError(
        typeof error?.message === "string" ? error.message : "The public catalogue request failed.",
        response.status,
        typeof error?.code === "string" ? error.code : "PUBLIC_API_ERROR",
        typeof error?.requestId === "string" ? error.requestId : response.headers.get("X-Request-Id")
      );
    }
    const body: unknown = await response.json();
    if (!isRecord(body) || !isRecord(body.data) || !isRecord(body.meta) || body.meta.schemaVersion !== 1) {
      throw new PublicApiError("The public catalogue returned an invalid response.", 502, "INVALID_API_ENVELOPE", response.headers.get("X-Request-Id"));
    }
    return body.data as T;
  } catch (error) {
    if (error instanceof PublicApiError) throw error;
    throw new PublicApiError("The public catalogue is temporarily unavailable.", 503, "PUBLIC_API_UNAVAILABLE", null);
  }
}

export function getPublicApp(slug: string, locale: PublicLocale) {
  const path = `/api/v1/play/apps/${encodeURIComponent(slug)}?locale=${encodeURIComponent(locale)}`;
  return readEnvelope<PublicAppDetail>(path);
}

export function getPublicReviews(slug: string, locale: PublicLocale, cursor?: string) {
  const query = new URLSearchParams({ locale, limit: "20" });
  if (cursor) query.set("cursor", cursor);
  const path = `/api/v1/play/apps/${encodeURIComponent(slug)}/reviews?${query.toString()}`;
  return readEnvelope<PublicReviewPage>(path, 120);
}
