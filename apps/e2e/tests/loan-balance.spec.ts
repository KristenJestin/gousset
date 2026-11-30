import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  DatabaseCategoryStore,
  createAccount,
  noteBalance,
} from "@gousset/core";
import type { AccountStore, CategoryStore } from "@gousset/core";
import { account, category, entry, entryPart, statementLine } from "@gousset/db/schema/ledger";
import type { Client } from "@modelcontextprotocol/client";
import { and, eq, isNull } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { block, closeBlock, monthBarKey, openBlock } from "../src/review";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #285: a balance noted on a loan account kept by its balance is the debt changing, not
// income. Each test has a user of its own, with a home loan opened on 2026-01-10 at -100,000.00
// and a current account that pays its instalment, 520.00 in Housing, on 2026-02-10; the loan's
// balance is then noted at -99,710.00. The review of February, in the browser and through the
// official MCP client, says nothing was received, 520.00 was spent, and the debt went down by
// 290.00 apart. Every amount and name is invented.

const TODAY = "2026-11-30";
const FEBRUARY = "/?month=2026-02";
const LOAN = "Home loan";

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

/** The instalment, paid from a current account on 2026-02-10, an expense in Housing. */
function payInstalment(owner: string) {
  return data.asUser(owner, async (transaction) => {
    const [current] = await transaction
      .insert(account)
      .values({ userId: owner, name: "Everyday account", kind: "current", currency: "EUR" })
      .returning({ id: account.id });

    const topLevel = and(eq(category.kind, "expense"), isNull(category.parentId));

    const [housing] = await transaction
      .select({ id: category.id })
      .from(category)
      .where(and(topLevel, eq(category.name, "Housing")));

    if (current === undefined || housing === undefined) {
      throw new Error("The account or the category was not found.");
    }

    const [line] = await transaction
      .insert(statementLine)
      .values({
        userId: owner,
        accountId: current.id,
        source: "manual",
        bookedOn: "2026-02-10",
        amountMinor: -52_000,
        label: "ECH PRET 0001234",
      })
      .returning({ id: statementLine.id });

    if (line === undefined) {
      throw new Error("The line was not made.");
    }

    const [made] = await transaction
      .insert(entry)
      .values({
        userId: owner,
        kind: "expense",
        happenedOn: "2026-02-10",
        categoryId: housing.id,
        classifiedBy: "user",
      })
      .returning({ id: entry.id });

    if (made === undefined) {
      throw new Error("The entry was not made.");
    }

    await transaction.insert(entryPart).values({
      userId: owner,
      entryId: made.id,
      lineId: line.id,
      role: "payment",
      amountMinor: 52_000,
    });
  });
}

/** A user of the test's own, with the home loan and its instalment, signed in. */
async function withLoan(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const created = await run(
    createAccount(owner, {
      name: LOAN,
      choice: "loan",
      institution: "Riverside Bank",
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: -10_000_000,
      openedOn: "2026-01-10",
    }),
  );

  await payInstalment(owner);
  await page.context().addCookies([...person.cookies]);

  return { owner, accountId: created.id };
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: { readonly [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** What the month says was received, as written for screen readers: "€0". */
const received = (page: Page) =>
  block(page, "The month").locator('[data-slot="month-bar"] [data-slot="amount"] .sr-only').first();

test("the invented loan gives a review of 2026-02 with Received 0.00 EUR, Spent 520.00 EUR, and the loan's debt down 290.00 EUR", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId } = await withLoan(page, app, user, "isaure");

  await run(noteBalance(owner, accountId, "2026-02-10", -9_971_000));
  await fixDay(page, TODAY);
  await visit(page, FEBRUARY);

  const notes = block(page, "The month").locator('[data-slot="month-bar-notes"]');

  await expect(received(page)).toHaveText("€0");
  await expect(monthBarKey(page, "spent")).toContainText("€520");
  await expect(notes).toContainText(`Loans, ${LOAN}: debt down €290.00 since January 10, 2026`);

  const movements = await openBlock(page, "Movements");
  const noted = movements.getByRole("listitem").filter({ hasText: "Balance noted on Feb 10" });

  await expect(noted).toHaveCount(1);
  await expect(noted).toContainText(LOAN);
  await expect(noted).toContainText("€290");
  await closeBlock(page);
});

test("through MCP, the invented loan's noted balance is the debt going down, not received", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  await withLoan(page, app, user, "philemon");

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const noted = await callTool(client, "accounts", {
    action: "note_balance",
    name: LOAN,
    day: "2026-02-10",
    balance: "-99710.00",
  });

  expect(noted.isError, noted.text).toBe(false);
  expect(noted.text).toContain(
    `Its movement, the line Gousset made of it: +290.00 EUR, the debt of ${LOAN} (Riverside Bank) down 290.00 EUR since 2026-01-10, not income`,
  );

  const summary = await callTool(client, "month", { action: "summary", month: "2026-02" });

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).toContain("Received 0.00 EUR.");
  expect(summary.text).toContain("Spent 520.00 EUR;");
  expect(summary.text).toContain("Left -520.00 EUR.");
  expect(summary.text).toContain(
    `Not in received, spent nor left: loans kept by their balance changed in debt, beyond the transfers in and out: ${LOAN} debt down 290.00 EUR since 2026-01-10 (noted 2026-02-10).`,
  );
  expect(summary.text).toContain(
    `- 2026-02-10, balance noted, not income: ${LOAN}, debt down 290.00 EUR since 2026-01-10`,
  );
});
