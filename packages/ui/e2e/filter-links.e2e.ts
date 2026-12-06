import type { Locator } from "@playwright/test";
import { expect, test } from "@playwright/test";

// What a line shows can be clicked to list the lines that share it (#415): its merchant, category,
// account and subjects are links in the list and in the detail, a bank's name is none, and the
// merchant and the category set show as chips in the filter bar. No motion of its own.

const story = (id: string) => `/iframe.html?id=${id}&viewMode=story`;

/** No motion of its own: no transition, no animation. */
async function staysStill(element: Locator) {
  await expect(element).toHaveCSS("transition-duration", "0s");
  await expect(element).toHaveCSS("animation-name", "none");
}

test.describe("OperationsList, filter links", () => {
  test("a row's merchant, category, account and subjects are links; a bank's name is none", async ({
    page,
    isMobile,
  }) => {
    await page.goto(story("operations-operationslist--with-filter-links"));

    const rows = page.locator('[data-slot="operation-row"]');
    const bakery = rows.nth(0);

    await expect(bakery.getByRole("link", { name: "Riverside Bakery" })).toBeVisible();
    await expect(
      bakery.getByRole("link", { name: "Riverside Bakery" }),
    ).toHaveAccessibleDescription("Show only the lines of Riverside Bakery");

    // No link sits inside the row's button: the button is the day, named by the whole row.
    await expect(bakery.locator("button a")).toHaveCount(0);
    await expect(bakery.getByRole("button")).toHaveCount(1);
    await expect(bakery.getByRole("button")).toHaveAccessibleName(/Riverside Bakery/);

    // A bank's name, which is no merchant, is plain text.
    await expect(rows.nth(2).getByRole("link", { name: "Northbank" })).toHaveCount(0);
    await expect(rows.nth(2)).toContainText("Northbank");

    if (isMobile) {
      return;
    }

    await expect(bakery.getByRole("link", { name: "Groceries › Bakery" })).toBeVisible();
    await expect(bakery.getByRole("link", { name: "Current account" })).toBeVisible();
    await expect(bakery.getByRole("link", { name: "Van" })).toBeVisible();
  });

  test("a link moves nothing of its own: no transition nor animation", async ({ page }) => {
    await page.goto(story("operations-operationslist--with-filter-links"));
    await staysStill(page.getByRole("link", { name: "Riverside Bakery" }).first());
  });
});

test.describe("LineDetail, filter links", () => {
  test("the account, the category, the merchant and the subjects are links", async ({ page }) => {
    await page.goto(story("operations-linedetail--with-filter-links"));

    const sheet = page.getByRole("dialog", { name: "Riverside Bakery" });

    await expect(sheet.getByRole("link", { name: "Riverside Bakery" })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Current account" })).toBeVisible();
    await expect(
      sheet.getByRole("link", { name: "All lines of Groceries › Bakery" }),
    ).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Van" })).toBeVisible();
    await staysStill(sheet.getByRole("link", { name: "Current account" }));
  });
});

test.describe("OperationsFilters, the merchant and the category set", () => {
  test("show as chips with a remove button each, and 'Clear filters' clears them", async ({
    page,
  }) => {
    await page.goto(story("operations-operationsfilters--with-merchant-and-category"));

    const chips = page.getByRole("list", { name: "Active filters" });

    await expect(chips.getByRole("listitem")).toHaveText([
      /Merchant\s*Riverside Bakery/,
      /Category\s*Groceries › Bakery/,
    ]);

    await chips.getByRole("button", { name: "Remove Groceries › Bakery" }).click();
    await expect(chips.getByRole("listitem")).toHaveCount(1);

    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(chips).toHaveCount(0);
  });
});
