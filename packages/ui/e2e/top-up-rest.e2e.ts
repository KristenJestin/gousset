import type { Locator } from "@playwright/test";
import { expect, test } from "@playwright/test";

// A meal card's top-up on the bank card (#417): beside the bank's label, which names the issuer,
// the list and the line's detail say the purchase it paid the rest of. No motion of its own: it
// comes and goes with its row, or with the detail.

const story = (id: string) => `/iframe.html?id=${id}&viewMode=story`;

/** No motion of its own: no transition, no animation. */
async function staysStill(element: Locator) {
  await expect(element).toHaveCSS("transition-duration", "0s");
  await expect(element).toHaveCSS("animation-name", "none");
}

test.describe("OperationsList, a top-up's rest", () => {
  test("says the purchase beside the bank's label, and stays still", async ({ page }) => {
    await page.goto(story("operations-operationslist--top-up-rest"));

    const row = page.getByRole("listitem").filter({ hasText: "CARTE 07/05 MEALPASS PARIS" });
    const rest = row.locator('[data-slot="operation-rest-of"]');

    await expect(rest).toHaveText("Rest of Riverside Market, May 6");
    await staysStill(rest);

    // The purchase itself says nothing of the kind (its label in capitals, matched as written).
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: /RIVERSIDE MARKET/ })
        .locator('[data-slot="operation-rest-of"]'),
    ).toHaveCount(0);
  });
});

test.describe("LineDetail, a top-up's rest", () => {
  test("says the purchase under who it paid, and stays still", async ({ page }) => {
    await page.goto(story("operations-linedetail--top-up-rest"));

    const rest = page.locator('[data-slot="line-rest-of"]');

    await expect(rest).toHaveText("Rest of Riverside Market, May 6");
    await expect(page.locator('[data-slot="line-merchant"]')).toContainText("Riverside Market");
    await staysStill(rest);
  });
});
