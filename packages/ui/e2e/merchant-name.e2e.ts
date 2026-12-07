import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// A line reads by its merchant's name, the bank's label under it, smaller and muted (#413): in the
// operations list, in a line's detail and in the review's lines. A line with no merchant reads by
// its label alone. No motion of its own.

const story = (id: string) => `/iframe.html?id=${id}&viewMode=story`;

/**
 * The list's row (the list item) whose button is named like `name`: the button is the day alone
 * (#415), the row holds the name, the bank's label and the chips.
 */
const rowNamed = (page: Page, name: RegExp) =>
  page.locator('[data-slot="operation-row"]').filter({ has: page.getByRole("button", { name }) });

test.describe("A line read by its merchant's name", () => {
  test("the list names the merchant, with the bank's label under it, and none under a label alone", async ({
    page,
  }) => {
    await page.goto(story("operations-operationslist--with-merchants"));

    const bakery = rowNamed(page, /Riverside Bakery/);

    await expect(bakery.getByText("Riverside Bakery")).toBeVisible();
    await expect(bakery.locator('[data-slot="operation-bank-label"]')).toHaveText(
      "SARL ABC BOULANGE",
    );

    // A transfer with no merchant reads by its label, with nothing under it.
    const savings = rowNamed(page, /MONTHLY SAVINGS TO LIVRET A/);

    await expect(savings).toBeVisible();
    await expect(savings.locator('[data-slot="operation-bank-label"]')).toHaveCount(0);
  });

  test("the bank's label is smaller and muted, and the row keeps its height", async ({ page }) => {
    await page.goto(story("operations-operationslist--with-merchants"));

    const bakery = rowNamed(page, /Riverside Bakery/);
    const name = bakery.getByText("Riverside Bakery");
    const bank = bakery.locator('[data-slot="operation-bank-label"]');

    const size = async (element: typeof name) =>
      Number.parseFloat(await element.evaluate((node) => getComputedStyle(node).fontSize));

    expect(await size(bank)).toBeLessThan(await size(name));
    await expect(bank).not.toHaveCSS(
      "color",
      await name.evaluate((n) => getComputedStyle(n).color),
    );

    // The row is the list item (h-12, its bottom border included): a row with a bank's label
    // beneath is as high as one without.
    expect((await bakery.boundingBox())?.height).toBe(48);
    expect((await rowNamed(page, /MONTHLY SAVINGS/).boundingBox())?.height).toBe(48);
  });

  test("on a phone, the badge and the amount stay whole beside a long bank's label", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(story("operations-operationslist--with-merchants-on-phone"));

    const market = rowNamed(page, /Greenmarket/);
    // The chip is its icon there (#474).
    const icon = market.locator('[data-slot="row-badge-icon"]');

    await expect(icon).toBeVisible();
    await expect(market.getByText("€52.00")).toBeVisible();

    const box = await market.boundingBox();
    const badge = await icon.boundingBox();

    expect((badge?.x ?? 0) + (badge?.width ?? 0)).toBeLessThanOrEqual(
      (box?.x ?? 0) + (box?.width ?? 0),
    );
  });

  test("a line's detail is titled by the merchant, the bank's label under the title", async ({
    page,
  }) => {
    await page.goto(story("operations-linedetail--read-by-merchant-name"));

    const sheet = page.getByRole("dialog", { name: "Riverside Bakery" });

    await expect(sheet.locator('[data-slot="line-bank-label"]')).toHaveText("SARL ABC BOULANGE");
    // Said once: the raw label's row below the head is given up for it.
    await expect(sheet.getByText("SARL ABC BOULANGE")).toHaveCount(1);
  });

  test("the review's line names the merchant, its category a tag, the bank's label under it", async ({
    page,
  }) => {
    await page.goto(story("money-review-lines--with-merchants"));

    const rows = page.locator('[data-slot="review-line"]');
    const bakery = rows.nth(0);
    const unknown = rows.nth(1);

    await expect(bakery).toContainText("Riverside Bakery");
    await expect(bakery).toContainText("Groceries");
    await expect(bakery.locator('[data-slot="review-bank-label"]')).toHaveText("SARL ABC BOULANGE");
    // No merchant: the label over the title, as before.
    await expect(unknown.locator('[data-slot="review-bank-label"]')).toHaveText(
      "PRLV SEPA 88213 REF 4471",
    );
  });

  test("moves nothing of its own: no transition nor animation", async ({ page }) => {
    await page.goto(story("operations-operationslist--with-merchants"));

    const bank = page.locator('[data-slot="operation-bank-label"]').first();

    await expect(bank).toHaveCSS("transition-duration", "0s");
    await expect(bank).toHaveCSS("animation-name", "none");
  });
});
