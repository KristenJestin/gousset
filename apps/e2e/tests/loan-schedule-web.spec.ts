import type { Page } from "@playwright/test";
import { DatabaseAccountStore, DatabaseCategoryStore, createAccount } from "@gousset/core";
import type { AccountStore, CategoryStore } from "@gousset/core";
import { exampleStatement } from "@gousset/fixture";
import type { Statement } from "@gousset/fixture";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { sheetAtRest } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #286 on a loan account's page (Kris chose mockup A): the bank's table pasted in a sheet,
// read and shown before it is saved, then the schedule under the balance chart, each instalment
// marked paid by its line, past with no line matched, or to come. Each test has a user of its own,
// a home loan made by the accounts' logic, and a current account whose statement of March 2026,
// imported as the import job runs it, pays the instalment of 2026-03-10. Every amount, label and
// name is invented.

const TODAY = "2026-03-31";
const LOAN = "Home loan";
const LABEL = "ECH PRET 0001234";

const HEADER = "date;instalment;interest;insurance;capital;capital left";
const FEBRUARY = "2026-02-10;640.00;208.00;25.00;407.00;119593.00";

/** The issue's table: what was borrowed is the first row's capital and capital left, 120,000.00. */
const SCHEDULE = [HEADER, FEBRUARY, "2026-03-10;640.00;207.00;25.00;408.00;119185.00"].join("\n");

/** The same table, its 2nd instalment 650.00: not its 207.00, 25.00 and 408.00. */
const MISTYPED = [HEADER, FEBRUARY, "2026-03-10;650.00;207.00;25.00;408.00;119185.00"].join("\n");

/** A zero-rate table whose last row writes off the 0.39 rounding left, as a bank prints it (#398). */
const ROUNDED = [
  "date;capital;interest;insurance;instalment;capital left",
  "05/02/2026;91,05;0,00;0,15;91,20;91,47",
  "05/03/2026;91,08;0,00;0,12;91,20;0,00",
].join("\n");

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** Runs the accounts' logic on the worker's database. */
const run = <A, E>(effect: Effect.Effect<A, E, AccountStore | CategoryStore>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(DatabaseAccountStore, DatabaseCategoryStore).pipe(Layer.provide(data.layer)),
      ),
    ),
  );

/**
 * A user of the test's own, signed in, with the home loan and a current account whose March
 * statement pays 640.00 on 2026-03-10, on the loan's page with no schedule yet.
 */
async function onLoanPage(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const loan = await run(
    createAccount(owner, {
      name: LOAN,
      choice: "loan",
      institution: "Riverside Bank",
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: -12_000_000,
      openedOn: "2026-01-10",
    }),
  );

  const currentId = await imports.createAccount(owner, "Everyday account");

  const statement: Statement = {
    ...exampleStatement,
    from: "2026-03-01",
    to: "2026-03-31",
    lines: [{ bookedOn: "2026-03-10", amountMinor: -64_000, label: LABEL, reference: "LOANWEB1" }],
  };

  const done = await imports.importFile(
    owner,
    currentId,
    statementFile("ofx", statement, "march-2026.ofx"),
  );

  expect(done.status).toBe("done");
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, `/accounts/${loan.id}`);
}

/** Opens the sheet from the empty schedule's button, pastes `table` and has it read. */
async function pasteAndRead(page: Page, table: string) {
  await expect(page.getByText("No schedule yet")).toBeVisible();
  await page.getByRole("button", { name: "Paste the schedule" }).click();

  const sheet = page.getByRole("dialog", { name: "Paste the schedule" });

  await sheetAtRest(sheet);
  await sheet.getByLabel("The table, pasted").fill(table);
  await sheet.getByRole("button", { name: "Read the table" }).click();

  return sheet;
}

test("the loan's page takes the bank's table, shows what it read, and marks the instalment of 2026-03-10 paid by its line", async ({
  page,
  app,
  user,
}) => {
  await onLoanPage(page, app, user, "gontran");

  const sheet = await pasteAndRead(page, SCHEDULE);
  const read = sheet.getByRole("region", { name: "What was read" });

  await expect(read).toContainText("2 instalments read");
  await expect(read).toContainText("Borrowed €120,000.00");
  await expect(read).toContainText("every row adds up");
  await sheet.getByRole("button", { name: "Save the schedule" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Schedule saved: 2 instalments.")).toBeVisible();

  // February's instalment was paid by no line of the user's; March's by the imported one, the
  // account that paid it named and linked to its line (#509, decision 4).
  const schedule = page.getByRole("region", { name: "Schedule", exact: true });

  await expect(
    schedule.getByRole("link", { name: "Everyday account" }).filter({ visible: true }),
  ).toHaveCount(1);
  await expect(schedule.getByText("No line matched").filter({ visible: true })).toHaveCount(1);
  // The first block heads with the capital owed, what was borrowed and repaid.
  await expect(page.getByText("of €120,000.00 borrowed · €815.00 repaid")).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace the schedule" })).toBeVisible();
});

test("a pasted table whose instalment does not add up is refused under the text, naming its row, and nothing is saved", async ({
  page,
  app,
  user,
}) => {
  await onLoanPage(page, app, user, "leopoldine");

  const sheet = await pasteAndRead(page, MISTYPED);

  await expect(sheet).toContainText(
    "Row 2: the instalment is not its interest, insurance and capital, to the cent.",
  );
  await expect(sheet.getByRole("region", { name: "What was read" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Read the table" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.getByText("No schedule yet")).toBeVisible();
});

test("a table whose last row writes off a rounding gap is read, the gap named in the sheet, then kept and named under the schedule", async ({
  page,
  app,
  user,
}) => {
  await onLoanPage(page, app, user, "melchior");

  const sheet = await pasteAndRead(page, ROUNDED);
  const read = sheet.getByRole("region", { name: "What was read" });

  await expect(read).toContainText("2 instalments read");
  await expect(read).toContainText(/The bank wrote off €0\.39 on .*2026/);
  await sheet.getByRole("button", { name: "Save the schedule" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Schedule saved: 2 instalments.")).toBeVisible();
  await expect(page.getByText(/The bank wrote off €0\.39 on .*2026/)).toBeVisible();
});

/** The invented table of #396 without its numbers: from the 38th instalment, on 2026-09-05. */
const MID_LOAN = [
  HEADER,
  "2026-09-05;720.00;376.56;42.00;301.44;132418.70",
  "2026-10-05;720.00;375.71;42.00;302.29;132116.41",
].join("\n");

test("a table said to start mid-loan is read and shown with the capital left on 2026-08-05, never as borrowed", async ({
  page,
  app,
  user,
}) => {
  await onLoanPage(page, app, user, "philemon");
  await expect(page.getByText("No schedule yet")).toBeVisible();
  await page.getByRole("button", { name: "Paste the schedule" }).click();

  const sheet = page.getByRole("dialog", { name: "Paste the schedule" });

  await sheetAtRest(sheet);
  await sheet.getByLabel("The table, pasted").fill(MID_LOAN);
  await sheet.getByRole("checkbox", { name: "The table starts mid-loan" }).click();
  await sheet.getByRole("button", { name: "Read the table" }).click();

  const read = sheet.getByRole("region", { name: "What was read" });

  await expect(read).toContainText(/Capital left on (Aug 5,|5 Aug) 2026 €132,720\.14/);
  await expect(read).not.toContainText("Borrowed");
  await sheet.getByRole("button", { name: "Save the schedule" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(/^Capital left on (Aug 5,|5 Aug) 2026$/)).toBeVisible();
  await expect(page.getByText("Borrowed", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText(/the lines paying instalments before (Sep 5,|5 Sept?) 2026 are not split/),
  ).toBeVisible();
});
