import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createPortalMockState, developerId, appId, installPortalMocks } from "./portal-fixtures.js";

const apiPath = "/staging/play-private/api/v1/play";

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 }
]) {
  test("developer analytics are private, aggregate-only and responsive at " + viewport.name, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await installPortalMocks(page, createPortalMockState());
    let requestedAppId: string | null = null;

    await page.route("**" + apiPath + "/developers/" + developerId + "/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.slice(apiPath.length);
      if (request.method() === "OPTIONS") {
        await route.fulfill({
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "http://127.0.0.1:3000",
            "Access-Control-Allow-Credentials": "true",
            "Access-Control-Allow-Methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS",
            "Access-Control-Allow-Headers": "Accept,Content-Type,Idempotency-Key",
            Vary: "Origin"
          }
        });
        return;
      }
      if (path === "/developers/" + developerId + "/apps" && request.method() === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:3000", "Access-Control-Allow-Credentials": "true", Vary: "Origin" },
          body: JSON.stringify({ data: [{
            id: appId, slug: "example-app", appType: "app", status: "published",
            createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
            localizations: [{ locale: "en", name: "=1+1", status: "published", revisionNumber: 1 }]
          }] })
        });
        return;
      }
      if (path === "/developers/" + developerId + "/analytics" && request.method() === "GET") {
        requestedAppId = url.searchParams.get("appId");
        const from = url.searchParams.get("from") ?? "2026-12-01";
        const to = url.searchParams.get("to") ?? "2026-12-07";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:3000", "Access-Control-Allow-Credentials": "true", Vary: "Origin" },
          body: JSON.stringify({ data: {
            from: from + "T00:00:00.000Z",
            toExclusive: to + "T00:00:00.000Z",
            appId: requestedAppId,
            totals: {
              impression: null, detail_view: 0, search_result_click: 12, outbound_store_click: 4,
              download_authorized: 3, download_started: 2, download_completed: 1, install_verified: 0
            },
            daily: [{
              date: from,
              impression: null, detail_view: 0, search_result_click: 12, outbound_store_click: 4,
              download_authorized: 3, download_started: 2, download_completed: 1, install_verified: 0
            }]
          } })
        });
        return;
      }
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:3000", "Access-Control-Allow-Credentials": "true" },
        body: JSON.stringify({ error: { code: "NOT_FOUND", message: "Unexpected analytics API request: " + request.method() + " " + path } })
      });
    });

    await page.goto("/organizations/" + developerId + "/analytics");
    await expect(page.getByRole("heading", { name: "Developer analytics" })).toBeVisible();
    const impressions = page.locator(".analytics-metric").filter({ hasText: "Impressions" });
    await expect(impressions.getByText("Suppressed", { exact: true })).toBeVisible();
    const detailViews = page.locator(".analytics-metric").filter({ hasText: "Detail views" });
    await expect(detailViews.getByText("0", { exact: true })).toBeVisible();
    const verifiedInstalls = page.locator(".analytics-metric").filter({ hasText: "Verified installs" });
    await expect(verifiedInstalls.getByText("Not instrumented", { exact: true })).toBeVisible();
    await expect(page.getByText(/download completion is not an install/i)).toBeVisible();

    await page.getByLabel("App").selectOption(appId);
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect.poll(() => requestedAppId).toBe(appId);
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^globe-play-analytics-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
    const downloadPath = await download.path();
    if (!downloadPath) throw new Error("The analytics CSV download did not produce a file.");
    const csv = await readFile(downloadPath, "utf8");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"SUPPRESSED"');
    expect(csv).toContain('"NOT_INSTRUMENTED"');
    expect(csv).toContain('"\'=1+1"');
    expect(csv).not.toMatch(/canonicalUserId|sessionId/);

    const noHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noHorizontalOverflow, viewport.name + " analytics layout must not overflow horizontally").toBe(true);
  });
}
