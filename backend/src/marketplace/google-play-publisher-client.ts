export const GOOGLE_PLAY_ANDROID_PUBLISHER_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const GOOGLE_PLAY_API_BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const MAX_ANDROID_VERSION_CODE = 2_100_000_000;

export type GooglePlayReleaseStatus =
  | "draft" | "inProgress" | "halted" | "completed"
  | "readyToSendForReview" | "inReview" | "approved" | "rejected" | "notApproved";

export interface GooglePlayRelease {
  name?: string;
  versionCodes: string[];
  status: GooglePlayReleaseStatus;
  releaseNotes?: Array<{ language: string; text: string }>;
  countryTargeting?: unknown;
}

export interface GooglePlayTrackReleases {
  track: string;
  releases: GooglePlayRelease[];
}

export interface GooglePlayGeneratedApk {
  downloadId: string;
  kind: "split" | "standalone" | "universal" | "asset_pack_slice" | "recovery";
  metadata: Record<string, unknown>;
}

export interface GooglePlaySigningGroup {
  certificateSha256Hash: string;
  targetingInfo: Record<string, unknown>;
  apks: GooglePlayGeneratedApk[];
}

export interface GooglePlayGeneratedApks {
  signingGroups: GooglePlaySigningGroup[];
}

export class GooglePlayApiError extends Error {
  constructor(
    readonly code: "INVALID_INPUT" | "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "RATE_LIMITED" | "UPSTREAM" | "INVALID_RESPONSE",
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "GooglePlayApiError";
  }
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function requireAccessToken(token: string): string {
  const value = token.trim();
  if (!value || value.length > 8192 || /[\r\n]/.test(value)) {
    throw new GooglePlayApiError("INVALID_INPUT", "A valid Google Play access token is required.");
  }
  return value;
}

function validatePackageName(value: string): string {
  const packageName = value.trim();
  if (packageName.length > 255 || !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName)) {
    throw new GooglePlayApiError("INVALID_INPUT", "The Android package name is invalid.");
  }
  return packageName;
}

function validateVersionCode(value: string | number): string {
  const text = String(value);
  if (!/^\d{1,10}$/.test(text) || Number(text) < 1 || Number(text) > MAX_ANDROID_VERSION_CODE) {
    throw new GooglePlayApiError("INVALID_INPUT", "The Google Play version code is invalid.");
  }
  return text;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function mapStatus(status: unknown): GooglePlayReleaseStatus {
  const allowed = new Set<GooglePlayReleaseStatus>([
    "draft", "inProgress", "halted", "completed",
    "readyToSendForReview", "inReview", "approved", "rejected", "notApproved"
  ]);
  if (typeof status !== "string" || !allowed.has(status as GooglePlayReleaseStatus)) {
    throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned an unknown release status.");
  }
  return status as GooglePlayReleaseStatus;
}

function mapGeneratedApks(value: unknown): GooglePlayGeneratedApks {
  const root = asRecord(value);
  if (!root || !Array.isArray(root.generatedApks) || root.generatedApks.length > 32) {
    throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned invalid generated APK metadata.");
  }
  const signingGroups: GooglePlaySigningGroup[] = root.generatedApks.map((entry) => {
    const group = asRecord(entry);
    if (!group || typeof group.certificateSha256Hash !== "string" ||
        !group.certificateSha256Hash.trim() || group.certificateSha256Hash.length > 256 ||
        !asRecord(group.targetingInfo)) {
      throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned an invalid signing group.");
    }
    const apks: GooglePlayGeneratedApk[] = [];
    const append = (field: string, kind: GooglePlayGeneratedApk["kind"]) => {
      const entries = group[field];
      if (entries === undefined) return;
      if (!Array.isArray(entries) || entries.length > 4096) {
        throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned invalid APK entries.");
      }
      for (const item of entries) {
        const metadata = asRecord(item);
        const downloadId = metadata?.downloadId;
        if (!metadata || typeof downloadId !== "string" || !downloadId.trim() || downloadId.length > 512) {
          throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned an APK without a valid download ID.");
        }
        apks.push({ downloadId, kind, metadata });
      }
    };
    append("generatedSplitApks", "split");
    append("generatedStandaloneApks", "standalone");
    append("generatedAssetPackSlices", "asset_pack_slice");
    append("generatedRecoveryModules", "recovery");
    if (group.generatedUniversalApk !== undefined) {
      const metadata = asRecord(group.generatedUniversalApk);
      const downloadId = metadata?.downloadId;
      if (!metadata || typeof downloadId !== "string" || !downloadId.trim() || downloadId.length > 512) {
        throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned an invalid universal APK.");
      }
      apks.push({ downloadId, kind: "universal", metadata });
    }
    return {
      certificateSha256Hash: group.certificateSha256Hash,
      targetingInfo: group.targetingInfo as Record<string, unknown>,
      apks
    };
  });
  return { signingGroups };
}

async function parseApiError(response: Response): Promise<never> {
  const status = response.status;
  if (status === 401) throw new GooglePlayApiError("UNAUTHORIZED", "Google Play authorization expired or is invalid.", status);
  if (status === 403) throw new GooglePlayApiError("FORBIDDEN", "The connected Google Play account cannot access this app or API.", status);
  if (status === 404) throw new GooglePlayApiError("NOT_FOUND", "The requested Google Play app, track or generated APK was not found.", status);
  if (status === 429) throw new GooglePlayApiError("RATE_LIMITED", "Google Play API quota was exceeded; retry with bounded backoff.", status);
  throw new GooglePlayApiError("UPSTREAM", "Google Play API request failed.", status);
}

export class GooglePlayPublisherClient {
  constructor(private readonly fetcher: FetchLike = fetch) {}

  private async json<T>(url: string, accessToken: string): Promise<T> {
    const response = await this.fetcher(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${requireAccessToken(accessToken)}`,
        Accept: "application/json"
      },
      redirect: "error"
    });
    if (!response.ok) return parseApiError(response);
    try {
      return await response.json() as T;
    } catch {
      throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned malformed JSON.", response.status);
    }
  }

  async listTrackReleases(input: {
    accessToken: string;
    packageName: string;
    track: string;
  }): Promise<GooglePlayTrackReleases> {
    const packageName = validatePackageName(input.packageName);
    const track = input.track.trim();
    if (!/^[a-zA-Z0-9:_-]{1,100}$/.test(track)) {
      throw new GooglePlayApiError("INVALID_INPUT", "The Google Play release track is invalid.");
    }
    const url = `${GOOGLE_PLAY_API_BASE}/applications/${encodeURIComponent(packageName)}/tracks/${encodeURIComponent(track)}/releases`;
    const body = asRecord(await this.json<unknown>(url, input.accessToken));
    if (!body || !Array.isArray(body.releases) || body.releases.length > 20) {
      throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned invalid track release metadata.");
    }
    const releases = body.releases.map((item): GooglePlayRelease => {
      const release = asRecord(item);
      if (!release || !Array.isArray(release.versionCodes) || release.versionCodes.length > 100 ||
          !release.versionCodes.every((code) => typeof code === "string" && /^\d{1,10}$/.test(code) &&
            Number(code) > 0 && Number(code) <= MAX_ANDROID_VERSION_CODE)) {
        throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned an invalid release version.");
      }
      const releaseNotes = release.releaseNotes;
      if (releaseNotes !== undefined && (!Array.isArray(releaseNotes) || releaseNotes.length > 100 ||
          !releaseNotes.every((note) => {
            const record = asRecord(note);
            return !!record && typeof record.language === "string" && typeof record.text === "string";
          }))) {
        throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned invalid release notes.");
      }
      return {
        ...(typeof release.name === "string" ? { name: release.name.slice(0, 256) } : {}),
        versionCodes: release.versionCodes as string[],
        status: mapStatus(release.status),
        ...(releaseNotes ? { releaseNotes: releaseNotes as Array<{ language: string; text: string }> } : {}),
        ...(release.countryTargeting !== undefined ? { countryTargeting: release.countryTargeting } : {})
      };
    });
    return { track, releases };
  }

  async listGeneratedApks(input: {
    accessToken: string;
    packageName: string;
    versionCode: string | number;
  }): Promise<GooglePlayGeneratedApks> {
    const packageName = validatePackageName(input.packageName);
    const versionCode = validateVersionCode(input.versionCode);
    const url = `${GOOGLE_PLAY_API_BASE}/applications/${encodeURIComponent(packageName)}/generatedApks/${versionCode}`;
    return mapGeneratedApks(await this.json<unknown>(url, input.accessToken));
  }

  async downloadGeneratedApk(input: {
    accessToken: string;
    packageName: string;
    versionCode: string | number;
    downloadId: string;
  }): Promise<{ body: ReadableStream<Uint8Array>; contentLength: number | null; contentType: string }> {
    const packageName = validatePackageName(input.packageName);
    const versionCode = validateVersionCode(input.versionCode);
    const downloadId = input.downloadId.trim();
    if (!downloadId || downloadId.length > 512 || /[\r\n]/.test(downloadId)) {
      throw new GooglePlayApiError("INVALID_INPUT", "The generated APK download ID is invalid.");
    }
    const url = `${GOOGLE_PLAY_API_BASE}/applications/${encodeURIComponent(packageName)}/generatedApks/${versionCode}/downloads/${encodeURIComponent(downloadId)}:download`;
    const response = await this.fetcher(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${requireAccessToken(input.accessToken)}` },
      redirect: "error"
    });
    if (!response.ok) return parseApiError(response);
    if (!response.body) throw new GooglePlayApiError("INVALID_RESPONSE", "Google Play returned an empty APK response.");
    const rawLength = response.headers.get("content-length");
    const contentLength = rawLength && /^\d+$/.test(rawLength) ? Number(rawLength) : null;
    return {
      body: response.body,
      contentLength: Number.isSafeInteger(contentLength) ? contentLength : null,
      contentType: response.headers.get("content-type") ?? "application/octet-stream"
    };
  }
}
