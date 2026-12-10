"use client";

import { useState } from "react";

type Props = {
  releaseId: string;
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
      const response = await fetch(
        origin + "/api/v1/play/releases/" + encodeURIComponent(releaseId) + "/download-url",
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
