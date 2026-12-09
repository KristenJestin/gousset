import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

const story = (name: string) => `/iframe.html?id=accounts-benefitcredits--${name}&viewMode=story`;

const shown = (page: Page, text: string | RegExp) => page.getByText(text).filter({ visible: true });

async function heightOf(page: Page, url: string, selector: string) {
  await page.goto(url);

  const box = await page.locator(selector).first().boundingBox();

  expect(box).not.toBeNull();

  return box?.height ?? 0;
}

// The credits as the 1.0 account page draws them (#509, decision 6): dates and what is left of
// each, no label repeated, no button per row.
test.describe("BenefitCredits", () => {
  test("lists each credit's day, amount and what is left, and nothing to click", async ({
    page,
  }) => {
    await page.goto(story("default"));
    await expect(page.locator('[data-slot="benefit-credit"]')).toHaveCount(5);
    await expect(page.getByRole("columnheader", { name: "Left" })).toBeVisible();
    await expect(page.getByRole("row", { name: /Aug 1, 2026.*€220\.00.*€85\.00/u })).toBeVisible();
    await expect(page.getByRole("button")).toHaveCount(0);
  });

  test("says a credit past its day is still counted, and an opening balance never expires", async ({
    page,
  }) => {
    await page.goto(story("expired-and-opening"));
    // The column from a tablet up, under the day on a phone: one of the two shows.
    await expect(shown(page, "Expired on Oct 31, still counted")).toHaveCount(1);
    await expect(shown(page, /^Never( expires)?$/u)).toHaveCount(1);
  });

  test("warns of spending beyond the credits", async ({ page }) => {
    await page.goto(story("uncovered"));
    await expect(page.getByText("€35.50 spent beyond the credits")).toBeVisible();
  });

  test("says when nothing is left", async ({ page }) => {
    await page.goto(story("empty"));
    await expect(page.getByText("Nothing left on this account's credits.")).toBeVisible();
    await expect(page.locator('[data-slot="benefit-credit"]')).toHaveCount(0);
  });

  test("writes French", async ({ page }) => {
    await page.goto(story("french"));
    await expect(shown(page, "Expiré le Oct 31, toujours compté")).toHaveCount(1);
    await expect(page.getByRole("columnheader", { name: "Reste" })).toBeVisible();
  });

  test("gives the expiry column up on a phone, each credit's expiry under its day", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(story("default"));
    await expect(page.getByRole("columnheader", { name: "Expires" })).toBeHidden();
    await expect(page.locator('[data-slot="benefit-credit-expiry"]').first()).toHaveText(
      "Expires Feb 28, 2027",
    );
  });

  test("its skeleton has the loaded block's height, give or take a row's rounding", async ({
    page,
  }) => {
    const loaded = await heightOf(page, story("default"), '[data-slot="benefit-credits"]');
    const loading = await heightOf(page, story("loading"), '[data-slot="skeleton-frame"]');

    expect(Math.abs(loading - loaded)).toBeLessThan(12);
  });
});
