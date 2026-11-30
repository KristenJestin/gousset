import type { Locator, Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";

import { addUser } from "../src/auth";
import { detailAtRest, detailSight, lineDetail } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { animationsDone, expect, expectAccessible, fixDay, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #27 on the operations page: a cancellation proposed as a refund and confirmed, the expense
// then shown once at its net cost with its payments and refunds; a line split across two
// categories in the side sheet, the shares making the whole line; a line linked to an expense from
// the dialog, then separated again, its detail left in sight (#158), under reduced motion too. The
// user is the test's own; statements are imported as the import job runs them. Every amount and
// label is invented.

const TODAY = "2026-11-15";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const rows = (page: Page) => page.getByRole("list", { name: "Operations" }).getByRole("listitem");

/** Once hydrated, the list places its rows itself, from script: the browser runs the page. */
async function hydrated(page: Page) {
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();
}

/** Imports these lines into a new current account of the user's. */
async function importInto(
  owner: string,
  name: string,
  lines: ReadonlyArray<Omit<StatementLine, "reference">>,
) {
  const accountId = await imports.createAccount(owner, name);

  const statement: Statement = {
    ...exampleStatement,
    lines: lines.map((line, index) => ({ ...line, reference: `${name}-${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", statement, `${name}.ofx`),
  );

  expect(done.status, name).toBe("done");
}

/**
 * Opens the line of this label whose row says `text` too: its detail, once it stands still, so that
 * a click in it lands (#223).
 */
async function openLine(page: Page, label: string, text: string) {
  await rows(page)
    .filter({ hasText: label })
    .filter({ hasText: text })
    .first()
    .getByRole("button")
    .click();

  const detail = lineDetail(page, label);

  await expect(detail).toBeVisible();
  await detailAtRest(detail);

  return detail;
}

const HARBOR_HOME = "CB HARBOR HOME 1210 RIVERTON";

/**
 * 75 paid 25 + 50 on two accounts: the card's line linked to the other from the dialog, then
 * separated again. Returns the card's line's detail, still open.
 */
async function linkThenSeparate(page: Page): Promise<Locator> {
  await visit(page, "/operations?q=harbor%20home");
  await hydrated(page);

  const onCard = await openLine(page, HARBOR_HOME, "Travel card");

  await onCard.getByRole("button", { name: "Link to an expense" }).click();

  const dialog = page.getByRole("dialog", { name: "Link to an expense" });

  await expect(dialog).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Search a line" }).fill("harbor home");
  await dialog.getByRole("radio").first().check();
  await dialog.getByRole("button", { name: "Link", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const linked = onCard.getByRole("region", { name: "One expense, counted once" });

  await expect(linked).toBeVisible();
  await expect(linked.locator('[data-slot="expense-part"]')).toHaveCount(2);
  await expect(linked.locator('[data-slot="expense-net"]')).toContainText("€75.00");

  await linked.getByRole("button", { name: "Separate this line" }).click();

  const separate = page.getByRole("alertdialog", { name: "Separate this line?" });

  await separate.getByRole("button", { name: "Separate", exact: true }).click();
  await expect(separate).toHaveCount(0);
  await expect(onCard.getByRole("region", { name: "One expense, counted once" })).toHaveCount(0);

  return onCard;
}

test("the operations page proposes a cancellation as a refund, links it once confirmed, splits a line and separates a payment", async ({
  page,
  app,
  user,
}, testInfo) => {
  test.setTimeout(90_000);

  const person = await addUser(app.baseURL, user, {
    name: "Lou Example",
    email: `lou.expenses.worker${app.slot}.${testInfo.repeatEachIndex}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-lou-password-${app.slot}`,
  });

  const owner = await data.ownerOf(person.email);

  await importInto(owner, "Everyday account", [
    { bookedOn: "2026-10-03", amountMinor: -5600, label: "CB CORNER BISTRO 0310 RIVERTON" },
    { bookedOn: "2026-10-06", amountMinor: 5600, label: "AVOIR CORNER BISTRO RIVERTON" },
    { bookedOn: "2026-10-08", amountMinor: -9000, label: "CB LANTERN STORES 0810 RIVERTON" },
    { bookedOn: "2026-10-12", amountMinor: -2500, label: HARBOR_HOME },
  ]);

  await importInto(owner, "Travel card", [
    { bookedOn: "2026-10-12", amountMinor: -5000, label: HARBOR_HOME },
  ]);

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  // A purchase cancelled: proposed as a refund, never applied unasked.
  await visit(page, "/operations?q=corner%20bistro");
  await hydrated(page);

  const cancelled = await openLine(page, "AVOIR CORNER BISTRO RIVERTON", "56.00");
  const proposal = cancelled.getByRole("region", { name: "Maybe a refund" });

  await expect(proposal).toContainText("CB CORNER BISTRO 0310 RIVERTON");
  await expect(proposal).toContainText("Other · costs €56.00");
  await animationsDone(page);
  await expectAccessible(page);

  await proposal.getByRole("button", { name: "Link as a refund" }).click();

  const question = page.getByRole("alertdialog", { name: "Link as a refund?" });

  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Link", exact: true }).click();
  await expect(question).toHaveCount(0);

  // One expense, counted once: its payment, its refund, a net cost of nothing.
  const expense = cancelled.getByRole("region", { name: "One expense, counted once" });

  await expect(expense).toBeVisible();
  await expect(expense).toContainText("Payments");
  await expect(expense).toContainText("Refunds");
  await expect(expense.locator('[data-slot="expense-net"]')).toContainText("€0.00");
  await expect(cancelled.getByRole("region", { name: "Maybe a refund" })).toHaveCount(0);

  // A split line sums to the line: 30 in Groceries, 60 left in Other.
  await visit(page, "/operations?q=lantern");
  await hydrated(page);

  const stores = await openLine(page, "CB LANTERN STORES 0810 RIVERTON", "90.00");

  await stores.getByRole("button", { name: "Split", exact: true }).click();

  const sheet = page.getByRole("dialog", { name: "Split across categories" });

  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-slot="split-left"]')).toHaveText(
    "The shares make the whole line.",
  );

  await sheet.getByRole("textbox", { name: "Amount 1" }).fill("60");
  await expect(sheet.locator('[data-slot="split-left"]')).toHaveText("€30.00 left to place");
  await expect(sheet.getByRole("button", { name: "Save the split" })).toBeDisabled();

  // The new share's category is typed and chosen with Enter (the first match is highlighted): a
  // share added makes the sheet grow and, on a phone, slide to its new height, and on Firefox a
  // click on the moving list was seen to choose nothing.
  await sheet.getByRole("button", { name: "Add a category" }).click();

  const second = sheet.getByRole("combobox", { name: "Category 2" });

  await second.pressSequentially("Groceries");
  await expect(page.getByRole("option", { name: "Groceries", exact: true })).toBeVisible();
  await second.press("Enter");
  await expect(second).toHaveValue("Groceries");
  await expect(sheet.locator('[data-slot="split-left"]')).toHaveText(
    "The shares make the whole line.",
  );
  await animationsDone(page);
  await expectAccessible(page);

  const save = sheet.getByRole("button", { name: "Save the split" });

  await expect(save).toBeEnabled();
  await save.click();

  // Saved, the sheet closes: what counts is that the split's sheet does not stay open (ui-sdk takes
  // `data-open` off as its exit starts), and that the page still answers below. The line's detail
  // is itself a sheet (#182), which stays open under it and holds the split's.
  const openSheet = page
    .locator('[data-slot="dialog-content"][data-open]')
    .filter({ has: page.locator('[data-slot="split-left"]') })
    .filter({ hasNot: page.locator('[data-slot="line-detail"]') });

  await expect(openSheet).toHaveCount(0);

  const shares = stores.getByRole("region", { name: "Split across 2 categories" });

  await expect(shares).toBeVisible();
  await expect(shares.locator('[data-slot="expense-share"]')).toHaveCount(2);
  await expect(shares).toContainText("Groceries");
  await expect(shares).toContainText("€30.00");
  await expect(shares).toContainText("€60.00");

  // The page is in use again before any reload, once the sheet has left: a click reaches it (no
  // closed sheet, nor its backdrop, covers it), and the split opens again with its two shares.
  // While its backdrop still fades out (300 ms), ui-sdk swallows a press over it on purpose, so
  // that nothing behind a dimmed page is pressed: the shares are read by then, since the line's
  // queries came back before the sheet closed, and a click at once would land in that exit. The
  // detail's own backdrop stays.
  await expect(page.locator('[data-slot="dialog-backdrop"]')).toHaveCount(1);
  await stores.getByRole("button", { name: "Split", exact: true }).click();

  await expect(openSheet).toHaveCount(1);
  await expect(openSheet.locator('[data-slot="split-share"]')).toHaveCount(2);
  await openSheet.getByRole("button", { name: "Cancel" }).click();
  await expect(openSheet).toHaveCount(0);

  // The card's line separated again, its detail stays in sight (#158); in full motion, the test
  // below.
  const onCard = await linkThenSeparate(page);

  await expect.poll(async () => (await detailSight(onCard)).moving).toBe(0);
  expect(await detailSight(onCard)).toEqual({ opacity: 1, moving: 0 });
});

for (const reduced of [false, true]) {
  const how = reduced
    ? "nothing moving under reduced motion"
    : "once its motion has settled, nothing under way and fully opaque";

  // #158: a fade that never ends was seen there, the detail's content held at opacity 0.
  test(`a line separated from its expense keeps its detail visible, ${how}`, async ({
    page,
    app,
    user,
  }, testInfo) => {
    test.setTimeout(60_000);

    const person = await addUser(app.baseURL, user, {
      name: "Sam Example",
      email: `sam.separate.worker${app.slot}.${testInfo.repeatEachIndex}.${crypto.randomUUID().slice(0, 8)}@example.com`,
      password: `e2e-sam-password-${app.slot}`,
    });

    const owner = await data.ownerOf(person.email);

    await importInto(owner, "Everyday account", [
      { bookedOn: "2026-10-12", amountMinor: -2500, label: HARBOR_HOME },
    ]);

    await importInto(owner, "Travel card", [
      { bookedOn: "2026-10-12", amountMinor: -5000, label: HARBOR_HOME },
    ]);

    await page.context().addCookies([...person.cookies]);
    await fixDay(page, TODAY);
    await page.emulateMedia({ reducedMotion: reduced ? "reduce" : "no-preference" });

    const onCard = await linkThenSeparate(page);

    if (!reduced) {
      await expect.poll(async () => (await detailSight(onCard)).moving).toBe(0);
    }

    // Under reduced motion, read at once: the detail is already whole, nothing under way on it.
    expect(await detailSight(onCard)).toEqual({ opacity: 1, moving: 0 });
  });
}
