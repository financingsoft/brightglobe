export interface MarketplaceNotificationEmailItem {
  title: string;
  body: string;
  targetPath: string | null;
}

export interface MarketplaceNotificationEmailInput {
  recipientEmail: string;
  classification: "mandatory" | "optional";
  notifications: MarketplaceNotificationEmailItem[];
  idempotencyKey: string;
}

export class MarketplaceNotificationProviderError extends Error {
  constructor(readonly status: number | null) {
    super(status === null
      ? "The notification email provider request failed."
      : "The notification email provider returned HTTP " + status + ".");
    this.name = "MarketplaceNotificationProviderError";
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeTarget(linkOrigin: string, path: string | null): string | null {
  if (!path || path.length > 500 || !path.startsWith("/") || path.startsWith("//") ||
      path.includes("..") || path.includes("#") || path.includes("\\")) return null;
  const origin = new URL(linkOrigin);
  if (origin.protocol !== "https:" || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash) return null;
  return new URL(path, origin).toString();
}

export function buildMarketplaceNotificationEmail(
  input: Pick<MarketplaceNotificationEmailInput, "classification" | "notifications">,
  options: { linkOrigin: string }
) {
  const mandatory = input.classification === "mandatory";
  const subject = mandatory ? "Important BrightGlobe account notice" : "BrightGlobe updates";
  const text = [
    mandatory ? "Important account notice" : "You have new BrightGlobe updates",
    ...input.notifications.map((item) => [
      item.title,
      item.body,
      safeTarget(options.linkOrigin, item.targetPath) ?? ""
    ].filter(Boolean).join("\n"))
  ].join("\n\n");
  const htmlItems = input.notifications.map((item) => {
    const title = escapeHtml(item.title);
    const body = escapeHtml(item.body);
    const target = safeTarget(options.linkOrigin, item.targetPath);
    const link = target
      ? '<p><a href="' + escapeHtml(target) + '" style="color:#b7a0ed">Open BrightGlobe</a></p>'
      : "";
    return '<li style="margin:0 0 20px"><h2 style="font-size:16px">' + title +
      '</h2><p style="line-height:1.6">' + body + "</p>" + link + "</li>";
  }).join("");
  return {
    subject,
    text,
    html: '<!doctype html><html><body style="margin:0;padding:32px;background:#071225;color:#eaf2ff;font-family:Arial,sans-serif"><main style="max-width:560px;margin:0 auto;padding:32px;background:#101e35;border:1px solid #263a5b;border-radius:16px"><p style="color:#9eb4d7;font-size:12px;letter-spacing:2px">BRIGHTGLOBE</p><h1 style="font-size:22px">' +
      (mandatory ? "Important account notice" : "Your updates") +
      '</h1><ul style="padding-left:20px">' + htmlItems +
      '</ul><p style="color:#9eb0cc;font-size:12px">You can manage optional email notifications in your BrightGlobe notification preferences. Mandatory security, account and policy notices are sent regardless of optional email preferences.</p></main></body></html>'
  };
}

export function createResendMarketplaceNotificationDelivery(options: {
  apiKey: string;
  from: string;
  linkOrigin: string;
  fetcher?: typeof fetch;
}) {
  const fetcher = options.fetcher ?? fetch;
  return {
    async send(input: MarketplaceNotificationEmailInput): Promise<string | null> {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.recipientEmail) ||
          !/^[A-Za-z0-9._:-]{16,256}$/.test(input.idempotencyKey) ||
          input.notifications.length < 1 || input.notifications.length > 20) {
        throw new TypeError("Notification email delivery input is invalid.");
      }
      const message = buildMarketplaceNotificationEmail(input, { linkOrigin: options.linkOrigin });
      let response: Response;
      try {
        response = await fetcher("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + options.apiKey,
            "Content-Type": "application/json",
            Accept: "application/json",
            "Idempotency-Key": input.idempotencyKey
          },
          body: JSON.stringify({
            from: options.from,
            to: [input.recipientEmail],
            subject: message.subject,
            text: message.text,
            html: message.html
          }),
          signal: AbortSignal.timeout(10000)
        });
      } catch {
        throw new MarketplaceNotificationProviderError(null);
      }
      if (!response.ok) throw new MarketplaceNotificationProviderError(response.status);
      const result = await response.json().catch(() => null) as { id?: unknown } | null;
      return typeof result?.id === "string" ? result.id.slice(0, 120) : null;
    }
  };
}
