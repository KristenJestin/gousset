import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// A row of the operations on a phone (#474): its badge yields first, shrunk to its icon, and the
// merchant's name keeps a readable width; its words are still said. A trade's "Investment" starts
// where its title does, on every row. No motion: all of it is static.

const story = (id: string) => `/iframe.html?id=${id}&viewMode=story`;

/** The name's minimum on a narrow row, in pixels: a few characters and the ellipsis. */
const READABLE = 48;

const rowOf = (page: Page, text: string) =>
  page.getByRole("list", { name: "Operations" }).getByRole("listitem").filter({ hasText: text });

const boxOf = async (element: Locator) => {
  const box = await element.boundingBox();

  expect(box).not.toBeNull();

  return box ?? { x: 0, y: 0, width: 0, height: 0 };
};

/** The row's name keeps its width, and its badges' icons stand between it and the amount. */
async function expectNameBesideItsBadge(row: Locator, badges: number) {
  const name = await boxOf(row.locator('[data-slot="operation-name"]'));
  const amount = await boxOf(row.locator('[data-slot="amount"]'));
  const icons = row.locator('[data-slot="row-badge-icon"]');

  expect(name.width).toBeGreaterThanOrEqual(READABLE);
  await expect(icons).toHaveCount(badges);

  for (const icon of await icons.all()) {
    await expect(icon).toBeVisible();

    const box = await boxOf(icon);

    expect(box.x).toBeGreaterThanOrEqual(name.x + name.width);
    expect(box.x + box.width).toBeLessThanOrEqual(amount.x);
  }
}

test.describe("OperationsList, a row on a phone", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
  });

  test("a line to review shows its merchant's name beside its badge's icon", async ({ page }) => {
    await page.goto(story("operations-operationslist--with-merchants-on-phone"));

    await expectNameBesideItsBadge(rowOf(page, "Greenmarket"), 1);
    await expect(
      page.getByRole("button", { name: /Greenmarket.*To review/ }),
      "the row says its badge's words",
    ).toBeVisible();
  });

  test("so does a line that may be a refund", async ({ page }) => {
    await page.goto(story("operations-operationslist--with-merchants-on-phone"));

    await expectNameBesideItsBadge(rowOf(page, "Pixelplay"), 1);
    await expect(page.getByRole("button", { name: /Pixelplay.*Maybe a refund/ })).toBeVisible();
  });

  test("so does a line with a planned payment's mark", async ({ page }) => {
    await page.goto(story("operations-operationslist--with-planned-marks-on-phone"));

    const row = rowOf(page, "PRLV MOBILECO");

    await expectNameBesideItsBadge(row, 1);

    const mark = await boxOf(row.locator('[data-slot="planned-mark"]'));
    const amount = await boxOf(row.locator('[data-slot="amount"]'));

    expect(mark.x + mark.width).toBeLessThanOrEqual(amount.x);
  });

  test("a trade's Investment starts where its title does, on every row", async ({ page }) => {
    await page.goto(story("operations-operationslist--with-trades-on-phone"));

    for (const title of ["Fee", "Dividend", "Sale · 5 units", "Purchase · 20 units"]) {
      const row = rowOf(page, title);
      const name = await boxOf(row.locator('[data-slot="operation-name"]'));

      // The mark under the name: the category column's is hidden here.
      const mark = await boxOf(
        row.locator('[data-slot="investment-mark"]').filter({ visible: true }),
      );

      expect(mark.x, title).toBe(name.x);
    }
  });

  test("a wide row keeps its badge's words, with no icon", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(story("operations-operationslist--with-merchants"));

    const row = rowOf(page, "Greenmarket");

    await expect(row.locator('[data-slot="row-badge-icon"]')).toBeHidden();
    expect((await boxOf(row.getByText("To review"))).width).toBeGreaterThan(READABLE);
  });
});
