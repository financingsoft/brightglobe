const configuredApiBase = process.env.NEXT_PUBLIC_STAFF_REVIEW_API_URL;
if (!configuredApiBase) throw new Error("NEXT_PUBLIC_STAFF_REVIEW_API_URL is required.");
const apiBase = configuredApiBase.replace(/\/$/, "");

export class StaffApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string
  ) {
    super(message);
    this.name = "StaffApiError";
  }
}

type ApiEnvelope<T> = { data: T };
type ApiErrorBody = { error?: { code?: string; message?: string } };

export async function staffApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!path.startsWith("/api/v1/staff/") || path.startsWith("//") || path.includes("..")) {
    throw new Error("Invalid Staff Review API path.");
  }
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
  const body = await response.json().catch(() => null) as (ApiEnvelope<T> & ApiErrorBody) | ApiErrorBody | null;
  if (!response.ok) {
    const message = body && "error" in body && typeof body.error?.message === "string"
      ? body.error.message
      : response.status === 403
        ? "Your staff account does not have permission for this operation."
        : response.status === 401
          ? "Your staff session has expired. Sign in again."
          : "The Staff Review request could not be completed.";
    const code = body && "error" in body && typeof body.error?.code === "string"
      ? body.error.code
      : "STAFF_API_ERROR";
    throw new StaffApiError(message, response.status, code);
  }
  if (!body || !("data" in body)) throw new StaffApiError("The Staff Review API returned an invalid response.", 502, "INVALID_API_ENVELOPE");
  return body.data;
}

export async function staffDownload(path: string, filename: string): Promise<void> {
  if (!path.startsWith("/api/v1/staff/") || path.startsWith("//") || path.includes("..")) {
    throw new Error("Invalid Staff Review API path.");
  }
  if (!/^[A-Za-z0-9._-]+\\.csv$/.test(filename)) {
    throw new Error("Invalid Staff Review export filename.");
  }
  const response = await fetch(apiBase + path, {
    credentials: "include",
    cache: "no-store",
    headers: { Accept: "text/csv" }
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as ApiErrorBody | null;
    throw new StaffApiError(
      body?.error?.message ?? (response.status === 403
        ? "Your staff account does not have permission to export this data."
        : "The Staff Review export could not be completed."),
      response.status,
      body?.error?.code ?? "STAFF_EXPORT_ERROR"
    );
  }
  if (!/text\\/csv/i.test(response.headers.get("Content-Type") ?? "")) {
    throw new StaffApiError("The Staff Review API returned an invalid export content type.", 502, "INVALID_EXPORT_CONTENT_TYPE");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function newIdempotencyKey() {
  return crypto.randomUUID();
}

async function issueStepUp(operation: string, code: string): Promise<{ token: string }> {
  const response = await fetch(apiBase + "/api/v1/staff/step-up/", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ code, method: "totp", operation })
  });
  const body = await response.json().catch(() => null) as {
    operation?: unknown;
    token?: unknown;
    singleUse?: unknown;
    expiresAt?: unknown;
    error?: { code?: string; message?: string };
  } | null;
  if (!response.ok) {
    throw new StaffApiError(
      body?.error?.message ?? "The staff second-factor verification could not be completed.",
      response.status,
      body?.error?.code ?? "STAFF_STEP_UP_ERROR"
    );
  }
  const expiresAt = typeof body?.expiresAt === "string" ? Date.parse(body.expiresAt) : Number.NaN;
  if (!body || body.operation !== operation || body.singleUse !== true || typeof body.token !== "string" || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new StaffApiError("The Staff Review API returned an invalid or expired action-bound step-up grant.", 502, "INVALID_STEP_UP_ENVELOPE");
  }
  return { token: body.token };
}

export async function staffAction<T>(input: {
  path: string;
  body?: Record<string, unknown>;
  idempotencyKey?: string;
  stepUp?: { operation: string; code: string };
}): Promise<T> {
  let stepUpToken: string | undefined;
  if (input.stepUp) {
    const grant = await issueStepUp(input.stepUp.operation, input.stepUp.code);
    stepUpToken = grant.token;
  }
  const headers: Record<string, string> = {};
  if (input.idempotencyKey) headers["Idempotency-Key"] = input.idempotencyKey;
  if (stepUpToken) headers["X-BG-Staff-Step-Up"] = stepUpToken;
  return staffApi<T>(input.path, {
    method: "POST",
    headers,
    body: input.body ? JSON.stringify(input.body) : undefined
  });
}
