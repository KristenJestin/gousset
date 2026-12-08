import type { Page } from "@playwright/test";

import type { TestUser } from "../src/auth";
import { block, seedGroceries } from "../src/review";
import { addUser, animationsDone, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #492, "How to verify", on the web: a month just begun is held against the same number of
// days of the average month and of the month before, never against whole months. The user's
// groceries: €100 on October 25; €60 on November 3 and €300 on November 20; €10 on December 2. Read
// on December 7. Every name and amount is invented. Issue #499 holds each row of "Where the money
// goes" to the same rule, read in its detail.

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

  const month = block(page, "The month");
  const comparison = month.locator('[data-slot="month-bar-comparison"]');

  await expect(comparison.getByText("spending, first 7 days", { exact: true })).toBeVisible();

  // €10 against the first 7 days of October (€0) and November (€60), averaged (€30), and of
  // November alone (€60); never against November's whole €360.
  const deltas = month.locator('[data-slot="delta"]');

  await expect(deltas).toHaveCount(2);
  await expect(deltas.nth(0)).toContainText("−67%");
  await expect(deltas.nth(0)).toContainText("less than your average over the first 7 days");
  await expect(deltas.nth(1)).toContainText("−83%");
  await expect(deltas.nth(1)).toContainText("less than November's first 7 days");
  await animationsDone(page);
});

/** Opens the Groceries row of "Where the money goes": its panel and its two figures. */
async function openGroceries(page: Page) {
  const spending = block(page, "Where the money goes");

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

  const month = block(page, "The month");
  const comparison = month.locator('[data-slot="month-bar-comparison"]');

  await expect(comparison.getByText("spending", { exact: true })).toBeVisible();

  // November's whole €360 against October's whole €100, the one month averaged.
  const deltas = month.locator('[data-slot="delta"]');

  await expect(deltas).toHaveCount(2);
  await expect(deltas.nth(0)).toContainText("+260%");
  await expect(deltas.nth(0)).toContainText("more than your average");
  await expect(deltas.nth(1)).toContainText("+260%");
  await expect(deltas.nth(1)).toContainText("more than October");
  await animationsDone(page);
});
