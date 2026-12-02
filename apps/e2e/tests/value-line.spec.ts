import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  DatabaseCategoryStore,
  createAccount,
  noteBalance,
} from "@gousset/core";
import type { AccountStore, CategoryStore } from "@gousset/core";
import { account, category, statementLine } from "@gousset/db/schema/ledger";
import type { Client } from "@modelcontextprotocol/client";
import { and, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #411: a noted balance's movement on an investment account (or a loan) reads as a change
// in value on the operations page, in a line's detail and through MCP: no category, and its amount
// neither in the income's colour nor an expense's. Each test has a user of its own, with a PEA at
// Northbank kept by its balance, 500.00 EUR on it, whose balance is noted at 541.20 EUR on
// 2026-10-30: a movement of +41.20 EUR that the account's category, set before the issue, would
// have filed as "Investment income". Every amount and name is invented.

const TODAY = "2026-11-30";
const PEA = "Northbank PEA";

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
 * A user of the test's own, signed in, with the PEA, a current account that took an income, and the
 * PEA's balance noted. The PEA's category is set the way an account made before #411 holds it.
 */
async function withNotedPea(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const pea = await run(
    createAccount(owner, {
      name: PEA,
      choice: "pea",
      institution: "Northbank",
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: 50_000,
      openedOn: "2026-03-02",
    }),
  );

  const current = await run(
    createAccount(owner, {
      name: "Everyday account",
      choice: "current",
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 0,
      openedOn: "2026-03-02",
    }),
  );

  await data.asUser(owner, async (transaction) => {
    const [income] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(and(eq(category.kind, "income"), eq(category.name, "Interest")));

    if (income === undefined) {
      throw new Error("The default set has no Interest income category.");
    }

    await transaction
      .update(account)
      .set({ balanceCategoryId: income.id })
      .where(eq(account.id, pea.id));

    await transaction.insert(statementLine).values({
      userId: owner,
      accountId: current.id,
      source: "manual",
      bookedOn: "2026-10-28",
      amountMinor: 245_000,
      label: "TRANSFER SALARY OCTOBER",
    });
  });

  await run(noteBalance(owner, pea.id, "2026-10-30", 54_120));
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return owner;
}

const list = (page: Page) => page.getByRole("list", { name: "Operations" });

const row = (page: Page, label: string) =>
  list(page).getByRole("listitem").filter({ hasText: label });

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: { readonly [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

test("a noted balance's movement on a PEA shows on the lines page as a change in value, with no category, not in the income colour", async ({
  page,
  app,
  user,
}) => {
  await withNotedPea(page, app, user, "gaspard");
  await visit(page, "/operations");

  const value = row(page, "Balance movement");

  await expect(value).toHaveCount(1);
  await expect(value.locator('[data-slot="value-change"]')).toHaveText("Change in value");
  await expect(value).toContainText(PEA);
  await expect(value.locator('[data-slot="amount"]')).toHaveText("+€41.20");
  await expect(value.locator('[data-slot="amount"]')).toHaveAttribute("data-tone", "value");

  // The account's category, set before, no longer applies: none shown, icon or name.
  await expect(value).not.toContainText("Interest");
  await expect(value.locator('[data-slot="operation-category-icon"]')).toHaveCount(0);

  // An income of a current account keeps the income's colour, and its category.
  const income = row(page, "TRANSFER SALARY OCTOBER");

  await expect(income.locator('[data-slot="amount"]')).toHaveAttribute("data-tone", "in");
  await expect(income.locator('[data-slot="value-change"]')).toHaveCount(0);
});

test("a change in value's detail says so and offers no category", async ({ page, app, user }) => {
  await withNotedPea(page, app, user, "hippolyte");
  await visit(page, "/operations");
  await row(page, "Balance movement").getByRole("button").click();

  const sheet = page.getByRole("dialog", { name: "Balance movement" });

  await expect(sheet.locator('[data-slot="line-value-change"]')).toContainText("Change in value");
  await expect(sheet.locator('[data-slot="line-category"]')).toHaveCount(0);
  await expect(sheet).not.toContainText("Interest");
  await expect(page.locator('[data-slot="amount"][data-tone="value"]').first()).toBeVisible();
});

test("through MCP, lines says change in value with no category, and accounts refuses a category for the PEA", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  await withNotedPea(page, app, user, "isaure");

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const found = await callTool(client, "lines", { action: "search", account: PEA });

  expect(found.isError, found.text).toBe(false);
  expect(found.text).toContain(
    "(movement of the noted balance), change in value, neither income nor expense",
  );

  expect(found.text).not.toContain("Interest");

  const handle = /line: ([\da-f-]{36})/.exec(found.text)?.[1] ?? "";
  const shown = await callTool(client, "lines", { action: "show", line: handle });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("Change in value:");
  expect(shown.text).not.toContain("Category:");

  const refused = await callTool(client, "accounts", {
    action: "edit",
    name: PEA,
    category: "Interest",
  });

  expect(refused.isError, refused.text).toBe(true);
  expect(refused.text).toContain("change in value");

  const cleared = await callTool(client, "accounts", { action: "edit", name: PEA, category: "" });

  expect(cleared.isError, cleared.text).toBe(false);
});
