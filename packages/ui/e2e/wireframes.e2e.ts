import { expect, test } from "@playwright/test";

/**
 * The grey wireframes of one sheet to edit a category (#294), each story screenshotted whole on
 * the desktop Chromium, so that the maintainer chooses a layout from the pull request without
 * running Storybook. Light only: they are grey. The phone's stories at the width they declare
 * (Storybook's mobile1, 320 px).
 *
 * The references come from CI (the `references` job of `.github/workflows/ci.yml`), never from a
 * local browser.
 */
const SHOTS: ReadonlyArray<{ id: string; width?: number }> = [
  { id: "wireframes-category-sheet--today" },
  { id: "wireframes-category-sheet--sheet-a" },
  { id: "wireframes-category-sheet--sheet-b" },
  { id: "wireframes-category-sheet--sheet-a-on-phone", width: 320 },
  { id: "wireframes-category-sheet--sheet-b-on-phone", width: 320 },
  { id: "wireframes-category-sheet--states" },
  { id: "wireframes-category-sheet--open-and-close" },
];

for (const shot of SHOTS) {
  test(shot.id, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Screenshotted on the desktop Chromium");

    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });

    if (shot.width !== undefined) {
      await page.setViewportSize({ width: shot.width, height: 568 });
    }

    await page.goto(`/iframe.html?id=${shot.id}&viewMode=story`);
    await page.locator("#storybook-root > *").first().waitFor();
    await page.evaluate(async () => {
      await document.fonts.ready;
    });

    await expect(page).toHaveScreenshot(`${shot.id}.png`, { fullPage: true });
  });
}
