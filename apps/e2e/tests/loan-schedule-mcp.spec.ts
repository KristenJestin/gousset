import type { Page } from "@playwright/test";
import { DatabaseAccountStore, DatabaseCategoryStore, createAccount } from "@gousset/core";
import type { AccountStore, CategoryStore } from "@gousset/core";
import { account, category, entry, entryPart, statementLine } from "@gousset/db/schema/ledger";
import type { Client } from "@modelcontextprotocol/client";
import { and, eq, isNull } from "drizzle-orm";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #286 through the MCP door: a loan's amortization schedule splits the line that pays its
// instalment. Each test has a user of its own, with a home loan of 120,000.00 EUR and a current
// account whose line "ECH PRET 0001234" pays 640.00 on 2026-03-10, an expense the import left in
// its default category. `accounts` `schedule` gives the bank's table, three instalments of
// 640.00: on 2026-03-10, 207.00 of interest, 25.00 of insurance and 408.00 of capital. The line is
// then that instalment's: `lines` `show` says the split, `month` `summary` of March spends 232.00
// and sets 408.00 aside, and `accounts` `show` gives the loan's capital left. A table that does not
// add up is refused, naming its row. The official MCP client over the real OAuth flow, against the
// built app and a real Postgres. Every amount and name is invented.
//
// The MCP door reads today from the server's clock: every instalment of the table is past by then.

const LOAN = "Home loan";
const CURRENT = "Everyday account";
const LABEL = "ECH PRET 0001234";

/** The bank's table: what was borrowed is the first row's capital and capital left, 120,000.00. */
const SCHEDULE = [
  "date;instalment;interest;insurance;capital;capital left",
  "2026-02-10;640.00;208.00;25.00;407.00;119593.00",
  "2026-03-10;640.00;207.00;25.00;408.00;119185.00",
  "2026-04-10;640.00;206.00;25.00;409.00;118776.00",
].join("\n");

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
 * The instalment's line, paid from a current account on 2026-03-10: an expense in Housing, as the
 * import's default left it, which a schedule may split. Its handle.
 */
function payInstalment(owner: string) {
  return data.asUser(owner, async (transaction) => {
    const [current] = await transaction
      .insert(account)
      .values({ userId: owner, name: CURRENT, kind: "current", currency: "EUR" })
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
        bookedOn: "2026-03-10",
        amountMinor: -64_000,
        label: LABEL,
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
        happenedOn: "2026-03-10",
        categoryId: housing.id,
        classifiedBy: "default",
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
      amountMinor: 64_000,
    });

    return line.id;
  });
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: { readonly [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/**
 * A user of the test's own, with the home loan and the line of its instalment, connected through
 * the official MCP client allowed to write. The line's handle.
 */
async function withLoan(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  clientId: string,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  await run(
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

  const lineId = await payInstalment(owner);

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId,
  });

  return { client, lineId };
}

test("through MCP, the invented loan's schedule splits the instalment of 2026-03-10: Spent 232.00 EUR, 408.00 EUR set aside", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, lineId } = await withLoan(page, app, user, "leocadie", mcpClientId);

  const set = await callTool(client, "accounts", {
    action: "schedule",
    name: LOAN,
    schedule: SCHEDULE,
  });

  expect(set.isError, set.text).toBe(false);
  expect(set.text).toContain(
    `The schedule of ${LOAN} (Riverside Bank) is set: 3 instalment(s) read and checked`,
  );
  expect(set.text).toContain(
    `Schedule of ${LOAN} (Riverside Bank): 3 instalment(s), due from 2026-02-10 to 2026-04-10; borrowed 120,000.00 EUR.`,
  );
  expect(set.text).toContain(
    "Lines found paying an instalment, each split (its interest and insurance an expense, its capital set aside): 1.",
  );

  const line = await callTool(client, "lines", { action: "show", line: lineId });

  expect(line.isError, line.text).toBe(false);
  expect(line.text).toContain(
    `Pays the instalment of ${LOAN} (Riverside Bank) due 2026-03-10: interest 207.00 EUR, insurance 25.00 EUR (its expense), capital 408.00 EUR (the debt going down, set aside).`,
  );

  const summary = await callTool(client, "month", { action: "summary", month: "2026-03" });

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).toContain("Spent 232.00 EUR;");
  expect(summary.text).toContain(
    "Set aside 408.00 EUR (net, onto savings and investment accounts; of which capital repaid on loans: 408.00 EUR).",
  );
  expect(summary.text).toContain("Left -640.00 EUR.");

  const shown = await callTool(client, "accounts", { action: "show", name: LOAN });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toMatch(/Balance at the end of \d{4}-\d{2}-\d{2}: -118,776\.00 EUR;/);
  expect(shown.text).toMatch(/Capital left at the end of \d{4}-\d{2}-\d{2}: 118,776\.00 EUR\./);
  expect(shown.text).toContain(
    `- 2026-03-10: 640.00 EUR, interest 207.00 EUR, insurance 25.00 EUR, capital 408.00 EUR, capital left 119,185.00 EUR; paid by the line of 2026-03-10 on ${CURRENT}, "${LABEL}"; line: ${lineId}`,
  );
  expect(shown.text).toContain(
    "- 2026-02-10: 640.00 EUR, interest 208.00 EUR, insurance 25.00 EUR, capital 407.00 EUR, capital left 119,593.00 EUR; no line found",
  );
});

test("through MCP, a schedule whose capital left does not chain is refused, naming its row", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { client, lineId } = await withLoan(page, app, user, "anatole", mcpClientId);

  // The second row's capital left should be 119,185.00: the first row's less its 408.00.
  const malformed = SCHEDULE.replace("408.00;119185.00", "408.00;119000.00");

  const refused = await callTool(client, "accounts", {
    action: "schedule",
    name: LOAN,
    schedule: malformed,
  });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain(
    "Row 2 (row 1 is the first line after the header): its capital left is not the row before's less this row's capital.",
  );
  expect(refused.text).toContain('A valid call: accounts {"action":"schedule","name":"Home loan"');
  expect(refused.text.length).toBeLessThan(2000);

  // Nothing was kept: the loan has no schedule, and the line is still its whole expense.
  const shown = await callTool(client, "accounts", { action: "show", name: LOAN });

  expect(shown.text).toContain("No amortization schedule.");

  const line = await callTool(client, "lines", { action: "show", line: lineId });

  expect(line.text).not.toContain("Pays the instalment");
});
