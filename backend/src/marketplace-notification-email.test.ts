import assert from "node:assert/strict";
import test from "node:test";
import {
  buildMarketplaceNotificationEmail,
  createResendMarketplaceNotificationDelivery,
  MarketplaceNotificationProviderError
} from "./marketplace-notification-email.js";

const digest = {
  recipientEmail: "member@example.com",
  classification: "optional" as const,
  notifications: [{
    title: "<Account update>",
    body: "Your support case has a new response & an update.",
    targetPath: "/play/support"
  }],
  idempotencyKey: "bg-notification:018f47b2-5c20-7a00-8000-000000000001:" + "a".repeat(64)
};

test("notification email safely escapes content and resolves only same-origin relative links", () => {
  const message = buildMarketplaceNotificationEmail(digest, { linkOrigin: "https://open.globeapps.com" });
  assert.match(message.html, /&lt;Account update&gt;/);
  assert.match(message.html, /support case has a new response &amp; an update/);
  assert.ok(message.html.includes("https://open.globeapps.com/play/support"));
  assert.equal(message.html.includes("<Account update>"), false);
});

test("notification email rejects external and path-traversal targets", () => {
  const message = buildMarketplaceNotificationEmail({
    classification: "optional",
    notifications: [
      { title: "External", body: "Safe summary", targetPath: "//evil.example/path" },
      { title: "Traversal", body: "Safe summary", targetPath: "/../../outside" }
    ]
  }, { linkOrigin: "https://open.globeapps.com" });
  assert.doesNotMatch(message.html, /evil\.example|outside/);
  assert.doesNotMatch(message.text, /evil\.example|outside/);
});

test("mandatory notification email is clearly classified and does not expose private payload fields", () => {
  const message = buildMarketplaceNotificationEmail({
    classification: "mandatory",
    notifications: [{ title: "Security notice", body: "A sign-in setting changed.", targetPath: null }]
  }, { linkOrigin: "https://open.globeapps.com" });
  assert.equal(message.subject, "Important BrightGlobe account notice");
  assert.match(message.text, /Important account notice/);
  assert.doesNotMatch(message.text, /token|secret|evidence|credential/i);
});

test("Resend notification delivery sends a stable idempotency key", async () => {
  let captured: RequestInit | undefined;
  const sender = createResendMarketplaceNotificationDelivery({
    apiKey: "test-secret",
    from: "BrightGlobe <verified-sender@example.com>",
    linkOrigin: "https://open.globeapps.com",
    fetcher: async (_input, init) => {
      captured = init;
      return Response.json({ id: "resend-message-123" });
    }
  });
  const result = await sender.send(digest);
  assert.equal(result, "resend-message-123");
  assert.equal(captured?.method, "POST");
  assert.equal((captured?.headers as Record<string, string>)["Idempotency-Key"], digest.idempotencyKey);
  assert.match(String((captured?.headers as Record<string, string>).Authorization), /^Bearer test-secret$/);
});

test("provider failures never expose response bodies", async () => {
  const sender = createResendMarketplaceNotificationDelivery({
    apiKey: "test-secret",
    from: "BrightGlobe <verified-sender@example.com>",
    linkOrigin: "https://open.globeapps.com",
    fetcher: async () => new Response("private provider details", { status: 503 })
  });
  await assert.rejects(
    () => sender.send(digest),
    (error: unknown) => error instanceof MarketplaceNotificationProviderError && error.status === 503 &&
      !error.message.includes("private provider details")
  );
});
