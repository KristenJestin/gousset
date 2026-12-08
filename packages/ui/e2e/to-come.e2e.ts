import { expect, test } from "@playwright/test";

const story = (name: string) => `/iframe.html?id=money-tocome--${name}&viewMode=story`;

// `ToCome` (#281, one list since #508): what is still to come this month, each payment saying what
// it will be, the sums, what was paid folded under, and the account's expected end of month. It has
// no motion of its own: its figures are there at once, whatever the motion asked.

test.describe("ToCome", () => {
  test("says the incomes and expenses still to come, apart", async ({ page }) => {
    await page.goto(story("default"));

    const block = page.locator('[data-slot="to-come"]');
    const sum = (role: string) => block.locator(`[data-slot="to-come-sum"][data-role="${role}"]`);

    await expect(sum("spent")).toContainText("To spend");
    await expect(sum("spent")).toContainText("€470.91");
    await expect(sum("saved")).toContainText("To set aside");
    await expect(sum("saved")).toContainText("€596.86");
    await expect(sum("income")).toHaveCount(0);

    await page.goto(story("with-income"));
    await expect(sum("income")).toContainText("To receive");
    await expect(block.locator('[data-slot="to-come-row"][data-role="income"]')).toContainText(
      "+€2,911.00",
    );
  });

  test("lists them by day, each saying what it will be", async ({ page }) => {
    await page.goto(story("default"));

    const rows = page.getByRole("list", { name: "Payments still to come" }).getByRole("listitem");

    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText("Dec 10");
    await expect(rows.first()).toContainText("€426.42 spent · €596.86 set aside");
    await expect(rows.first()).toContainText("−€1,023.28");
  });

  test("folds what was paid, and says the account's expected end of month", async ({ page }) => {
    await page.goto(story("default"));

    const paid = page.getByRole("button", { name: /^Paid this month/ });

    await expect(paid).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("listitem").filter({ hasText: "Rent" })).toBeHidden();
    await paid.click();
    await expect(page.getByRole("listitem").filter({ hasText: "Rent" })).toBeVisible();
    await expect(page.getByText("Current account on Dec 31: ≈ €3,429.58")).toBeVisible();
  });

  test("says so when nothing is still to come", async ({ page }) => {
    await page.goto(story("empty"));
    await expect(page.getByText("Nothing planned is still to come this month.")).toBeVisible();
  });

  test("writes French", async ({ page }) => {
    await page.goto(story("french"));
    await expect(page.getByText("À dépenser")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Payé ce mois-ci/ })).toBeVisible();
  });

  test("nothing moves, even with motion on", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(story("default"));
    await expect(page.locator('[data-slot="to-come"]')).toBeVisible();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
});
