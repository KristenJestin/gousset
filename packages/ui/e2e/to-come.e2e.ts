import { expect, test } from "@playwright/test";

const story = (name: string) => `/iframe.html?id=money-tocome--${name}&viewMode=story`;

// `ToCome` (#281): what the planned payments still bring or take this month, and each account's
// expected end of month. It has no motion of its own: its figures are there at once, whatever the
// motion asked.

test.describe("ToCome", () => {
  test("says the incomes and expenses still to come, apart", async ({ page }) => {
    await page.goto(story("default"));

    const block = page.locator('[data-slot="to-come"]');

    await expect(block.getByText("Incomes to come")).toBeVisible();
    await expect(block).toContainText("+€2,150.00");
    await expect(block.getByText("Expenses to come")).toBeVisible();
    await expect(block).toContainText("€19.99");
  });

  test("gives each account's balance today and its expected end of month", async ({ page }) => {
    await page.goto(story("default"));

    const table = page.getByRole("table", { name: "Each account's expected end of month" });
    const current = table.getByRole("row", { name: /Everyday account/ });

    await expect(current).toContainText("−€656.30");
    await expect(current).toContainText("€1,493.70");
  });

  test("a month gone by has no account's end of month", async ({ page }) => {
    await page.goto(story("past-month"));
    await expect(page.locator('[data-slot="to-come-accounts"]')).toHaveCount(0);
  });

  test("says so when nothing is still to come", async ({ page }) => {
    await page.goto(story("empty"));
    await expect(page.getByText("Nothing planned is still to come this month.")).toBeVisible();
  });

  test("writes French", async ({ page }) => {
    await page.goto(story("french"));
    await expect(page.getByText("Revenus à venir")).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Fin de mois" })).toBeVisible();
  });

  test("nothing moves, even with motion on", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(story("default"));
    await expect(page.locator('[data-slot="to-come"]')).toBeVisible();
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
});
