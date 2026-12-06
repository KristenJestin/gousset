import type { Locator, Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";

import { importsOn, statementFile } from "../src/imports";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #449 in the browser: a planned payment's new amount from a day, set in its edit sheet, and
// its amounts listed on its page with the day each took effect. A user of the test's own and a
// current account; the lines come from a statement imported as the import job runs it. Every name,
// label and amount is invented. The browser and the server read a fixed day (`fixDay`), 20 May
// 2026, past April's window.

const TODAY = "2026-05-20";
const CURRENT = "Everyday account";
const NETCO = "Internet - Netco";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** Types a day in a date field, `MM/DD/YYYY` as English writes it. */
async function typeDay(sheet: Locator, label: string, typed: string) {
  const field = sheet.getByRole("textbox", { name: label, exact: true });

  await field.fill(typed);
  await field.press("Tab");
}

const occurrenceOf = (page: Page, day: string) =>
  page.getByRole("list", { name: "Occurrences" }).getByRole("listitem").filter({ hasText: day });

test('the edit sheet takes a day for the amount: "Internet - Netco" at 29.99 from Apr 5, its page lists both amounts and its past stays paid', async ({
  page,
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("planned-amount-from-web"));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, CURRENT);

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile(
      "ofx",
      {
        ...exampleStatement,
        from: "2026-01-01",
        to: "2026-04-30",
        lines: [
          { bookedOn: "2026-01-05", amountMinor: -2499, label: "PRLV NETCO BOX 0126" },
          { bookedOn: "2026-02-05", amountMinor: -2499, label: "PRLV NETCO BOX 0226" },
          { bookedOn: "2026-03-05", amountMinor: -2499, label: "PRLV NETCO BOX 0326" },
          { bookedOn: "2026-04-06", amountMinor: -2999, label: "PRLV NETCO BOX 0426" },
        ].map((line, index) => ({ ...line, reference: `NETCOWEB${index + 1}` })),
      },
      "netco-web-2026.ofx",
    ),
  );

  expect(done.status).toBe("done");

  // Declared at 24.99 exact, monthly on the 5th from January, its lines' label holding NETCO.
  await visit(page, "/planned");
  await page.getByRole("button", { name: "New planned payment", exact: true }).click();

  const created = page.getByRole("dialog", { name: "New planned payment" });

  await created.getByRole("textbox", { name: "Name", exact: true }).fill(NETCO);
  await created.getByRole("combobox", { name: "Account", exact: true }).click();
  await page.getByRole("option", { name: CURRENT, exact: true }).click();
  await created.getByRole("textbox", { name: "Amount", exact: true }).fill("24.99");
  await created
    .getByRole("textbox", { name: "Label contains (optional)", exact: true })
    .fill("NETCO");
  // A new one has no earlier amount to keep: no day for it.
  await expect(created.getByRole("textbox", { name: "Amount from", exact: true })).toHaveCount(0);
  await typeDay(created, "Starts on", "01/05/2026");
  await created.getByRole("button", { name: "Create the planned payment", exact: true }).click();
  await expect(created).toBeHidden();

  await expect(page.getByRole("heading", { level: 1, name: NETCO })).toBeVisible();
  await expect(occurrenceOf(page, "Mar 5")).toContainText("paid");
  await expect(occurrenceOf(page, "Apr 5")).toContainText("late");
  await expect(page.getByRole("list", { name: "Amounts" })).toHaveCount(0);

  // 29.99 from 5 April.
  await page.getByRole("button", { name: "Edit", exact: true }).click();

  const edited = page.getByRole("dialog", { name: NETCO });

  // A day with the amount left as it was would be ignored: it is refused under the day.
  await typeDay(edited, "Amount from", "04/05/2026");
  await edited.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edited.getByText("Nothing changes from that day")).toBeVisible();

  await edited.getByRole("textbox", { name: "Amount", exact: true }).fill("29.99");
  await edited.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edited).toBeHidden();

  const amounts = page.getByRole("list", { name: "Amounts" }).getByRole("listitem");

  await expect(amounts).toHaveCount(2);
  await expect(amounts.nth(0)).toContainText("from Jan 5");
  await expect(amounts.nth(0)).toContainText("€24.99");
  await expect(amounts.nth(1)).toContainText("from Apr 5");
  await expect(amounts.nth(1)).toContainText("€29.99");

  for (const day of ["Jan 5", "Feb 5", "Mar 5"]) {
    await expect(occurrenceOf(page, day)).toContainText("paid");
    await expect(occurrenceOf(page, day)).toContainText("€24.99");
  }

  await expect(occurrenceOf(page, "Apr 5")).toContainText("paid");
  await expect(occurrenceOf(page, "Apr 5")).toContainText("€29.99");

  // 31.00 from next April: what comes next, 5 June, still expects 29.99, and the rows say so.
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await edited.getByRole("textbox", { name: "Amount", exact: true }).fill("31.00");
  await typeDay(edited, "Amount from", "04/05/2027");
  await edited.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edited).toBeHidden();
  await expect(amounts).toHaveCount(3);

  await visit(page, "/planned");

  const listed = page.getByRole("list", { name: "Your planned payments" });

  await expect(listed.getByRole("link", { name: /Internet - Netco/ })).toContainText("€29.99");

  await visit(page, `/accounts/${accountId}`);

  const block = page.getByRole("region", { name: "Planned payments" });

  await expect(block.getByRole("link", { name: /Internet - Netco/ })).toContainText("€29.99");
});
