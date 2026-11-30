import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  DatabaseCategoryStore,
  createAccount,
  noteBalance,
} from "@gousset/core";
import type { AccountStore, CategoryStore } from "@gousset/core";
import type { Client } from "@modelcontextprotocol/client";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { block, closeBlock, openBlock, seedReviewMonths } from "../src/review";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #270: a balance noted on an investment account kept by its balance is a change in value,
// not income. Each test has a user of its own, with a securities account opened on 2026-03-02 with
// 1,000.00 on it, whose balance is noted at 1,064.20 on 2026-11-25. The review of November, in the
// browser and through the official MCP client, says nothing was received and the value rose by
// 64.20 apart. Every amount and name is invented.

const TODAY = "2026-11-30";
const NOVEMBER = "/?month=2026-11";
const ACCOUNT = "Securities account";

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

/** A user of the test's own, with the securities account kept by its balance, signed in. */
async function withSecurities(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const created = await run(
    createAccount(owner, {
      name: ACCOUNT,
      choice: "securities",
      institution: "Riverside Bank",
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: 100_000,
      openedOn: "2026-03-02",
    }),
  );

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

test("the review of a month with a noted investment balance receives nothing and shows the value change apart", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId } = await withSecurities(page, app, user, "honorine");

  await run(noteBalance(owner, accountId, "2026-11-25", 106_420));
  await fixDay(page, TODAY);
  await visit(page, NOVEMBER);

  const notes = block(page, "The month").locator('[data-slot="month-bar-notes"]');

  await expect(received(page)).toHaveText("€0");
  await expect(notes).toContainText(
    `Investments, ${ACCOUNT}: +€64.20 in value since March 2, 2026`,
  );

  const movements = await openBlock(page, "Movements");
  const noted = movements.getByRole("listitem").filter({ hasText: "Value noted on Nov 25" });

  await expect(noted).toHaveCount(1);
  await expect(noted).toContainText(ACCOUNT);
  await expect(noted).toContainText("€64");
  await closeBlock(page);
});

test("through MCP, a noted investment balance is a change in value, not received", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  await withSecurities(page, app, user, "leandre");

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const noted = await callTool(client, "accounts", {
    action: "note_balance",
    name: ACCOUNT,
    day: "2026-11-25",
    balance: "1064.20",
  });

  expect(noted.isError, noted.text).toBe(false);
  expect(noted.text).toContain(
    `Its movement, the line Gousset made of it: +64.20 EUR, a change in value of ${ACCOUNT} (Riverside Bank) since 2026-03-02, not income`,
  );

  const summary = await callTool(client, "month", { action: "summary", month: "2026-11" });

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).toContain("Received 0.00 EUR.");
  expect(summary.text).toContain("Left 0.00 EUR.");
  expect(summary.text).toContain(
    `Not in received, spent nor left: investment accounts kept by their balance changed in value, beyond the transfers in and out: ${ACCOUNT} +64.20 EUR since 2026-03-02 (noted 2026-11-25).`,
  );
  expect(summary.text).toContain(
    `- 2026-11-25, value noted, not income: ${ACCOUNT}, +64.20 EUR in value since 2026-03-02`,
  );
});

/** Noted at the end of each month from May to October: +10, +10, −5, +15, +10, then −20. */
const MONTH_ENDS = [
  { day: "2026-05-31", minor: 101_000 },
  { day: "2026-06-30", minor: 102_000 },
  { day: "2026-07-31", minor: 101_500 },
  { day: "2026-08-31", minor: 103_000 },
  { day: "2026-09-30", minor: 104_000 },
  { day: "2026-10-31", minor: 102_000 },
];

// The review's case: balances noted since May, statements since September. The months before
// September hold changes in value alone, no data of the user's to average or compare with.
test("balances noted before the user's data neither average nor count as spending", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const { owner, accountId } = await withSecurities(page, app, user, "ombeline");

  await seedReviewMonths(data, owner);

  for (const noted of MONTH_ENDS) {
    await run(noteBalance(owner, accountId, noted.day, noted.minor));
  }

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const november = await callTool(client, "month", { action: "summary", month: "2026-11" });

  expect(november.isError, november.text).toBe(false);
  expect(november.text).toContain("averages over 2 month(s) of 2026-05 to 2026-10");

  const september = await callTool(client, "month", { action: "summary", month: "2026-09" });

  expect(september.text).toContain("no previous month: 2026-08 is before the user's data");

  // October's fall of 20.00 is no spending, in the month nor in its categories' benchmarks.
  const october = await callTool(client, "month", { action: "summary", month: "2026-10" });

  expect(october.text).toContain("Spent 155.00 EUR;");
  expect(october.text).toContain(`${ACCOUNT} -20.00 EUR since 2026-09-30 (noted 2026-10-31)`);

  const benchmarks = await callTool(client, "month", { action: "benchmarks", month: "2026-10" });

  expect(benchmarks.isError, benchmarks.text).toBe(false);
  expect(benchmarks.text).toContain("- Other: spent 15.00 EUR;");
});
