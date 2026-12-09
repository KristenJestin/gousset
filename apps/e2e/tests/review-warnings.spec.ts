import type { Page } from "@playwright/test";

import type { TestUser } from "../src/auth";
import {
  block,
  closeBlock,
  monthSwitcher,
  openBlock,
  seedTwoStoppedPlans,
  seedWarnedDecember,
} from "../src/review";
import { addUser, animationsDone, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #515, "How to verify": the review's warnings beside what they are about, and the month
// switch of the planned payments' page, against the built app and a real Postgres. Each user is
// the test's own. Every name and amount is invented.

const TODAY = "2026-12-12";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** A user of the test's own, seeded, signed in on `page` on `day`. */
async function seeded(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  seed: typeof seedWarnedDecember,
  day: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));

  await seed(data, await data.ownerOf(person.email));
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, day);
}

/** The warnings of the status line: the benefit credits that expire. */
const statusWarnings = (page: Page) =>
  page.locator('[data-slot="review-status"] [data-slot="review-warning"]');

/** The warning of the row of `name`, still to come or paid, in the block titled `title`. */
const warningOf = (page: Page, title: string, name: string) =>
  block(page, title)
    .getByRole("listitem")
    .filter({ hasText: name })
    .locator('[data-slot="warn-mark"]');

test("each of the five warnings, seeded, shows beside its row on the Overview of its month", async ({
  page,
  app,
  user,
}) => {
  await seeded(page, app, user, "warnings-current", seedWarnedDecember, TODAY);
  await visit(page, "/");

  const title = "Still to come";

  // Late and stopped: rows of their own, in no sum.
  await expect(warningOf(page, title, "Phone - Mobileco")).toHaveText("Late, not counted");
  await expect(warningOf(page, title, "Newsdaily")).toHaveText("Stopped: last paid Nov 1");
  await expect(
    block(page, title).locator('[data-slot="to-come-sum"][data-role="spent"]'),
  ).toContainText("€0.00");

  // Another amount and a risen price: on what was paid, which opens to show them.
  await expect(
    block(page, title).getByRole("button", { name: /^Paid this month/ }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(warningOf(page, title, "Car insurance")).toHaveText("+€12.10 on €640.00 planned");
  await expect(warningOf(page, title, "Cloudbox")).toHaveText("Up from €9.99 to €11.99");

  // The credits that expire: in the status line. Each on the warning's fill, never red.
  await expect(statusWarnings(page)).toHaveText("€42.00 on MealCard expires Dec 31");
  await expect(warningOf(page, title, "Newsdaily")).toHaveClass(/bg-warning/);
  await animationsDone(page);
});

test("each of the five warnings, seeded, shows beside its row on the Overview of a month over", async ({
  page,
  app,
  user,
}) => {
  await seeded(page, app, user, "warnings-over", seedWarnedDecember, "2027-01-10");
  await visit(page, "/?month=2026-12");

  const title = "Due and paid";

  await expect(warningOf(page, title, "Phone - Mobileco")).toHaveText("Late");
  await expect(warningOf(page, title, "Newsdaily")).toContainText("Stopped: last paid Nov 1");
  await expect(warningOf(page, title, "Car insurance")).toHaveText("+€12.10 on €640.00 planned");
  await expect(warningOf(page, title, "Cloudbox")).toHaveText("Up from €9.99 to €11.99");
  await expect(statusWarnings(page)).toContainText("€42.00 on MealCard expired Dec 31");
  await expect(block(page, title).locator('[data-slot="to-come-sum"]')).toHaveCount(0);
  await expect(block(page, "Still to come")).toHaveCount(0);
});

test("/planned's month switch shows the past month's calendar", async ({ page, app, user }) => {
  await seeded(page, app, user, "warnings-planned", seedWarnedDecember, TODAY);
  await visit(page, "/planned");
  await expect(monthSwitcher(page)).toContainText("December 2026");

  await monthSwitcher(page).getByRole("button", { name: "Previous month" }).click();
  await expect(page).toHaveURL(/\/planned\?month=2026-11$/);
  await expect(monthSwitcher(page)).toContainText("November 2026");

  const november = await openBlock(page, "Recurring payments");
  const paid = november.locator('[data-slot="recurring-item"][data-kind="paid"]');

  await expect(november.locator('time[datetime="2026-11-03"]')).toBeVisible();
  await expect(paid.filter({ hasText: "Cloudbox" })).toContainText("€9.99");
  await expect(paid.filter({ hasText: "Newsdaily" })).toContainText("€4.99");
  await expect(november.locator('time[datetime^="2026-12"]')).toHaveCount(0);
  await closeBlock(page);

  // November warns of nothing; December, a press back, warns on its subscriptions' rows.
  const before = await openBlock(page, "Subscriptions and instalments");

  await expect(before.getByRole("list", { name: "Subscriptions" })).toContainText("Newsdaily");
  await expect(before.locator('[data-slot="warn-mark"]')).toHaveCount(0);
  await closeBlock(page);

  await monthSwitcher(page).getByRole("button", { name: "Next month" }).click();
  await expect(page).toHaveURL(/\/planned$/);

  const after = await openBlock(page, "Subscriptions and instalments");
  const rows = after.getByRole("list", { name: "Subscriptions" }).getByRole("listitem");

  await expect(rows.filter({ hasText: "Newsdaily" }).locator('[data-slot="warn-mark"]')).toHaveText(
    "Stopped",
  );
  await expect(rows.filter({ hasText: "Cloudbox" }).locator('[data-slot="warn-mark"]')).toHaveText(
    "Up from €9.99",
  );
  await closeBlock(page);
});

// Issue #234's proof on the new rows: one merchant's subscriptions are warned of each on its own
// row, neither dropped nor repeated when the month changes.
test("two stopped plans of one merchant are two warnings, across a month switch", async ({
  page,
  app,
  user,
}) => {
  await seeded(page, app, user, "warnings-two-plans", seedTwoStoppedPlans, "2026-11-15");
  await visit(page, "/?month=2026-10");

  const rows = block(page, "Due and paid")
    .locator('[data-slot="to-come-row"]')
    .filter({ hasText: "Streamly" });

  const bothStopped = async () => {
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "Stopped: last paid Sep 5" })).toContainText("€9.99");
    await expect(rows.filter({ hasText: "Stopped: last paid Sep 20" })).toContainText("€4.99");
  };

  await bothStopped();

  // September warns of none.
  await monthSwitcher(page).getByRole("button", { name: "Previous month" }).click();
  await expect(monthSwitcher(page)).toContainText("September 2026");
  await expect(block(page, "Due and paid")).toHaveCount(0);

  await monthSwitcher(page).getByRole("button", { name: "Next month" }).click();
  await expect(monthSwitcher(page)).toContainText("October 2026");
  await bothStopped();
});
