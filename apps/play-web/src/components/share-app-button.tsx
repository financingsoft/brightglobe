"use client";

import { useState } from "react";

type ShareAppButtonProps = {
  title: string;
  label: string;
  copiedLabel: string;
  unavailableLabel: string;
};

export function ShareAppButton({ title, label, copiedLabel, unavailableLabel }: ShareAppButtonProps) {
  const [message, setMessage] = useState("");

  async function share() {
    setMessage("");
    const url = window.location.href;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title, url });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setMessage(copiedLabel);
        return;
      }
      setMessage(unavailableLabel);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setMessage(unavailableLabel);
    }
  }

  return (
    <div className="share-control">
      <button type="button" className="secondary-button" onClick={share}>{label}</button>
      <span className="share-feedback" role="status" aria-live="polite">{message}</span>
    </div>
  );
}
