import { expect, test } from "@playwright/test";

/**
 * The icon comparison board (#299), screenshotted so that a stroke can be chosen without running
 * Storybook: at a desktop's width at 1× and at 2× device pixel ratio (a common screen and a HiDPI
 * one), and at a phone's width at 2×. Each picture holds both schemes and every variant, kept at
 * the device's own pixels (`scale: "device"`): the blur it is about lives there. Temporary: it
 * goes with the board once the choice lands.
 *
 * The references come from CI (the `references` job of `.github/workflows/ci.yml`), never from a
 * local browser.
 */
const SHOTS = [
  { name: "desktop-1x", width: 1280, deviceScaleFactor: 1 },
  { name: "desktop-2x", width: 1280, deviceScaleFactor: 2 },
  { name: "phone-2x", width: 390, deviceScaleFactor: 2 },
] as const;

for (const shot of SHOTS) {
  test.describe(shot.name, () => {
    test.use({
      viewport: { width: shot.width, height: 720 },
      deviceScaleFactor: shot.deviceScaleFactor,
    });

    test(`icon comparison board, ${shot.name}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "chromium", "Screenshotted on the desktop Chromium");

      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.goto("/iframe.html?id=foundations-icon-comparison--board&viewMode=story");
      await page.locator("#storybook-root > *").first().waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
      });

      await expect(page).toHaveScreenshot(`foundations-icon-comparison--board-${shot.name}.png`, {
        fullPage: true,
        scale: "device",
      });
    });
  });
}
