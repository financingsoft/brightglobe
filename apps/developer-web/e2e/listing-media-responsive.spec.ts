import { expect, test } from "@playwright/test";
import {
  appId, createPortalMockState, developerId, installPortalMocks, uploadId
} from "./portal-fixtures.js";

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 }
]) {
  test("Listing media upload stays private and usable at " + viewport.name + " viewport", async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const state = createPortalMockState();
    await installPortalMocks(page, state);

    await page.goto("/organizations/" + developerId + "/apps/" + appId);
    await expect(page.getByRole("heading", { name: "Example App" })).toBeVisible();
    const noHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noHorizontalOverflow, viewport.name + " media workspace must not overflow horizontally").toBe(true);

    await page.locator("#listing-media-file").setInputFiles({
      name: "screenshot.png",
      mimeType: "image/png",
      buffer: Buffer.from("test")
    });
    const upload = page.getByRole("button", { name: "Upload media to quarantine" });
    await expect(upload).toBeEnabled();
    await upload.scrollIntoViewIfNeeded();
    await upload.click();

    await expect(page.getByRole("status").filter({ hasText: "Media is in private quarantine" })).toBeVisible();
    await expect(page.getByText("uploaded_quarantined")).toBeVisible();
    await expect(page.getByText(/Scan: pending/)).toBeVisible();
    await expect(page.getByText(/Attachable: No/)).toBeVisible();

    expect(state.mediaCreatePayload).toEqual({ declaredMime: "image/png", expectedSizeBytes: 4 });
    expect(state.mediaPartBytes).toBe(4);
    expect(state.mediaComplete).toBe(true);
    expect(state.mediaUploaded).toBe(true);
    expect(uploadId).toBe("66666666-6666-4666-8666-666666666666");
  });
}
