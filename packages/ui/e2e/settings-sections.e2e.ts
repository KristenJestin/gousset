import { expect, test } from "@playwright/test";

/**
 * The general and account sections of the settings (issue #105), as the app composes them, the
 * dialog that changes the password, and a merchant's page (#297): reference screenshots on a desktop and on a phone, light and
 * dark. Firefox draws the same components in its own checks. Reduced motion: caught in their final
 * state.
 *
 * The references come from CI (the `references` job of `.github/workflows/ci.yml`), never from a
 * local browser.
 */
const story = (name: string) => `/iframe.html?id=layout-app-shell--${name}&viewMode=story`;

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme}`, () => {
    test.beforeEach(async ({ page }, testInfo) => {
      test.skip(testInfo.project.name === "firefox", "A desktop and a phone, both in Chromium");
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    });

    test(`the general section of the settings, ${scheme}`, async ({ page }) => {
      await page.goto(story("general-section"));
      await expect(
        page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "General" }),
      ).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("radio", { name: "English" })).toBeChecked();
      await expect(page.getByRole("radio", { name: "System" })).toBeChecked();
      await page.evaluate(async () => {
        await document.fonts.ready;
      });

      await expect(page).toHaveScreenshot(`settings-general-${scheme}.png`, { fullPage: true });
    });

    test(`the account section of the settings and its password dialog, ${scheme}`, async ({
      page,
    }) => {
      await page.goto(story("account-section"));
      await expect(
        page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Account" }),
      ).toHaveAttribute("aria-current", "page");
      await page.evaluate(async () => {
        await document.fonts.ready;
      });

      await expect(page).toHaveScreenshot(`settings-account-${scheme}.png`, { fullPage: true });

      await page.getByRole("button", { name: "Change password" }).click();

      const dialog = page.getByRole("dialog", { name: "Change your password" });

      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel("New password", { exact: true })).toHaveAccessibleDescription(
        "8 to 128 characters.",
      );

      await expect(page).toHaveScreenshot(`settings-account-dialog-${scheme}.png`);
    });

    test(`a merchant's page: its actions alone in its header, the section its way back, ${scheme}`, async ({
      page,
    }) => {
      await page.goto(story("merchant-section"));

      const sections = page.getByRole("navigation", { name: "Settings" });
      const merchants = sections.getByRole("link", { name: "Merchants" });
      const shop = page.getByRole("heading", { level: 2, name: "Example Shop" });
      const header = page.locator("section").filter({ has: shop });

      await expect(merchants).toHaveAttribute("aria-current", "page");
      await expect(merchants).toBeInViewport({ ratio: 1 });
      await expect(header.getByRole("button")).toHaveText(["Edit", "Merge into…"]);
      await expect(header.getByRole("link")).toHaveCount(0);
      const labels = page.getByRole("list", { name: "Labels" }).getByRole("listitem");

      await expect(labels).toHaveCount(17);

      // Nothing wider than the screen: on a phone the actions wrap, the sections scroll sideways.
      const fits = await page.evaluate(() => {
        const root = document.documentElement;

        return root.scrollWidth <= root.clientWidth;
      });

      expect(fits).toBe(true);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });

      await expect(page).toHaveScreenshot(`settings-merchant-${scheme}.png`, { fullPage: true });
    });

    test(`at the narrowest phone, the sections' row shows the current one whole, at once, ${scheme}`, async ({
      page,
    }, testInfo) => {
      test.skip(testInfo.project.name !== "chromium", "One width, set here");
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(story("merchant-section-on-phone"));

      const row = page.getByRole("navigation", { name: "Settings" });
      const link = (name: string) => row.getByRole("link", { name, exact: true });

      /** Marks the section of `href` current, as the router would. */
      async function makeCurrent(href: string) {
        await row.evaluate((nav, target) => {
          nav.querySelector('[aria-current="page"]')?.removeAttribute("aria-current");
          nav.querySelector(`a[href="${target}"]`)?.setAttribute("aria-current", "page");
        }, href);
      }

      // An administrator's seven sections do not fit: the row is scrolled to Merchants, instantly,
      // and the page itself did not move.
      await expect(link("Merchants")).toBeInViewport({ ratio: 1 });
      await expect(row).toHaveCSS("scroll-behavior", "auto");
      expect(await row.evaluate((nav) => nav.scrollLeft)).toBeGreaterThan(0);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });

      const shot = `settings-merchant-narrow-phone-${scheme}.png`;

      await expect(page).toHaveScreenshot(shot, { fullPage: true });

      // Another section become current is shown whole too.
      await makeCurrent("#data");
      await expect(link("Data")).toBeInViewport({ ratio: 1 });

      // One already shown whole: the row stays where it is.
      const before = await row.evaluate((nav) => nav.scrollLeft);

      await makeCurrent("#rules");
      await expect(link("Rules")).toHaveAttribute("aria-current", "page");
      expect(await row.evaluate((nav) => nav.scrollLeft)).toBe(before);

      // A phone turned: a column on a wide screen, the row comes back and shows the current
      // section whole.
      await page.setViewportSize({ width: 1024, height: 768 });
      await makeCurrent("#merchants");
      await page.setViewportSize({ width: 320, height: 568 });
      await expect(link("Merchants")).toBeInViewport({ ratio: 1 });
    });
  });
}
