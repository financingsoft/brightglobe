"use client";

import { useState } from "react";

type Props = {
  releaseId?: string | null;
  appSlug?: string;
  label: string;
  unavailableLabel: string;
};

export function DownloadReleaseButton({ releaseId, label, unavailableLabel }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function download() {
    const origin = process.env.NEXT_PUBLIC_PLAY_DOWNLOAD_API_URL?.replace(/\/$/, "");
    if (!origin || busy) {
      setError(unavailableLabel);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let targetReleaseId = releaseId ?? null;
      if (!targetReleaseId && appSlug) {
        const latestResponse = await fetch(
          origin + "/api/v1/play/apps/" + encodeURIComponent(appSlug) + "/latest-release",
          { method: "GET", headers: { accept: "application/json" }, cache: "no-store", credentials: "omit" }
        );
        const latestBody: unknown = await latestResponse.json();
        if (!latestResponse.ok || !latestBody || typeof latestBody !== "object" ||
            !("data" in latestBody) || !latestBody.data || typeof latestBody.data !== "object" ||
            !("releaseId" in latestBody.data) || typeof latestBody.data.releaseId !== "string") {
          throw new Error(unavailableLabel);
        }
        targetReleaseId = latestBody.data.releaseId;
      }
      if (!targetReleaseId) throw new Error(unavailableLabel);
      const response = await fetch(
        origin + "/api/v1/play/releases/" + encodeURIComponent(targetReleaseId) + "/download-url",
        { method: "GET", headers: { accept: "application/json" }, cache: "no-store", credentials: "omit" }
      );
      const body: unknown = await response.json();
      if (!response.ok || !body || typeof body !== "object" ||
          !("data" in body) || !body.data || typeof body.data !== "object" ||
          !("url" in body.data) || typeof body.data.url !== "string" ||
          !body.data.url.startsWith("https://") || !("meta" in body) || !body.meta || typeof body.meta !== "object" || !("schemaVersion" in body.meta) || body.meta.schemaVersion !== 1) {
        throw new Error(unavailableLabel);
      }
      window.location.assign(body.data.url);
    } catch {
      setError(unavailableLabel);
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="download-action">
      <button className="primary-link" type="button" onClick={() => void download()} disabled={busy} aria-busy={busy}>
        {busy ? unavailableLabel : label}
      </button>
      {error ? <span role="status" className="muted-copy">{error}</span> : null}
    </span>
  );
}
