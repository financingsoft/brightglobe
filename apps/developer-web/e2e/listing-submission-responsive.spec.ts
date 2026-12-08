import { expect, test } from "@playwright/test";
import {
  appId, createPortalMockState, developerId, installPortalMocks, privacyDisclosure
} from "./portal-fixtures.js";

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 }
]) {
  test("developer listing submission has the same contract at " + viewport.name + " viewport", async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const state = createPortalMockState();
    await installPortalMocks(page, state);

    await page.goto("/organizations/" + developerId + "/apps/" + appId);
    await expect(page.getByRole("heading", { name: "Example App" })).toBeVisible();
    const submit = page.getByRole("button", { name: "Submit all draft locales for review" });
    await expect(submit).toBeVisible();

    const noHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noHorizontalOverflow, viewport.name + " layout must not overflow horizontally").toBe(true);

    await submit.scrollIntoViewIfNeeded();
    await submit.click();

    await expect(page.getByRole("status").filter({ hasText: "Listing submission #1" })).toBeVisible();
    expect(state.patchPayload).toBeDefined();
    expect(state.patchPayload?.rightsConfirmed).toBe(true);
    expect(state.patchPayload?.privacyDisclosure).toEqual(privacyDisclosure);
    expect(Array.isArray(state.patchPayload?.platformTargets)).toBe(true);
    expect(state.submissionRequest).toBeDefined();
    expect(state.submissionRequest?.body).toEqual({});
    expect(state.submissionRequest?.idempotencyKey).toMatch(/^[A-Za-z0-9._:-]{16,128}$/);
  });
}
