import { expect, test } from "@playwright/test";

import { openStory } from "./story";

const DEFAULT = "money-recurring-list--default";

test.describe("RecurringList", () => {
  test("a row's menu holds what the user can say of it", async ({ page }) => {
    await openStory(page, DEFAULT);
    await page.getByRole("button", { name: "Actions for Example Gym", exact: true }).click();

    await expect(page.getByRole("menuitem")).toHaveText([
      "Not a subscription",
      "Paid in instalments…",
    ]);
  });

  test("an answer that takes the row out of its group folds it away", async ({ page }) => {
    await openStory(page, DEFAULT);

    const subscriptions = page.getByRole("list", { name: "Subscriptions", exact: true });
    const gym = subscriptions.getByRole("listitem").filter({ hasText: "Example Gym" });

    await page.getByRole("button", { name: "Actions for Example Gym", exact: true }).click();
    await page.getByRole("menuitem", { name: "Not a subscription", exact: true }).click();
    await expect(gym).toHaveCount(0);
    await expect(subscriptions.getByRole("listitem")).toHaveCount(3);
  });

  test("a refused answer brings the row back", async ({ page }) => {
    await openStory(page, DEFAULT);

    const bakery = page.getByRole("listitem").filter({ hasText: "Corner Bakery" });

    await page.getByRole("button", { name: "Actions for Corner Bakery", exact: true }).click();
    await page.getByRole("menuitem", { name: "Not a subscription", exact: true }).click();
    await expect(bakery).toHaveCount(0);
    await expect(bakery).toHaveCount(1);
  });

  test("a group with no row says so", async ({ page }) => {
    await openStory(page, "money-recurring-list--no-plan");
    await expect(page.getByText("No instalment plan this month.")).toBeVisible();
  });

  test("a row with nothing to say of it has no menu", async ({ page }) => {
    await openStory(page, "money-recurring-list--planned");

    const planned = page.getByRole("list", { name: "Planned", exact: true });

    await expect(planned.getByRole("listitem").filter({ hasText: "Mobileco" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Actions for Mobileco" })).toHaveCount(0);
  });
});
