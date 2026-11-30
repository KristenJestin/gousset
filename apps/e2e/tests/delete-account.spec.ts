import { DatabaseCategoryStore, createCategory } from "@gousset/core";
import { account, rule } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { onPhone, sheetAtRest } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { addUser, expect, fixDay, fullMotion, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #287 in the browser: an account that holds nothing is deleted from its page, after a
// confirmation that names it; one that holds anything is refused with what it holds. The MCP
// scenarios are delete-account-mcp.spec.ts. Tove is this file's own user; `fullyParallel` runs the
// tests in any order, so each one makes its own accounts, named uniquely. Every name is invented.

const TODAY = "2026-11-15";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;
let tove: TestUser;
let owner = "";

test.beforeAll(async ({ app, user }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
  tove = await addUser(app.baseURL, user, personOfItsOwn("tove"));
  owner = await data.ownerOf(tove.email);
});

test.afterAll(async () => {
  await data.close();
});

/** A name no other test gives. */
const unique = (name: string) => `${name} ${crypto.randomUUID().slice(0, 6)}`;

/** The page, signed in as Tove, on the fixed day. */
async function asTove(page: Page, path: string) {
  await page.context().addCookies([...tove.cookies]);
  await fixDay(page, TODAY);
  await visit(page, path);
}

/** A savings account of Tove's, kept by its balance, opened at 0.00 EUR with nothing on it. */
async function emptySavings(name: string): Promise<string> {
  const [created] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({ userId: owner, name, kind: "savings", mode: "balance", currency: "EUR" })
      .returning({ id: account.id }),
  );

  if (created === undefined) {
    throw new Error("The insert returned no row.");
  }

  return created.id;
}

/** Whether the account is still Tove's. */
async function stillThere(accountId: string): Promise<boolean> {
  const rows = await data.asUser(owner, (transaction) =>
    transaction.select({ id: account.id }).from(account).where(eq(account.id, accountId)),
  );

  return rows.length > 0;
}

/** The accounts page's link to an account, open or closed, by its name. */
const accountLink = (page: Page, name: string) =>
  page.getByRole("link", { name: new RegExp(`^${name}( |$)`) });

test("the invented empty account is deleted and gone from the list", async ({ page }) => {
  const name = unique("Youth savings");
  const accountId = await emptySavings(name);

  await asTove(page, `/accounts/${accountId}`);
  await page.getByRole("button", { name: "Delete", exact: true }).click();

  // The confirmation names the account, and says it is gone for good.
  const question = page.getByRole("alertdialog", { name: `Delete ${name}?` });

  await expect(question).toBeVisible();
  await expect(question).toContainText("deleted for good");
  await sheetAtRest(question);
  await question.getByRole("button", { name: "Delete the account" }).click();
  await expect(question).toBeHidden();

  // Back on the accounts page, where it is listed nowhere, open or closed.
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(page.getByRole("heading", { name: "Accounts", level: 1 })).toBeVisible();
  await expect(accountLink(page, name)).toHaveCount(0);
  expect(await stillThere(accountId)).toBe(false);
});

test("an account with one imported line is refused with its count", async ({ page }) => {
  const name = unique("Imported current");
  const accountId = await imports.createAccount(owner, name);

  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: [
        {
          bookedOn: "2026-10-12",
          amountMinor: -2450,
          label: "CB E2E KEPT LINE",
          reference: "E2EKEPT287",
        },
      ],
    }),
  );

  await asTove(page, `/accounts/${accountId}`);
  await page.getByRole("button", { name: "Delete", exact: true }).click();

  // No confirmation: the page says what the account holds, and that closing keeps its history.
  const refusal = page.getByRole("alert").filter({ hasText: "cannot be deleted" });

  await expect(refusal).toContainText(name);
  await expect(refusal).toContainText(/\b1 line\b/);
  await expect(refusal).toContainText(/\b1 import\b/);
  await expect(refusal).toContainText("Close it");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await stillThere(accountId)).toBe(true);

  await visit(page, "/accounts");
  await expect(accountLink(page, name)).toBeVisible();
});

test("the deletion's question grows in 200 ms, and not under reduced motion; cancelled, it keeps the account", async ({
  page,
}) => {
  const name = unique("Kept savings");
  const accountId = await emptySavings(name);

  await fullMotion(page);
  await asTove(page, `/accounts/${accountId}`);
  await page.getByRole("button", { name: "Delete", exact: true }).click();

  const question = page.getByRole("alertdialog", { name: `Delete ${name}?` });

  // As every question of the app: it grows in 200 ms, rises in 300 ms on a phone.
  await expect(question).toHaveCSS("transition-duration", onPhone(page) ? "0.3s" : "0.2s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(question).toHaveCSS("transition-duration", "0s");
  await sheetAtRest(question);
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  expect(await stillThere(accountId)).toBe(true);
});

test("a rule that names the deleted account is listed in its confirmation, then turned off", async ({
  page,
}) => {
  const name = unique("Mistaken savings");
  const accountId = await emptySavings(name);

  const fund = await Effect.runPromise(
    createCategory(owner, { kind: "income", name: unique("E2E Youth fund") }).pipe(
      Effect.provide(DatabaseCategoryStore.pipe(Layer.provide(data.layer))),
    ),
  );

  const [named] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(rule)
      .values({
        userId: owner,
        createdFrom: "user",
        setCategoryId: fund.id,
        conditions: {
          kind: "group",
          combinator: "and",
          children: [{ kind: "rule", field: "account", operator: "eq", value: accountId }],
        },
      })
      .returning({ id: rule.id }),
  );

  if (named === undefined) {
    throw new Error("The insert returned no row.");
  }

  await asTove(page, `/accounts/${accountId}`);
  await page.getByRole("button", { name: "Delete", exact: true }).click();

  const question = page.getByRole("alertdialog", { name: `Delete ${name}?` });

  await expect(question).toContainText(fund.name);
  await expect(question).toContainText("turned off");
  await sheetAtRest(question);
  await question.getByRole("button", { name: "Delete the account" }).click();
  await expect(page).toHaveURL(/\/accounts$/);

  const [after] = await data.asUser(owner, (transaction) =>
    transaction.select({ enabled: rule.enabled }).from(rule).where(eq(rule.id, named.id)),
  );

  // Kept, never pointing at nothing while on: off, on the rules page still.
  expect(after?.enabled).toBe(false);
});
