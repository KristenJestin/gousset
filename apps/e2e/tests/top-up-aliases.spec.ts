import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  DatabaseCategoryStore,
  Today,
  expensesLayer,
  lineExpensesOf,
} from "@gousset/core";
import type { AccountStore, CategoryStore, Expenses } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { account, entryPart, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import type { Client } from "@modelcontextprotocol/client";
import { asc, eq, inArray } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { addUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { connectMcp, expect, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #215, "How to verify": a benefit card whose issuer the bank names by a brand of it. Its
// top-up is matched once the account takes that other name, set in the account's form and through
// `accounts edit`, on accounts of a user of this file's own. The card's two lines of the day sum up
// to its daily cap; the file lists the morning's first and gives no time. Statements are imported as
// the import job runs them, through `@gousset/core`. Every issuer, amount and label is invented.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;
let owner = "";
let person: Awaited<ReturnType<typeof addUser>>;

test.beforeAll(async ({ app, user }) => {
  person = await addUser(app.baseURL, user, {
    name: "Noa Example",
    email: `noa.top-up-aliases.worker${app.slot}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-noa-password-${app.slot}`,
  });

  data = openUserData(app.database);
  imports = importsOn(data);
  owner = await data.ownerOf(person.email);
});

test.afterAll(async () => {
  await data.close();
});

/** Every line of these tests is booked before this day, which the logic reads as today. */
const TODAY = "2026-11-30";

type Services = Expenses | CategoryStore | AccountStore | UserData;

const run = <A, E>(effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(expensesLayer, DatabaseCategoryStore, DatabaseAccountStore, data.layer).pipe(
          Layer.provide(data.layer),
        ),
      ),
      Effect.provideService(Today, { day: Effect.succeed(TODAY) }),
    ),
  );

async function newAccount(
  name: string,
  kind: "current" | "benefit",
  institution: string,
): Promise<string> {
  const [created] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({
        userId: owner,
        name,
        kind,
        institution,
        currency: "EUR",
        topUpCapMinor: kind === "benefit" ? 2000 : null,
      })
      .returning({ id: account.id }),
  );

  if (created === undefined) {
    throw new Error("The account was not created.");
  }

  return created.id;
}

/** Imports these lines into the account, in this order, each with a reference of its own. */
async function importInto(
  accountId: string,
  name: string,
  lines: ReadonlyArray<Omit<StatementLine, "reference">>,
) {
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

/** The account's line of this amount. */
async function lineOf(accountId: string, amountMinor: number): Promise<string> {
  const lines = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id, amountMinor: statementLine.amountMinor })
      .from(statementLine)
      .where(eq(statementLine.accountId, accountId))
      .orderBy(asc(statementLine.bookedOn), asc(statementLine.id)),
  );

  const found = lines.find((line) => line.amountMinor === amountMinor);

  if (found === undefined) {
    throw new Error(`No line of ${String(amountMinor)} on the account.`);
  }

  return found.id;
}

/** Whether the two lines are one expense. */
async function oneExpense(first: string, second: string): Promise<boolean> {
  const parts = await data.asUser(owner, (transaction) =>
    transaction
      .select({ entryId: entryPart.entryId })
      .from(entryPart)
      .where(inArray(entryPart.lineId, [first, second])),
  );

  return parts.length === 2 && new Set(parts.map((part) => part.entryId)).size === 1;
}

/**
 * The ticket's card, "MealCard" by its issuer "Voucherly", capped at 20.00 EUR a day: on `day`, the
 * bakery's 3.80 in the morning, then Greenmarket's 16.20 in the evening, which reaches the cap. And
 * the bank line of `bankDay` that names the issuer by its brand, MealPass, alone: 52.10.
 */
async function ticketLines(name: string, day: string, bankDay: string, label: string) {
  const card = await newAccount(name, "benefit", "Voucherly");
  const current = await newAccount(`${name} current`, "current", "Riverside Bank");

  await importInto(card, `${name}-card`, [
    { bookedOn: "2026-03-01", amountMinor: 10_000, label: "VOUCHERLY CREDIT" },
    { bookedOn: day, amountMinor: -380, label: "BAKERY" },
    { bookedOn: day, amountMinor: -1620, label: "GREENMARKET" },
  ]);

  await importInto(current, `${name}-current`, [{ bookedOn: bankDay, amountMinor: -5210, label }]);

  const lines = {
    card,
    bakery: await lineOf(card, -380),
    greenmarket: await lineOf(card, -1620),
    rest: await lineOf(current, -5210),
  };

  // The bank line names MealPass, not Voucherly: nothing is matched yet.
  expect(await oneExpense(lines.greenmarket, lines.rest)).toBe(false);
  expect(await oneExpense(lines.bakery, lines.rest)).toBe(false);

  return lines;
}

/** The rest joins Greenmarket's purchase, which costs 68.30 EUR; the bakery's stays its own. */
async function expectMatched(lines: Awaited<ReturnType<typeof ticketLines>>) {
  expect(await oneExpense(lines.greenmarket, lines.rest)).toBe(true);
  expect(await oneExpense(lines.bakery, lines.rest)).toBe(false);

  const read = await run(lineExpensesOf(owner, lines.rest));

  expect(read.expenses).toHaveLength(1);
  expect(read.expenses[0]?.net).toEqual({ minor: 6830, currency: "EUR" });
  expect(read.expenses[0]?.payments.map((part) => part.lineId)).toEqual([
    lines.greenmarket,
    lines.rest,
  ]);
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

async function callTool(
  client: Client,
  name: string,
  args: { readonly [key: string]: string | ReadonlyArray<string> },
) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

test("with the alias MealPass the 52.10 joins the 16.20 and the expense costs 68.30 EUR", async ({
  page,
}) => {
  const lines = await ticketLines(
    "MealCard",
    "2026-03-04",
    "2026-03-05",
    "CARD 05/03 MEALPASS CARD PARIS",
  );

  await page.context().addCookies([...person.cookies]);
  await visit(page, `/accounts/${lines.card}`);

  // Exact: a line's own buttons may hold "edit" in their names.
  await page.getByRole("button", { name: "Edit", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Edit the account" });

  await dialog.getByRole("textbox", { name: "Other names of the issuer" }).fill("MealPass");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();

  await expectMatched(lines);
});

test("with the alias MealPass set through accounts edit, lines show the expense at 68.30 EUR", async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const lines = await ticketLines(
    "Lunch card",
    "2026-04-08",
    "2026-04-09",
    "CARD 09/04 MEALPASS CARD PARIS",
  );

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const edited = await callTool(client, "accounts", {
    action: "edit",
    name: "Lunch card",
    issuer_aliases: ["MealPass"],
  });

  expect(edited.isError, edited.text).toBe(false);
  expect(edited.text).toContain('Its issuer also goes by: "MealPass".');

  await expectMatched(lines);

  const shown = await callTool(client, "lines", { action: "show", line: lines.rest });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("counted once at its net cost of 68.30 EUR.");
  expect(shown.text).toContain("- paid 16.20 EUR on 2026-04-08");
  expect(shown.text).toContain("- paid 52.10 EUR on 2026-04-09");
  expect(shown.text).not.toContain("BAKERY");
});
