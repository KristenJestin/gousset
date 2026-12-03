import type { Locator, Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import { statementLine } from "@gousset/db/schema/ledger";
import { eq } from "drizzle-orm";

import type { TestUser } from "../src/auth";
import { onPhone } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { addUser, expect, fixDay, fullMotion, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #282, "How to verify": the planned payments' screens in the browser, against the built app
// and a real Postgres. Each test has a user of its own and a current account; a line comes from a
// statement imported as the import job runs it. #277's invented examples; every name, label and
// amount is invented. The browser and the server read a fixed day (`fixDay`), 20 March 2026.

const TODAY = "2026-03-20";
const CURRENT = "Everyday account";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** A user of the test's own with an empty current account, signed in on `page` on `TODAY`. */
async function signedIn(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, CURRENT);

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return { owner, accountId };
}

/** Opens the create sheet from the list's "New planned payment". */
async function openNewSheet(page: Page): Promise<Locator> {
  await visit(page, "/planned");
  await page.getByRole("button", { name: "New planned payment", exact: true }).click();

  const sheet = page.getByRole("dialog", { name: "New planned payment" });

  await expect(sheet).toBeVisible();

  return sheet;
}

/** Types a day in a date field, `MM/DD/YYYY` as English writes it. */
async function typeDay(sheet: Locator, label: string, typed: string) {
  const field = sheet.getByRole("textbox", { name: label, exact: true });

  await field.fill(typed);
  await field.press("Tab");
}

/** Fills what is paid: its name, the current account and an exact amount. */
async function fillWhat(sheet: Locator, name: string, amount: string) {
  await sheet.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await sheet.getByRole("combobox", { name: "Account", exact: true }).click();
  await sheet.page().getByRole("option", { name: CURRENT, exact: true }).click();
  await sheet.getByRole("textbox", { name: "Amount", exact: true }).fill(amount);
}

const preview = (sheet: Locator) =>
  sheet.getByRole("list", { name: "Next occurrences" }).getByRole("listitem");

const occurrences = (page: Page) =>
  page.getByRole("list", { name: "Occurrences" }).getByRole("listitem");

test('create "Home loan", 612.40 exact, monthly on the 10th, until 2045-06-10: the preview lists the next three tenths; end it: it leaves the list of active ones and keeps its past', async ({
  page,
  app,
  user,
}) => {
  await signedIn(page, app, user, "honorine");

  const sheet = await openNewSheet(page);

  await fillWhat(sheet, "Home loan", "612.40");
  await expect(sheet.getByRole("radio", { name: "Exact" })).toBeChecked();
  // Monthly, every 1, on the start's day: the 10th, from January, so that it has a past.
  await typeDay(sheet, "Starts on", "01/10/2026");
  await sheet.getByRole("radio", { name: "On a day" }).click();
  await typeDay(sheet, "Ends on", "06/10/2045");

  // The next three tenths from today, 20 March; 10 May is a Sunday, which stays.
  await expect(preview(sheet)).toHaveCount(3);
  await expect(preview(sheet).nth(0)).toContainText("Fri, Apr 10, 2026");
  await expect(preview(sheet).nth(1)).toContainText("Sun, May 10, 2026");
  await expect(preview(sheet).nth(1)).toContainText("a Sunday: stays");
  await expect(preview(sheet).nth(2)).toContainText("Wed, Jun 10, 2026");
  await expect(preview(sheet).nth(0)).toContainText("€612.40");
  await expect(sheet).toContainText("the last on Jun 10, 2045 · 234 in all");

  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();

  // Its page: its figures, its past tenths late (no line), the next three to come.
  await expect(page.getByRole("heading", { level: 1, name: "Home loan" })).toBeVisible();
  await expect(occurrences(page)).toHaveCount(6);
  await expect(occurrences(page).filter({ hasText: "Mar 10" })).toContainText("late");
  await expect(occurrences(page).filter({ hasText: "Apr 10" })).toContainText("to come");

  // Listed among the active ones, then ended today.
  await visit(page, "/planned");

  const list = page.getByRole("list", { name: "Your planned payments" });

  await expect(list.getByRole("link", { name: /Home loan/ })).toContainText(
    "monthly, on the 10th · until Jun 10, 2045",
  );
  await list.getByRole("link", { name: /Home loan/ }).click();
  await page.getByRole("button", { name: "End", exact: true }).click();

  const end = page.getByRole("dialog", { name: "End the planned payment" });

  await expect(end.getByRole("textbox", { name: "Ends on" })).toHaveValue("03/20/2026");
  await end.getByRole("button", { name: "End it", exact: true }).click();
  await expect(end).toBeHidden();
  await expect(
    page.getByText("Ended on Mar 20. Its past occurrences and their lines stay."),
  ).toBeVisible();

  // It keeps its past: January to March, nothing after the end.
  await expect(occurrences(page)).toHaveCount(3);
  await expect(occurrences(page).filter({ hasText: "Jan 10" })).toBeVisible();

  // It left the active ones, and is found among the ended.
  await visit(page, "/planned");
  await expect(page.getByRole("link", { name: /Home loan/ })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Active (0)" })).toBeChecked();
  await page.getByRole("radio", { name: "Ended (1)" }).click();
  await expect(page.getByRole("link", { name: /Home loan/ })).toBeVisible();
});

test("a line's detail names the planned payment it paid", async ({ page, app, user }) => {
  const { owner, accountId } = await signedIn(page, app, user, "philibert");

  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: [
        {
          bookedOn: "2026-03-02",
          amountMinor: -999,
          label: "PRLV MOBILECO FACTURE 0326",
          reference: "MOBILECO0326",
        },
      ],
    }),
  );

  const [line] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.accountId, accountId)),
  );

  if (line === undefined) {
    throw new Error("The line was not imported.");
  }

  // "Phone - Mobileco", 9.99 exact, monthly on the 1st from February: its label pattern finds the
  // line of 2 March, which pays the occurrence of 1 March as soon as it is created.
  const sheet = await openNewSheet(page);

  await fillWhat(sheet, "Phone - Mobileco", "9.99");
  await typeDay(sheet, "Starts on", "02/01/2026");
  await sheet.getByRole("textbox", { name: "Label contains (optional)" }).fill("MOBILECO");
  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(occurrences(page).filter({ hasText: "Mar 1" })).toContainText("paid");
  await expect(occurrences(page).filter({ hasText: "Mar 1" })).toContainText(
    "PRLV MOBILECO FACTURE 0326",
  );

  await visit(page, `/operations?line=${line.id}`);

  const planned = page.getByRole("region", { name: "Planned" });

  await expect(planned).toContainText("Pays Phone - Mobileco, planned on Mar 1.");
  await expect(planned).toContainText("€9.99 expected");

  // Its name leads to its page.
  await planned.getByRole("link", { name: "Phone - Mobileco" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Phone - Mobileco" })).toBeVisible();
});

test("a payment whose end has passed is listed among the ended, and not on the account's page", async ({
  page,
  app,
  user,
}) => {
  const { accountId } = await signedIn(page, app, user, "gaudence");
  const sheet = await openNewSheet(page);

  // Monthly on the 10th from January, ending on 10 February: nothing is left to come on 20 March.
  await fillWhat(sheet, "Gym card", "30.00");
  await typeDay(sheet, "Starts on", "01/10/2026");
  await sheet.getByRole("radio", { name: "On a day" }).click();
  await typeDay(sheet, "Ends on", "02/10/2026");
  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();

  await visit(page, "/planned");
  await expect(page.getByRole("link", { name: /Gym card/ })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Active (0)" })).toBeChecked();
  await page.getByRole("radio", { name: "Ended (1)" }).click();
  await expect(page.getByRole("link", { name: /Gym card/ })).toBeVisible();

  await visit(page, `/accounts/${accountId}`);
  await expect(page.getByRole("region", { name: "Planned payments" })).toHaveCount(0);
});

test("a line's detail shows an income's expected amount with its plus", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId } = await signedIn(page, app, user, "hermine");

  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: [
        {
          bookedOn: "2026-03-02",
          amountMinor: 250_000,
          label: "VIR EXAMPLECORP SALAIRE 0326",
          reference: "EXAMPLECORP0326",
        },
      ],
    }),
  );

  const [line] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.accountId, accountId)),
  );

  if (line === undefined) {
    throw new Error("The line was not imported.");
  }

  const sheet = await openNewSheet(page);

  await fillWhat(sheet, "Salary - Example Corp", "2500.00");
  await sheet.getByRole("radio", { name: "income", exact: true }).click();
  await typeDay(sheet, "Starts on", "02/01/2026");
  await sheet.getByRole("textbox", { name: "Label contains (optional)" }).fill("EXAMPLECORP");
  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(occurrences(page).filter({ hasText: "Mar 1" })).toContainText("paid");

  await visit(page, `/operations?line=${line.id}`);

  const planned = page.getByRole("region", { name: "Planned" });

  await expect(planned).toContainText("Pays Salary - Example Corp, planned on Mar 1.");
  await expect(planned).toContainText("+€2,500.00 expected");
});

test("an account's page lists its planned payments, and See all opens the list on it", async ({
  page,
  app,
  user,
}) => {
  const { accountId } = await signedIn(page, app, user, "eulalie");
  const sheet = await openNewSheet(page);

  await fillWhat(sheet, "Car insurance", "640.00");
  await sheet.getByRole("radio", { name: "About" }).click();
  await typeDay(sheet, "Starts on", "03/15/2026");
  await sheet.getByRole("combobox", { name: "Unit" }).click();
  await page.getByRole("option", { name: "years", exact: true }).click();
  await sheet.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(sheet).toBeHidden();

  await visit(page, `/accounts/${accountId}`);

  const block = page.getByRole("region", { name: "Planned payments" });

  await expect(block.getByRole("link", { name: /Car insurance/ })).toContainText(
    "about €640.00 ±5%",
  );
  await block.getByRole("link", { name: "See all" }).click();
  await expect(page).toHaveURL(new RegExp(`/planned\\?account=${accountId}`));
  await expect(page.getByRole("link", { name: /Car insurance/ })).toBeVisible();
});

test("motion: the create sheet slides in from its edge in 300 ms; under reduced motion it is there at once", async ({
  page,
  app,
  user,
}) => {
  await fullMotion(page);
  await signedIn(page, app, user, "anselme");

  const sheet = await openNewSheet(page);
  const create = page.getByRole("button", { name: "New planned payment", exact: true });

  // From the right edge on a desktop, from the bottom on a phone (`Sheet`), easing out.
  await expect(sheet).toHaveAttribute("data-side", onPhone(page) ? "bottom" : "right");
  await expect(sheet).toHaveCSS("transition-duration", "0.3s");
  await expect(sheet).toHaveCSS("transition-timing-function", "cubic-bezier(0, 0, 0.2, 1)");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await create.click();
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS("transition-duration", "0s");
  // In its place from the first frame: never stood off its edge, nothing under way; the preview's
  // rows have no motion of their own.
  await expect(sheet).toHaveCSS("translate", "none");
  expect(await sheet.evaluate((node) => node.getAnimations().length)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(create).toBeFocused();
});
