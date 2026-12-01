import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  DatabaseCategoryStore,
  Today,
  createCategory,
  editAccount,
  expensesLayer,
  lineExpensesOf,
} from "@gousset/core";
import type { AccountStore, CategoryStore, Expenses } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { account, entry, entryPart, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import type { Client } from "@modelcontextprotocol/client";
import { asc, eq, inArray } from "drizzle-orm";
import { Effect, Layer } from "effect";

import { addUser } from "../src/auth";
import { detailAtRest, lineDetail } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { connectMcp, expect, fixDay, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #215, "How to verify", as the maintainer adapted it: a benefit card whose issuer the bank
// names by a brand of it, MealPass for Voucherly, a name the account takes in its form or through
// `accounts edit`. On the ticket's day the card's two purchases sum up to its daily cap and the
// file gives no time: which one the issuer topped up is not known, so nothing is matched, and the
// user links the 52.10 to the 16.20 by hand, an expense of 68.30 EUR. A day of one purchase at the
// cap is matched by the alias alone. Each test has a user of its own; statements are imported as the
// import job runs them, through `@gousset/core`. Every issuer, amount and label is invented.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;
let owner = "";

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** Every line of these tests is booked before this day, which the logic reads as today. */
const TODAY = "2026-11-30";

/** The bank line of the ticket: the issuer named by its brand alone. */
const REST_LABEL = "CARD 05/03 MEALPASS CARD PARIS";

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
  aliases: Array<string> = [],
): Promise<string> {
  const institutionId = await data.institutionId(
    owner,
    kind === "benefit" ? "Voucherly" : "Riverside Bank",
  );

  const [created] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({
        userId: owner,
        name,
        kind,
        institutionId,
        currency: "EUR",
        topUpCapMinor: kind === "benefit" ? 2000 : null,
        issuerAliases: aliases,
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
 * The ticket's card, "MealCard" by its issuer "Voucherly", capped at 20.00 EUR a day: on 4 March,
 * the bakery's 3.80 in the morning, then Greenmarket's 16.20 in the evening, which reaches the cap;
 * the file lists them so and gives no time. And the bank line of 5 March that names the issuer by
 * its brand alone: 52.10.
 */
async function ticketLines() {
  const card = await newAccount("MealCard", "benefit");
  const current = await newAccount("Everyday account", "current");

  await importInto(card, "mealcard", [
    { bookedOn: "2026-03-01", amountMinor: 10_000, label: "VOUCHERLY CREDIT" },
    { bookedOn: "2026-03-04", amountMinor: -380, label: "BAKERY" },
    { bookedOn: "2026-03-04", amountMinor: -1620, label: "GREENMARKET" },
  ]);

  await importInto(current, "everyday", [
    { bookedOn: "2026-03-05", amountMinor: -5210, label: REST_LABEL },
  ]);

  return {
    card,
    bakery: await lineOf(card, -380),
    greenmarket: await lineOf(card, -1620),
    rest: await lineOf(current, -5210),
  };
}

type TicketLines = Awaited<ReturnType<typeof ticketLines>>;

/** Nothing matched: each of the three lines is an expense of its own. */
async function expectNoneMatched(lines: TicketLines) {
  expect(await oneExpense(lines.greenmarket, lines.rest)).toBe(false);
  expect(await oneExpense(lines.bakery, lines.rest)).toBe(false);
}

/** The rest joined Greenmarket's purchase, which costs 68.30 EUR; the bakery's is its own. */
async function expectLinked(lines: TicketLines) {
  expect(await oneExpense(lines.greenmarket, lines.rest)).toBe(true);
  expect(await oneExpense(lines.bakery, lines.rest)).toBe(false);

  const read = await run(lineExpensesOf(owner, lines.rest));

  expect(read.expenses).toHaveLength(1);
  expect(read.expenses[0]?.net).toEqual({ minor: 6830, currency: "EUR" });
  expect(new Set(read.expenses[0]?.payments.map((part) => part.lineId))).toEqual(
    new Set([lines.greenmarket, lines.rest]),
  );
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
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, {
    name: "Noa Example",
    email: `noa.top-up-aliases.worker${app.slot}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-noa-password-${app.slot}`,
  });

  owner = await data.ownerOf(person.email);

  const lines = await ticketLines();

  // The bank line names MealPass, not Voucherly: no candidate yet.
  await expectNoneMatched(lines);

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
  await visit(page, `/accounts/${lines.card}`);

  // Exact: a line's own buttons may hold "edit" in their names.
  await page.getByRole("button", { name: "Edit", exact: true }).click();

  const form = page.getByRole("dialog", { name: "Edit the account" });

  await form.getByRole("textbox", { name: "Other names of the issuer" }).fill("MealPass");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toBeHidden();

  // A candidate now, but the day's two purchases reach the cap together, with no time: which one
  // the issuer topped up is the user's to say.
  await expectNoneMatched(lines);

  await visit(page, "/operations?q=mealpass");
  // Once hydrated, the list places its rows itself, from script: the browser runs the page.
  await expect(page.locator('[data-slot="operation-row"][style*="top"]').first()).toBeAttached();

  await page
    .getByRole("list", { name: "Operations" })
    .getByRole("listitem")
    .filter({ hasText: REST_LABEL })
    .getByRole("button")
    .click();

  const detail = lineDetail(page, REST_LABEL);

  await expect(detail).toBeVisible();
  await detailAtRest(detail);
  await detail.getByRole("button", { name: "Link to an expense" }).click();

  const dialog = page.getByRole("dialog", { name: "Link to an expense" });

  await dialog.getByRole("searchbox", { name: "Search a line" }).fill("greenmarket");
  await dialog.getByRole("radio").first().check();
  await dialog.getByRole("button", { name: "Link", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const linked = detail.getByRole("region", { name: "One expense, counted once" });

  await expect(linked.locator('[data-slot="expense-net"]')).toContainText("€68.30");
  await expectLinked(lines);
});

test("with the alias MealPass set through accounts edit, lines link gives the expense of 68.30 EUR", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const person = await addUser(app.baseURL, user, {
    name: "Ari Example",
    email: `ari.top-up-aliases.worker${app.slot}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-ari-password-${app.slot}`,
  });

  owner = await data.ownerOf(person.email);

  const lines = await ticketLines();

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
    name: "MealCard",
    issuer_aliases: ["MealPass"],
  });

  expect(edited.isError, edited.text).toBe(false);
  expect(edited.text).toContain('Its issuer also goes by: "MealPass".');
  await expectNoneMatched(lines);

  const linked = await callTool(client, "lines", {
    action: "link",
    line: lines.rest,
    into: lines.greenmarket,
  });

  expect(linked.isError, linked.text).toBe(false);
  await expectLinked(lines);

  const shown = await callTool(client, "lines", { action: "show", line: lines.rest });

  expect(shown.text).toContain("counted once at its net cost of 68.30 EUR.");
  expect(shown.text).toContain("- paid 16.20 EUR on 2026-03-04");
  expect(shown.text).toContain("- paid 52.10 EUR on 2026-03-05");
  expect(shown.text).not.toContain("BAKERY");
});

test("a day of one purchase at the cap is matched by the issuer's alias alone", async ({
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, {
    name: "Eli Example",
    email: `eli.top-up-aliases.worker${app.slot}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-eli-password-${app.slot}`,
  });

  owner = await data.ownerOf(person.email);

  const card = await newAccount("MealCard", "benefit", ["MealPass"]);
  const current = await newAccount("Everyday account", "current");

  await importInto(card, "mealcard", [
    { bookedOn: "2026-03-01", amountMinor: 10_000, label: "VOUCHERLY CREDIT" },
    { bookedOn: "2026-03-04", amountMinor: -2000, label: "GREENMARKET" },
  ]);

  await importInto(current, "everyday", [
    { bookedOn: "2026-03-05", amountMinor: -4830, label: REST_LABEL },
  ]);

  const purchase = await lineOf(card, -2000);
  const rest = await lineOf(current, -4830);

  expect(await oneExpense(purchase, rest)).toBe(true);

  const read = await run(lineExpensesOf(owner, rest));

  expect(read.expenses[0]?.net).toEqual({ minor: 6830, currency: "EUR" });
});

/** The category of the line's one entry. */
async function categoryOf(lineId: string) {
  const [part] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ categoryId: entry.categoryId })
      .from(entryPart)
      .innerJoin(entry, eq(entry.id, entryPart.entryId))
      .where(eq(entryPart.lineId, lineId)),
  );

  return part?.categoryId;
}

test("a card kept by its balance files in its category the top-up named by its issuer's alias", async ({
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, {
    name: "Rui Example",
    email: `rui.top-up-aliases.worker${app.slot}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-rui-password-${app.slot}`,
  });

  owner = await data.ownerOf(person.email);

  const meals = (await run(createCategory(owner, { kind: "expense", name: "Voucherly meals" }))).id;

  const voucherly = await data.institutionId(owner, "Voucherly");

  const [card] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({
        userId: owner,
        name: "MealCard",
        kind: "benefit",
        institutionId: voucherly,
        currency: "EUR",
        mode: "balance",
        balanceCategoryId: meals,
        issuerAliases: ["MealPass"],
      })
      .returning({ id: account.id }),
  );

  const current = await newAccount("Everyday account", "current");

  await importInto(current, "everyday", [
    { bookedOn: "2026-03-05", amountMinor: -5210, label: REST_LABEL },
  ]);

  const rest = await lineOf(current, -5210);

  expect(await categoryOf(rest)).toBe(meals);

  // The alias taken away, the card no longer names it: back to the fallback.
  await run(
    editAccount(owner, card?.id ?? "", {
      name: "MealCard",
      choice: "benefit",
      institution: "Voucherly",
      currency: "EUR",
      mode: "balance",
      openingBalanceMinor: 0,
      issuerAliases: [],
    }),
  );

  expect(await categoryOf(rest)).not.toBe(meals);
});
