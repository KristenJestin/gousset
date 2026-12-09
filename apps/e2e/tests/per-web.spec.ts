import { DatabaseAccountStore, createAccount } from "@gousset/core";
import type { AccountStore } from "@gousset/core";
import { statementLine } from "@gousset/db/schema/ledger";
import type { Page } from "@playwright/test";
import { Effect, Layer } from "effect";

import type { WorkerEnvironment } from "../src/app-server";
import type { TestUser } from "../src/auth";
import { addUser, expect, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #530, "How to verify", on the web: a retirement savings plan (PER) locked until the
// retirement day on the accounts page, and the deposits its employer pays, entered on the
// investments page and counted apart from the user's own. The server reads today from its own
// clock, and an operation entered starts from it: every day here is the run's today. Each test has
// a user of its own, whose first name no other test gives; axe checks each page visited. Every name
// and amount is invented (the issue's Example Corp and Northbank Retirement).

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** Today on this machine, which the app shares. */
function today(): string {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");

  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Runs the accounts' logic on the worker's database. */
const run = <A, E>(effect: Effect.Effect<A, E, AccountStore>) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(DatabaseAccountStore.pipe(Layer.provide(data.layer)))),
  );

/** A user of the test's own, signed in on `page`, with a PER retiring on 1 March 2050: its id. */
async function saver(
  setup: { readonly app: WorkerEnvironment; readonly user: TestUser; readonly page: Page },
  local: string,
): Promise<{ readonly owner: string; readonly per: string }> {
  const person = await addUser(setup.app.baseURL, setup.user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  await setup.page.context().addCookies([...person.cookies]);

  const per = await run(
    createAccount(owner, {
      institution: "Northbank Retirement",
      currency: "EUR",
      mode: "lines",
      name: "Company PER",
      choice: "per",
      openingBalanceMinor: 0,
      envelopeKeyDate: "2050-03-01",
    }),
  );

  return { owner, per: per.id };
}

/** Enters a deposit on the investments page, paid by the user or the employer. */
async function enterDeposit(page: Page, amount: string, paidBy: "Me" | "My employer") {
  await page.getByRole("button", { name: "Add an operation" }).click();

  const dialog = page.getByRole("dialog", { name: "Add an operation" });

  await dialog.getByRole("combobox", { name: "Kind" }).click();
  await page.getByRole("option", { name: "Deposit", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Paid by" }).click();
  await page.getByRole("option", { name: paidBy, exact: true }).click();
  await dialog.getByRole("textbox", { name: "Amount" }).fill(amount);
  await dialog.getByRole("button", { name: "Add the operation" }).click();
  await expect(dialog).toBeHidden();
}

/** What the headline says of the value, against what was put in. */
const why = (page: Page) =>
  page
    .getByRole("region", { name: "Company PER", exact: true })
    .locator('[data-slot="investment-why"]');

test("1. Create a PER account with a retirement day: the accounts page shows it locked until that day, with no cap", async ({
  app,
  user,
  page,
}) => {
  const { per } = await saver({ app, user, page }, "per-web-locked");

  await visit(page, "/accounts");

  const row = page.getByRole("link", { name: /Company PER/ });

  await expect(row).toContainText("PER");
  await expect(row).toContainText("Locked until Mar 1, 2050");

  // Its page: no cap, its money locked until the retirement day.
  await visit(page, `/accounts/${per}`);

  const envelope = page.locator('[data-slot="account-envelope"]');

  await expect(envelope).toContainText("No cap");
  await expect(envelope).toContainText("Locked until Mar 1, 2050");
  await expect(envelope).toContainText("Locked until your retirement day");
});

test("2. An employer deposit of 126.00 with no transfer: the account shows 0.00 of the user's own and 126.00 from the employer", async ({
  app,
  user,
  page,
}) => {
  await saver({ app, user, page }, "per-web-employer");
  await visit(page, "/investments");
  await enterDeposit(page, "126.00", "My employer");

  await expect(why(page)).toHaveText(
    "Exactly the €0.00 you put in and the €126.00 your employer paid in",
  );

  const listed = page.getByRole("region", { name: "Operations of Company PER" });

  await expect(listed.getByRole("listitem").first()).toContainText("paid by your employer");
});

test("3. A deposit of 100.00 paired with a transfer from the current account: the user's own 100.00 and the employer's 126.00, each apart", async ({
  app,
  user,
  page,
}) => {
  const { owner } = await saver({ app, user, page }, "per-web-both");

  const current = await run(
    createAccount(owner, {
      institution: "Riverside Bank",
      currency: "EUR",
      mode: "lines",
      name: "Everyday account",
      choice: "current",
      openingBalanceMinor: 0,
    }),
  );

  await data.asUser(owner, (transaction) =>
    transaction.insert(statementLine).values({
      userId: owner,
      accountId: current.id,
      source: "manual",
      bookedOn: today(),
      amountMinor: -10_000,
      label: "SEPA TRF TO COMPANY PER",
    }),
  );

  await visit(page, "/investments");
  await enterDeposit(page, "126.00", "My employer");
  await enterDeposit(page, "100.00", "Me");

  // Worth its cash, 226.00: the gain is nothing against both.
  await expect(why(page)).toHaveText(
    "Exactly the €100.00 you put in and the €126.00 your employer paid in",
  );

  const listed = page.getByRole("region", { name: "Operations of Company PER" });

  await expect(
    listed.getByRole("listitem").filter({ hasText: "between your accounts" }),
  ).toHaveCount(1);
  await expect(
    listed.getByRole("listitem").filter({ hasText: "paid by your employer" }),
  ).toHaveCount(1);
});
