import type { Locator, Page } from "@playwright/test";
import { DatabaseAccountStore, DatabaseCategoryStore, createAccount } from "@gousset/core";
import type { AccountStore, CategoryStore } from "@gousset/core";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import {
  addUser,
  expect,
  expectAccessible,
  fixDay,
  personOfItsOwn,
  test,
  visit,
} from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #295 in the browser: a subject bought with several loans, here a flat with a home loan and
// a zero-rate loan beside it. Its page gives what is owed across both loans and what the user owns
// in it, each account once; its sheet chooses several loans and leaves them out of the linked
// accounts. Each test has a user of its own. Every name and amount is invented.

const TODAY = "2026-11-30";
const HOME_LOAN = "Home loan";
const ZERO_RATE_LOAN = "Zero-rate loan";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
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
 * A user of the test's own, signed in on the fixed day, with the two loans of the flat kept by
 * their balance (-98,000.00 and -12,000.00 EUR) and an everyday account.
 */
async function withLoans(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const loan = (name: string, openingBalanceMinor: number) =>
    run(
      createAccount(owner, {
        name,
        choice: "loan",
        institution: "Riverside Bank",
        currency: "EUR",
        mode: "balance",
        openingBalanceMinor,
        openedOn: "2026-01-10",
      }),
    );

  await loan(HOME_LOAN, -9_800_000);
  await loan(ZERO_RATE_LOAN, -1_200_000);
  await run(
    createAccount(owner, {
      name: "Everyday account",
      choice: "current",
      institution: "Riverside Bank",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 0,
      openedOn: "2026-01-10",
    }),
  );
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, "/subjects");
  await expect(page.locator("button[data-hydrated]").first()).toBeAttached();
}

const newSheet = (page: Page) => page.getByRole("dialog", { name: "New subject" });

/** The sheet's choice of loans, under "Has a value". */
const loansField = (sheet: Locator) => sheet.locator('[data-slot="subject-loans"]');

/** The sheet's linked accounts. */
const accountsField = (sheet: Locator) => sheet.locator('[data-slot="subject-accounts"]');

/** Opens the new subject's sheet, named "Flat", worth 150,000 EUR. */
async function newFlat(page: Page) {
  await page.getByRole("button", { name: "New", exact: true }).click();

  const sheet = newSheet(page);

  await sheet.getByRole("textbox", { name: "Name" }).fill("Flat");
  await sheet.getByRole("checkbox", { name: "Has a value" }).click();
  await sheet.getByRole("textbox", { name: "Estimated value" }).fill("150000");

  return sheet;
}

test("the invented flat with both loans shows owed 110,000.00 EUR and owned 40,000.00 EUR; Home loan appears once", async ({
  page,
  app,
  user,
}) => {
  await withLoans(page, app, user, "subject-loans-figures");

  const sheet = await newFlat(page);

  await loansField(sheet).getByRole("checkbox", { name: HOME_LOAN, exact: true }).click();
  await loansField(sheet).getByRole("checkbox", { name: ZERO_RATE_LOAN, exact: true }).click();
  await accountsField(sheet).getByRole("checkbox", { name: "Everyday account" }).click();
  await sheet.getByRole("button", { name: "Create the subject" }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('[data-slot="subject-heading"]')).toContainText("Flat");

  const figures = page.getByRole("region", { name: "Figures" });

  await expect(figures.locator('[data-slot="subject-value"]')).toContainText("€150,000");
  await expect(figures.locator('[data-slot="subject-owed"]')).toContainText("€110,000");
  await expect(figures.locator('[data-slot="subject-owned"]')).toContainText("€40,000");

  // Each account once: the loans first, then the other linked accounts.
  const accounts = page.getByRole("region", { name: "Linked accounts" });

  await expect(accounts.getByText(HOME_LOAN, { exact: true })).toHaveCount(1);
  await expect(accounts.getByText(ZERO_RATE_LOAN, { exact: true })).toHaveCount(1);
  await expect(accounts.getByText("Everyday account", { exact: true })).toHaveCount(1);
  await expect(page.getByText(HOME_LOAN, { exact: true })).toHaveCount(1);
  await expectAccessible(page);
});

test("in the form, choosing Home loan and Zero-rate loan as loans leaves both out of the linked accounts list", async ({
  page,
  app,
  user,
}) => {
  await withLoans(page, app, user, "subject-loans-form");

  const sheet = await newFlat(page);
  const linked = accountsField(sheet);

  // Before any loan is chosen, every account may be linked.
  await expect(linked.getByRole("checkbox", { name: HOME_LOAN, exact: true })).toBeVisible();
  await loansField(sheet).getByRole("checkbox", { name: HOME_LOAN, exact: true }).click();
  await loansField(sheet).getByRole("checkbox", { name: ZERO_RATE_LOAN, exact: true }).click();

  await expect(linked.getByRole("checkbox", { name: HOME_LOAN, exact: true })).toHaveCount(0);
  await expect(linked.getByRole("checkbox", { name: ZERO_RATE_LOAN, exact: true })).toHaveCount(0);
  await expect(linked.getByRole("checkbox", { name: "Everyday account" })).toBeVisible();

  // A loan taken back is offered among the linked accounts again.
  await loansField(sheet).getByRole("checkbox", { name: ZERO_RATE_LOAN, exact: true }).click();
  await expect(linked.getByRole("checkbox", { name: ZERO_RATE_LOAN, exact: true })).toBeVisible();
  await expect(linked.getByRole("checkbox", { name: HOME_LOAN, exact: true })).toHaveCount(0);
});
