import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { account, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";
import { asc, eq } from "drizzle-orm";

import { addUser } from "../src/auth";
import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #211: the automatic pairing never takes a card payment, nor a benefit account's money out
// that names neither account, for a transfer on its amount and day alone; the transfers between
// the user's own accounts stay paired. Every line is imported as the import job runs it, and read
// back through the MCP door with a real client and the real OAuth flow. Each test's user is its
// own. Every name, label and amount is invented.

const PAIRED = "paired by Gousset: never counted as spending";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** The text of the tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: { readonly [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

type Kind = "current" | "savings" | "card" | "benefit";

type NewAccount = {
  readonly name: string;
  readonly kind: Kind;
  readonly institution: string;
  readonly settlesIntoAccountId?: string;
};

/** A user of the test's own, and their MCP client. */
async function ownUser(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  mcpClientId: string,
  local: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadOnly,
    scope: "read write",
    clientId: mcpClientId,
  });

  return { owner, client };
}

/** One of the user's accounts: its id. */
async function newAccount(owner: string, values: NewAccount): Promise<string> {
  const institutionId = await data.institutionId(owner, values.institution);

  const [created] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({
        userId: owner,
        name: values.name,
        kind: values.kind,
        institutionId,
        currency: "EUR",
        settlesIntoAccountId: values.settlesIntoAccountId ?? null,
      })
      .returning({ id: account.id }),
  );

  if (created === undefined) {
    throw new Error("The account was not created.");
  }

  return created.id;
}

/** Imports these lines into the account, each with a reference of its own. */
async function importInto(
  owner: string,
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
async function lineOf(owner: string, accountId: string, amountMinor: number): Promise<string> {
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

/** `lines` `show` of a line: its text. */
async function shown(client: Client, line: string): Promise<string> {
  const answer = await callTool(client, "lines", { action: "show", line });

  expect(answer.isError, answer.text).toBe(false);

  return answer.text;
}

test("import the two invented lines above; they stay an expense and an income, not a transfer", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { owner, client } = await ownUser(page, app, user, mcpClientId, "jules.card-not-transfer");

  const meal = await newAccount(owner, {
    name: "MealCard",
    kind: "benefit",
    institution: "MealCard",
  });

  const current = await newAccount(owner, {
    name: "Current account",
    kind: "current",
    institution: "Riverside Bank",
  });

  await importInto(owner, meal, "card-not-transfer-meal", [
    { bookedOn: "2026-03-10", amountMinor: -3000, label: "GREENMARKET DRIVE" },
  ]);

  await importInto(owner, current, "card-not-transfer-current", [
    { bookedOn: "2026-03-09", amountMinor: 3000, label: "INSTANT TRANSFER FROM JANE DOE" },
  ]);

  const purchase = await lineOf(owner, meal, -3000);
  const received = await lineOf(owner, current, 3000);

  // Neither is a transfer's side: each is still offered the other, for the user to choose.
  for (const line of [purchase, received]) {
    const text = await shown(client, line);

    expect(text).not.toContain(PAIRED);
    expect(text).toContain("Maybe a transfer");
  }

  // The purchase is an expense, the card's: said apart from spent (the maintainer's decision on
  // #508, 2026-12-08). The money from Jane Doe is the month's income.
  const summary = await callTool(client, "month", { action: "summary", month: "2026-03" });

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).toContain("Received 30.00 EUR");
  expect(summary.text).toContain("Spent 0.00 EUR;");
  expect(summary.text).toContain("Also 30.00 EUR paid with MealCard: not in spent nor left");
});

test("a card payment and a third person's transfer of the same amount stay an expense and an income", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { owner, client } = await ownUser(page, app, user, mcpClientId, "maud.card-not-transfer");

  const current = await newAccount(owner, {
    name: "Current account",
    kind: "current",
    institution: "Riverside Bank",
  });

  const joint = await newAccount(owner, {
    name: "Joint account",
    kind: "current",
    institution: "Northbank",
  });

  await importInto(owner, current, "card-payment-current", [
    { bookedOn: "2026-03-10", amountMinor: -4200, label: "CB CORNER CAFE 0310" },
  ]);

  await importInto(owner, joint, "card-payment-joint", [
    { bookedOn: "2026-03-11", amountMinor: 4200, label: "SEPA TRF FROM JANE DOE" },
  ]);

  expect(await shown(client, await lineOf(owner, current, -4200))).not.toContain(PAIRED);
  expect(await shown(client, await lineOf(owner, joint, 4200))).not.toContain(PAIRED);

  const summary = await callTool(client, "month", { action: "summary", month: "2026-03" });

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).toContain("Received 42.00 EUR");
  expect(summary.text).toContain("Spent 42.00 EUR;");
});

test("a transfer between two of the user's accounts is still paired", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { owner, client } = await ownUser(page, app, user, mcpClientId, "lise.card-not-transfer");

  const current = await newAccount(owner, {
    name: "Current account",
    kind: "current",
    institution: "Riverside Bank",
  });

  const savings = await newAccount(owner, {
    name: "Savings account",
    kind: "savings",
    institution: "Riverside Bank",
  });

  await importInto(owner, current, "own-transfer-current", [
    { bookedOn: "2026-03-12", amountMinor: -25_000, label: "SEPA TRF TO MY SAVINGS" },
  ]);

  await importInto(owner, savings, "own-transfer-savings", [
    { bookedOn: "2026-03-13", amountMinor: 25_000, label: "SEPA TRF FROM MY CURRENT" },
  ]);

  expect(await shown(client, await lineOf(owner, current, -25_000))).toContain(PAIRED);
  expect(await shown(client, await lineOf(owner, savings, 25_000))).toContain(PAIRED);
});

test("money out of a benefit account is paired when its other side names the account's issuer", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { owner, client } = await ownUser(page, app, user, mcpClientId, "remi.card-not-transfer");

  const perks = await newAccount(owner, {
    name: "Works council",
    kind: "benefit",
    institution: "PerksHub",
  });

  const current = await newAccount(owner, {
    name: "Current account",
    kind: "current",
    institution: "Riverside Bank",
  });

  await importInto(owner, perks, "issuer-named-perks", [
    { bookedOn: "2026-03-18", amountMinor: -8000, label: "REFUND SPORTS CLUB 0042" },
  ]);

  await importInto(owner, current, "issuer-named-current", [
    { bookedOn: "2026-03-19", amountMinor: 8000, label: "VIR PERKSHUB REFUND 0042" },
  ]);

  expect(await shown(client, await lineOf(owner, perks, -8000))).toContain(PAIRED);
});

test("a deferred card's monthly debit, read as a card's words, is still paired with the card", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const { owner, client } = await ownUser(page, app, user, mcpClientId, "adele.card-not-transfer");

  const current = await newAccount(owner, {
    name: "Current account",
    kind: "current",
    institution: "Riverside Bank",
  });

  const card = await newAccount(owner, {
    name: "Deferred card",
    kind: "card",
    institution: "Riverside Bank",
    settlesIntoAccountId: current,
  });

  await importInto(owner, card, "deferred-card", [
    { bookedOn: "2026-02-18", amountMinor: -4500, label: "CB HILLSIDE PHARMACY" },
    { bookedOn: "2026-03-05", amountMinor: 4500, label: "PAYMENT RECEIVED THANK YOU" },
  ]);

  await importInto(owner, current, "deferred-card-current", [
    { bookedOn: "2026-03-05", amountMinor: -4500, label: "FACTURE CARTE DU 280226" },
  ]);

  const text = await shown(client, await lineOf(owner, current, -4500));

  expect(text).toContain(PAIRED);
  expect(text).toContain("PAYMENT RECEIVED THANK YOU");
});
