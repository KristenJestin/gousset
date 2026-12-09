import type { Page } from "@playwright/test";

import type { TestUser } from "../src/auth";
import { block, monthBlock, seedGroceries } from "../src/review";
import { addUser, animationsDone, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #492, "How to verify", on the web: a month just begun is held against the same number of
// days of the average month and of the month before, never against whole months. The user's
// groceries: €100 on October 25; €60 on November 3 and €300 on November 20; €10 on December 2. Read
// on December 7. Every name and amount is invented. Issue #499 holds each row of "Where the money
// went" to the same rule, read in its detail.

const TODAY = "2026-12-07";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

async function signedInWithGroceries(page: Page, baseURL: string, admin: TestUser, local: string) {
  const person = await addUser(baseURL, admin, personOfItsOwn(local));

  await seedGroceries(data, await data.ownerOf(person.email), [
    ["2026-10-25", 10_000],
    ["2026-11-03", 6000],
    ["2026-11-20", 30_000],
    ["2026-12-02", 1000],
  ]);

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
}

test("overview of the current month on its 7th: the comparison is made against the same number of days of the average month and of the previous month", async ({
  page,
  app,
  user,
}) => {
  await signedInWithGroceries(page, app.baseURL, user, "maelle");
  await visit(page, "/?month=2026-12");

  // In words since #508: spent by the 7th against the same 7 days of the months averaged, no
  // percentage. The month before alone is no longer said on the month; a row's detail says it.
  const pace = monthBlock(page).locator('[data-slot="month-pace"]');

  // €10 against the first 7 days of October (€0) and November (€60), averaged (€30); never
  // against November's whole €360.
  await expect(pace).toContainText("Spent by the 7th: €10.00");
  await expect(pace).toContainText("Usually by the 7th: €30.00");
  await expect(pace).toContainText("(the last 2 months)");
  await expect(monthBlock(page)).not.toContainText("€360");
  await animationsDone(page);
});

/** Opens the Groceries row of "Where the money went": its panel and its two figures. */
async function openGroceries(page: Page) {
  const spending = block(page, "Where the money went");

  await spending.getByRole("button", { name: /^Groceries/ }).click();

  const panel = spending.getByRole("group", { name: "Groceries" });
  const figures = panel.getByRole("list", { name: "Groceries against" }).getByRole("listitem");

  await expect(figures).toHaveCount(2);

  return { panel, figures };
}

test("overview of the current month on its 7th: a category's comparison counts only the first 7 days of the months it is compared with", async ({
  page,
  app,
  user,
}) => {
  await signedInWithGroceries(page, app.baseURL, user, "nolwenn");
  await visit(page, "/?month=2026-12");

  const { panel, figures } = await openGroceries(page);

  await expect(panel.getByText("spending, first 7 days", { exact: true })).toBeVisible();

  // €10 against the first 7 days of October (€0) and November (€60), averaged, and of November
  // alone.
  await expect(figures.nth(0)).toContainText("€30");
  await expect(figures.nth(0)).toContainText("67% less than your average over the first 7 days");
  await expect(figures.nth(1)).toContainText("€60");
  await expect(figures.nth(1)).toContainText("83% less than November's first 7 days");
  await animationsDone(page);
});

test("a past month: a category's comparison is unchanged", async ({ page, app, user }) => {
  await signedInWithGroceries(page, app.baseURL, user, "goulven");
  await visit(page, "/?month=2026-11");

  const { panel, figures } = await openGroceries(page);

  await expect(panel.getByText(/spending, first/)).toHaveCount(0);

  // November's whole €360 against October's whole €100, the one month averaged.
  await expect(figures.nth(0)).toContainText("€100");
  await expect(figures.nth(0)).toContainText("260% more than your average");
  await expect(figures.nth(1)).toContainText("€100");
  await expect(figures.nth(1)).toContainText("260% more than October");
  await animationsDone(page);
});

test("a past month: the comparison is unchanged", async ({ page, app, user }) => {
  await signedInWithGroceries(page, app.baseURL, user, "ewen");
  await visit(page, "/?month=2026-11");

  const pace = monthBlock(page).locator('[data-slot="month-pace"]');

  // November's whole €360 against October's whole €100, the one month averaged, in words.
  await expect(pace).toContainText("Spent: €360.00");
  await expect(pace).toContainText("On average: €100.00");
  await expect(pace).toContainText("(the last month)");
  await animationsDone(page);
});
