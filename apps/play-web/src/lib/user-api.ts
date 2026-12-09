"use client";

const apiBase = process.env.NEXT_PUBLIC_PLAY_API_URL?.replace(/\/$/, "");

type ApiEnvelope<T> = { data: T };
type ApiError = { error?: { code?: string; message?: string } };

export class PlayUserApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = "PlayUserApiError";
  }
}

export async function playUserApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Invalid Globe Play API path.");
  if (!apiBase) throw new PlayUserApiError("The account service is not configured for this site.", 503, "API_NOT_CONFIGURED");
  const response = await fetch(apiBase + path, {
    ...init,
    credentials: "include",
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers
    }
  });
  const body = await response.json().catch(() => null) as (ApiEnvelope<T> & ApiError) | null;
  if (!response.ok) {
    throw new PlayUserApiError(
      body?.error?.message ?? "The account request could not be completed.",
      response.status,
      body?.error?.code ?? "API_ERROR"
    );
  }
  if (!body || !("data" in body)) throw new PlayUserApiError("The account service returned an invalid response.", 502, "INVALID_API_ENVELOPE");
  return body.data;
}
