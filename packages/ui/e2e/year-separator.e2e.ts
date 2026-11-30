import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// Lines over several years (#288): where a list crosses into another year, a separator says which,
// over the first line of it. It is no row: never focused, out of the rows' count, hidden from
// screen readers (each day says its year), with no motion of its own. The day column holds a day
// with its year on one line, on the narrowest phone too.

const story = (id: string) => `/iframe.html?id=${id}&viewMode=story`;

const separators = (page: Page) => page.locator('[data-slot="year-separator"]');

/** No motion of its own: no transition, no animation. */
async function staysStill(element: Locator) {
  await expect(element).toHaveCSS("transition-duration", "0s");
  await expect(element).toHaveCSS("animation-name", "none");
}

/** On one line, never cut. */
async function fitsOnOneLine(day: Locator) {
  const fits = await day.evaluate((element) => {
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);

    return (
      element.scrollWidth <= element.clientWidth &&
      element.getBoundingClientRect().height <= lineHeight
    );
  });

  expect(fits).toBe(true);
}

/** The separators are no rows: hidden from screen readers, never focused, nothing to press. */
async function expectNoRows(page: Page) {
  for (const separator of await separators(page).all()) {
    await expect(separator).toHaveAttribute("aria-hidden", "true");
    await expect(separator).not.toHaveAttribute("tabindex");
    await expect(separator.locator("a, button, input, [tabindex]")).toHaveCount(0);
    await staysStill(separator);
  }
}

test.describe("OperationsList over several years", () => {
  const rows = (page: Page) => page.getByRole("list", { name: "Operations" }).getByRole("listitem");

  test("says where each other year starts, over its first line", async ({ page }) => {
    await page.goto(story("operations-operationslist--over-several-years"));

    await expect(separators(page)).toHaveText(["2025", "2024", "2016"]);
    await expect(rows(page)).toHaveCount(7);
    // The current year's lines have none; the first line of 2025 has its year over it.
    await expect(rows(page).nth(1).locator('[data-slot="year-separator"]')).toHaveCount(0);
    await expect(rows(page).nth(2).locator('[data-slot="year-separator"]')).toHaveText("2025");
    await expect(rows(page).nth(3).locator('[data-slot="year-separator"]')).toHaveCount(0);
  });

  test("the separators are no rows: out of the count, never focused, still", async ({ page }) => {
    await page.goto(story("operations-operationslist--over-several-years"));
    await expect(separators(page)).toHaveCount(3);

    for (const row of await rows(page).all()) {
      await expect(row).toHaveAttribute("aria-setsize", "7");
    }

    await expectNoRows(page);
  });

  test("on the narrowest phone, a day with its year holds on one line", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(story("operations-operationslist--over-several-years-on-phone"));

    const days = page.locator('[data-slot="operation-day"]');

    await expect(days.nth(2)).toHaveText("Dec 31, 2025");

    for (const day of await days.all()) {
      await fitsOnOneLine(day);
    }
  });
});

test.describe("AccountLines over several years", () => {
  const lines = (page: Page) => page.locator('[data-slot="account-lines"] > li');

  test("says where each other year starts, over its first line", async ({ page }) => {
    await page.goto(story("accounts-accountlines--over-several-years"));

    await expect(separators(page)).toHaveText(["2025", "2024", "2016"]);
    await expect(lines(page)).toHaveCount(6);
    await expect(lines(page).nth(2).locator('[data-slot="year-separator"]')).toHaveText("2025");
    await expect(lines(page).nth(3).locator('[data-slot="year-separator"]')).toHaveCount(0);
    await expectNoRows(page);
  });

  test("on the narrowest phone, a day with its year holds on one line", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(story("accounts-accountlines--over-several-years-on-phone"));

    for (const day of await page.locator('[data-slot="account-line-day"]').all()) {
      await fitsOnOneLine(day);
    }
  });
});
