import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// A line that names no one shows its bank (#418): in the list, its logo or initials before its name,
// the bank's label under it, an instalment saying its loan; in the detail, a "Bank" row. No motion
// of its own: it comes and goes with its row, or with the detail.

const story = (id: string) => `/iframe.html?id=${id}&viewMode=story`;

/** The list's row whose button, the day, is named like `name`: it holds the name and the avatar. */
const rowNamed = (page: Page, name: RegExp) =>
  page.locator('[data-slot="operation-row"]').filter({ has: page.getByRole("button", { name }) });

/** No motion of its own: no transition, no animation. */
async function staysStill(element: Locator) {
  await expect(element).toHaveCSS("transition-duration", "0s");
  await expect(element).toHaveCSS("animation-name", "none");
}

test.describe("OperationsList, a bank's lines", () => {
  test("show the bank's avatar and name, an instalment its loan, and stay still", async ({
    page,
  }) => {
    await page.goto(story("operations-operationslist--bank-lines"));

    const instalment = rowNamed(page, /Instalment of Mortgage/);

    await expect(instalment.locator('[data-slot="operation-bank-label"]')).toHaveText(
      "ECH PRET 0001234567801",
    );
    await expect(
      instalment.locator('[data-slot="operation-avatar"] [data-slot="avatar"]'),
    ).toBeVisible();

    const fee = rowNamed(page, /F COTISATION CARTE/);

    await expect(fee.getByText("Northbank", { exact: true })).toBeVisible();
    await expect(fee.locator('[data-slot="operation-avatar"] [data-slot="avatar"]')).toBeVisible();

    await staysStill(fee.locator('[data-slot="operation-avatar"]'));
    await staysStill(fee.locator('[data-slot="operation-bank-label"]'));
  });
});

test.describe("LineDetail, a bank's line", () => {
  test("says the bank in a row of its own, no merchant, and stays still", async ({ page }) => {
    await page.goto(story("operations-linedetail--bank-line"));

    const bank = page.locator('[data-slot="line-bank"]');

    await expect(bank).toContainText("Bank");
    await expect(bank).toContainText("Northbank");
    await expect(bank.locator('[data-slot="avatar"]')).toBeVisible();
    await expect(page.locator('[data-slot="line-merchant"]')).toHaveCount(0);
    await staysStill(bank);
  });

  test("a bank with no logo shows its initials", async ({ page }) => {
    await page.goto(story("operations-linedetail--bank-line-initials"));

    await expect(page.locator('[data-slot="line-bank"] [data-slot="avatar"]')).toContainText("N");
  });
});
