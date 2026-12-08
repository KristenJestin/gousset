import type { Locator, Page } from "@playwright/test";

import type { TestUser } from "../src/auth";
import { onPhone } from "../src/frame";
import {
  block,
  closeBlock,
  monthBlock,
  monthFigure,
  openBlock,
  seedDecemberWeekIn,
  seedMealCardLunch,
} from "../src/review";
import { addUser, animationsDone, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #508, "How to verify": each numbered decision of the 1.0 Overview's panel
// (docs/prototypes/1.0/01-overview.html) that a test can see, on the built app and a real
// Postgres, at 1440 px (chromium-desktop) and at 390 px (chromium-phone, in the full matrix). Each
// user is the test's own, their December a week in (`seedDecemberWeekIn`), read on Monday
// 2026-12-07. Every name and amount is invented.

const TODAY = "2026-12-07";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/**
 * A user of the test's own, their December a week in, on the review on Dec 7; with a lunch paid
 * with the meal card when `lunch` says so.
 */
async function weekIn(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  lunch = false,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  await seedDecemberWeekIn(data, owner);

  if (lunch) {
    await seedMealCardLunch(data, owner);
  }

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, "/");
  await expect(monthBlock(page)).toContainText("€2,911.00");
}

/** Where a block starts on the page. */
async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();

  if (box === null) {
    throw new Error("The block is not drawn.");
  }

  return box;
}

test("1. one line says how complete the month is", async ({ page, app, user }) => {
  await weekIn(page, app, user, "overview-one");

  const status = page.locator('[data-slot="review-status"]');

  await expect(status).toContainText("Day 7 of 31");
  // The account closed in November, the meal card kept by hand and the mortgage kept by its
  // schedule ask for no statement: three accounts are counted, the one fact to heed on the
  // warning's fill.
  await expect(status.locator('[data-slot="warn-mark"]')).toHaveText(
    "1 of 3 accounts imported to Dec 7",
  );
  await expect(status).toContainText("Card to Dec 6, Savings to Nov 30");

  for (const name of ["Old savings", "MealCard", "Mortgage"]) {
    await expect(status).not.toContainText(name);
  }

  await expect(status.getByRole("link", { name: "Import" })).toHaveAttribute("href", "/import");
  // Said once: no "Flagged" block repeats it.
  await expect(block(page, "Flagged")).toHaveCount(0);
  await animationsDone(page);
});

test("2. the month reads as its four blocks, then what is left once the planned is paid", async ({
  page,
  app,
  user,
}) => {
  await weekIn(page, app, user, "overview-two");

  const month = monthBlock(page);

  await expect(month.getByRole("heading", { name: "December so far" })).toBeVisible();
  await expect(month).toContainText("7 of 31 days");
  await expect(monthFigure(page, "received")).toContainText("Received€2,911.00");
  await expect(monthFigure(page, "spent")).toContainText("Spent€912.09");
  await expect(monthFigure(page, "saved")).toContainText("Set aside€0.00");
  await expect(monthFigure(page, "saved")).toContainText("€596.86 planned");
  await expect(monthFigure(page, "left")).toContainText("Left€1,998.91");

  // The fifth figure, apart: left less what is still to spend and to set aside.
  const after = monthFigure(page, "after-planned");

  await expect(after).toContainText("After what is planned€931.14");
  await expect(after).toContainText("left once €470.91 is spent and €596.86 set aside");

  // The bar: the planned part of left hatched, its key saying until when.
  await expect(month.locator('[data-slot="month-bar-planned"]')).toHaveCount(1);
  await expect(month).toContainText("left, but planned before Dec 31");
  await expect(month).toContainText("of €2,911.00 received");
  await expect(month.getByRole("img")).toHaveAttribute(
    "aria-label",
    "Of €2,911.00 received: €912.09 spent, €0.00 set aside, €1,998.91 left, of which €1,067.77 planned",
  );
  await animationsDone(page);
});

test("3. a partial month is compared with the same days of the others", async ({
  page,
  app,
  user,
}) => {
  await weekIn(page, app, user, "overview-three");

  const pace = monthBlock(page).locator('[data-slot="month-pace"]');

  // The median is left for later (#508's panel): the mean of the same first seven days of the
  // three months counted, (€0 + €100 + €200) / 3.
  await expect(pace.locator('[data-pace="spent"]')).toContainText("Spent by the 7th: €912.09");

  const usually = pace.locator('[data-pace="usually"]');

  await expect(usually).toContainText("Usually by the 7th: €100.00");
  await expect(usually).toContainText("(the last 3 months)");
  // No percentage, no arrow, no colour.
  await expect(monthBlock(page)).not.toContainText("%");
  await expect(monthBlock(page).locator('[data-slot="delta"]')).toHaveCount(0);
  await animationsDone(page);
});

test("4. restricted money stays out of received", async ({ page, app, user }) => {
  await weekIn(page, app, user, "overview-four");

  // Received is the salary alone; the employer's €220 to the meal card is said apart.
  await expect(monthFigure(page, "received")).toContainText("€2,911.00");

  const restricted = monthBlock(page).locator('[data-slot="month-restricted"]');

  await expect(restricted).toHaveText("Also +€220.00 restricted to MealCard: not in received.");
  await restricted.getByRole("link", { name: "MealCard" }).click();
  await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]+/);
});

// The maintainer's decision on #508 (2026-12-08): what the meal card paid leaves spent as its
// credit left received, said beside it; its category still shows it.
test("4. what a meal card paid stays out of spent and left, its category still shows it", async ({
  page,
  app,
  user,
}) => {
  await weekIn(page, app, user, "overview-four-card", true);

  // Spent and left as without the lunch: only free money counts.
  await expect(monthFigure(page, "received")).toContainText("€2,911.00");
  await expect(monthFigure(page, "spent")).toContainText("Spent€912.09");
  await expect(monthFigure(page, "left")).toContainText("Left€1,998.91");

  const apart = monthBlock(page).locator('[data-slot="month-restricted"]');

  await expect(apart).toHaveText(
    "Also +€220.00 restricted to MealCard: not in received. Also €200.00 paid with MealCard: not in spent.",
  );
  await expect(apart.locator('[data-slot="month-paid-with"]').getByRole("link")).toHaveText(
    "MealCard",
  );

  // Eating out shows the lunch in where the money went.
  const rows = block(page, "Where the money went").getByRole("tabpanel").getByRole("button");

  // The breakdown writes whole amounts.
  await expect(rows.filter({ hasText: "Eating out" })).toContainText("€200");
  await animationsDone(page);
});

test("5. to review comes first in the columns, and on a phone right after the month", async ({
  page,
  app,
  user,
}) => {
  await weekIn(page, app, user, "overview-five");

  const toReview = block(page, "To review");

  await expect(toReview).toContainText("in December");
  await expect(toReview.locator('[data-slot="count"]').first()).toContainText("1");
  await expect(toReview).toContainText("CB FUELSTOP 0412");

  const month = await boxOf(monthBlock(page));
  const first = await boxOf(toReview);
  const where = await boxOf(block(page, "Where the money went"));
  const toCome = await boxOf(block(page, "Still to come"));

  // Right under the month, above where the money went; on a wide screen, level with still to
  // come, at the top of its column.
  expect(first.y).toBeGreaterThan(month.y + month.height - 1);
  expect(first.y).toBeLessThan(where.y);

  if (onPhone(page)) {
    expect(first.y).toBeLessThan(toCome.y);
  } else {
    expect(Math.abs(first.y - toCome.y)).toBeLessThan(2);
  }

  // The screen's one main action, in the primary, into the review mode.
  await toReview.getByRole("link", { name: "Review the line" }).click();
  await expect(page).toHaveURL(/\/operations\?.*review=true/);
  await expect(page).toHaveURL(/month=2026-12/);
});

test("6. where the money went: only categories with spending", async ({ page, app, user }) => {
  await weekIn(page, app, user, "overview-six");

  const where = block(page, "Where the money went");
  const rows = where.getByRole("tabpanel").getByRole("button");

  // Leisure spent nothing in December: not listed; every other row at once.
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Housing");
  await expect(rows.nth(1)).toContainText("Groceries");
  await expect(rows.nth(2)).toContainText("Other");
  await expect(where).not.toContainText("Leisure");
  await expect(where.getByRole("button", { name: /^Show the other/ })).toHaveCount(0);

  // Groceries' benchmark in words beside its tick; passed, a warning, never red.
  await expect(rows.nth(1).locator('[data-slot="breakdown-benchmark-text"]')).toHaveText(
    /^about €\d+ a month$/,
  );
  await expect(rows.nth(1).locator('[data-slot="breakdown-over"]')).toHaveClass(/bg-warning/);
  await expect(where).toContainText("Spent €912.09 in all.");
  await animationsDone(page);
});

test("7. planned payments in one place: still to come", async ({ page, app, user }) => {
  await weekIn(page, app, user, "overview-seven");

  const toCome = block(page, "Still to come");

  await expect(toCome).toContainText("until Dec 31");

  const rows = toCome.locator('[data-slot="to-come-row"]');

  // One list by day: the loan's instalment, a planned payment and a detected one together, each
  // saying what it will be.
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Mortgage");
  await expect(rows.nth(0)).toContainText("€426.42 spent · €596.86 set aside");
  await expect(rows.nth(0)).toContainText("−€1,023.28");
  await expect(rows.nth(0)).toHaveAttribute("data-role", "both");
  await expect(rows.nth(1)).toContainText("Streamly");
  await expect(rows.nth(1)).toContainText("spent · planned");
  await expect(rows.nth(2)).toContainText("Riverside Gym");
  await expect(rows.nth(2)).toContainText("spent · detected, not planned");

  // Its two sums, the only "to come" figures: the capital set aside, never spent.
  await expect(toCome.locator('[data-slot="to-come-sum"][data-role="spent"]')).toContainText(
    "To spend€470.91",
  );
  await expect(toCome.locator('[data-slot="to-come-sum"][data-role="saved"]')).toContainText(
    "To set aside€596.86",
  );
  await expect(toCome).toContainText("Current account on Dec 31: ≈ €2,211.51");

  // The calendar and the subscriptions are the planned payments' page's.
  for (const title of ["Recurring payments", "Subscriptions and instalments"]) {
    await expect(block(page, title)).toHaveCount(0);
  }

  await toCome.getByRole("link", { name: "Planned payments" }).click();
  await expect(page).toHaveURL(/\/planned$/);

  const calendar = await openBlock(page, "Recurring payments");

  await expect(calendar.locator('[data-slot="recurring-calendar"]')).toBeVisible();
  await closeBlock(page);
});

test("8. money in, and between your accounts, kept short", async ({ page, app, user }) => {
  await weekIn(page, app, user, "overview-eight");

  // A phone folds it to one row.
  const moneyIn = await openBlock(page, "Money in");
  const rows = moneyIn.getByRole("list", { name: "Money in" }).getByRole("listitem");

  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("EMPLOYER MEAL CREDIT");
  await expect(rows.nth(0)).toContainText("MealCard");
  await expect(rows.nth(0).locator('[data-slot="restricted"]')).toBeVisible();
  await expect(rows.nth(0).locator('[data-slot="amount"]')).toHaveAttribute("data-tone", "value");
  await expect(rows.nth(1)).toContainText("ACME PAYROLL");
  await expect(rows.nth(1).locator('[data-slot="amount"]')).toHaveAttribute("data-tone", "in");
  await expect(rows.nth(1)).toContainText("+€2,911.00");
  await closeBlock(page);
});

test("9. two columns of matching weight under a full-width month", async ({ page, app, user }) => {
  await weekIn(page, app, user, "overview-nine");

  const month = await boxOf(monthBlock(page));
  const toReview = await boxOf(block(page, "To review"));
  const where = await boxOf(block(page, "Where the money went"));
  const toCome = await boxOf(block(page, "Still to come"));
  const moneyIn = await boxOf(block(page, "Money in"));

  if (onPhone(page)) {
    // One column, in the panel's order: to review, still to come, where, money in.
    expect(toReview.y).toBeLessThan(toCome.y);
    expect(toCome.y).toBeLessThan(where.y);
    expect(where.y).toBeLessThan(moneyIn.y);
    expect(Math.abs(where.width - month.width)).toBeLessThan(2);

    return;
  }

  // The month across the page; under it, to review and where on the left, still to come and money
  // in on the right, 3:2.
  expect(toReview.x).toBeLessThan(toCome.x);
  expect(Math.abs(toReview.x - where.x)).toBeLessThan(2);
  expect(Math.abs(toCome.x - moneyIn.x)).toBeLessThan(2);
  expect(toReview.width / toCome.width).toBeGreaterThan(1.4);
  expect(toReview.width / toCome.width).toBeLessThan(1.6);
  expect(Math.abs(month.width - (toCome.x + toCome.width - toReview.x))).toBeLessThan(2);
  await animationsDone(page);
});
