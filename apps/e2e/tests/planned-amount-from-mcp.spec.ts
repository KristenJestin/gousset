import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { exampleStatement } from "@gousset/fixture";
import type { Statement, StatementLine } from "@gousset/fixture";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #449 through the MCP door: a planned payment's new amount from a day, its past occurrences
// kept. Each test has a user of its own and a current account; the lines come from a statement of
// early 2026 imported as the import job runs it; the planned payment is declared and changed with
// `planned`. The official MCP client over the real OAuth flow, against the built app and a real
// Postgres. Every amount, label and name is invented.
//
// The MCP door and the import read today from the server's clock: every day of early 2026 has
// passed by then, so an occurrence no line paid is late.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const CURRENT = "Everyday account";
const NETCO = "Internet - Netco";
const SPAN = { from: "2026-01-01", to: "2026-04-30" } as const;

/** Netco's bills: 24.99 on the 5th of January, February and March, then 29.99 on the 6th of April. */
const NETCO_LINES: ReadonlyArray<Omit<StatementLine, "reference">> = [
  { bookedOn: "2026-01-05", amountMinor: -2499, label: "PRLV NETCO BOX 0126" },
  { bookedOn: "2026-02-05", amountMinor: -2499, label: "PRLV NETCO BOX 0226" },
  { bookedOn: "2026-03-05", amountMinor: -2499, label: "PRLV NETCO BOX 0326" },
  { bookedOn: "2026-04-06", amountMinor: -2999, label: "PRLV NETCO BOX 0426" },
];

type Arguments = { readonly [key: string]: string | number };

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/**
 * A user of the test's own, with Netco's four bills imported on their current account and "Internet
 * - Netco" declared at 24.99 exact, monthly on the 5th from 2026-01-05, with what `declared` adds;
 * their MCP client.
 */
async function netcoOf(
  page: Page,
  app: { readonly baseURL: string },
  user: TestUser,
  local: string,
  clientId: string,
  declared: Arguments = {},
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const currentId = await imports.createAccount(owner, CURRENT);

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId,
  });

  const statement: Statement = {
    ...exampleStatement,
    from: "2026-01-01",
    to: "2026-04-30",
    lines: NETCO_LINES.map((line, index) => ({ ...line, reference: `NETCO2026${index + 1}` })),
  };

  const done = await imports.importFile(
    owner,
    currentId,
    statementFile("ofx", statement, "netco-2026.ofx"),
  );

  expect(done.status).toBe("done");

  const created = await callTool(client, "planned", {
    action: "create",
    name: NETCO,
    account: CURRENT,
    kind: "expense",
    amount: "24.99",
    rhythm: "monthly",
    starts_on: "2026-01-05",
    label: "NETCO",
    ...declared,
  });

  expect(created.isError, created.text).toBe(false);

  return client;
}

/** Each occurrence of January to April 2026 as `show` writes it: its day and state, then its line. */
async function netcoStates(client: Client) {
  const shown = await callTool(client, "planned", { action: "show", name: NETCO, ...SPAN });

  expect(shown.isError, shown.text).toBe(false);

  return shown.text
    .split("\n")
    .filter((line) => /^- 2026-0[1-4]-0\d/.test(line))
    .map((line) => line.replace(/ \(line: \S+\)$/, ""));
}

const PAID_AT_OLD = [
  '- 2026-01-05: paid, by 24.99 EUR on 2026-01-05, "PRLV NETCO BOX 0126"',
  '- 2026-02-05: paid, by 24.99 EUR on 2026-02-05, "PRLV NETCO BOX 0226"',
  '- 2026-03-05: paid, by 24.99 EUR on 2026-03-05, "PRLV NETCO BOX 0326"',
];

const APRIL_PAID_AT_NEW = '- 2026-04-05: paid, by 29.99 EUR on 2026-04-06, "PRLV NETCO BOX 0426"';

test('E2E: "Internet - Netco" at 24.99 with three paid occurrences, then 29.99 from the fourth: the three stay paid, the fourth matches a debit of 29.99', async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const client = await netcoOf(page, app, user, "planned-amount-from", mcpClientId);

  // Before the change: the three bills of 24.99 pay, April's 29.99 is no exact 24.99.
  expect(await netcoStates(client)).toEqual([
    ...PAID_AT_OLD,
    "- 2026-04-05: late (its window passed with no line)",
  ]);

  const edited = await callTool(client, "planned", {
    action: "edit",
    name: NETCO,
    amount: "29.99",
    amount_from: "2026-04-05",
  });

  expect(edited.isError, edited.text).toBe(false);
  expect(edited.text).toContain(
    "Amounts: 24.99 EUR exact from 2026-01-05, 29.99 EUR exact from 2026-04-05.",
  );

  expect(await netcoStates(client)).toEqual([...PAID_AT_OLD, APRIL_PAID_AT_NEW]);
});

test("E2E: an edit of the amount without a day drops the old matches, as today", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const client = await netcoOf(page, app, user, "planned-amount-whole", mcpClientId);

  expect(await netcoStates(client)).toHaveLength(4);

  const edited = await callTool(client, "planned", {
    action: "edit",
    name: NETCO,
    amount: "29.99",
  });

  expect(edited.isError, edited.text).toBe(false);
  expect(edited.text).not.toContain("Amounts:");

  expect(await netcoStates(client)).toEqual([
    "- 2026-01-05: late (its window passed with no line)",
    "- 2026-02-05: late (its window passed with no line)",
    "- 2026-03-05: late (its window passed with no line)",
    APRIL_PAID_AT_NEW,
  ]);
});

test("a day an occurrence is due, moved past its own day, is read as that occurrence: April's takes the new amount", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  // Moved after a weekend or a holiday: 5 April 2026 is Easter Sunday, the 6th a holiday in France
  // (the default country), so April's is due on the 7th.
  const client = await netcoOf(page, app, user, "planned-amount-due-day", mcpClientId, {
    shift: "after",
  });

  const edited = await callTool(client, "planned", {
    action: "edit",
    name: NETCO,
    amount: "29.99",
    amount_from: "2026-04-07",
  });

  expect(edited.isError, edited.text).toBe(false);
  expect(edited.text).toContain(
    "Amounts: 24.99 EUR exact from 2026-01-05, 29.99 EUR exact from 2026-04-05.",
  );

  expect(await netcoStates(client)).toEqual([
    ...PAID_AT_OLD,
    '- 2026-04-07 (its own day 2026-04-05): paid, by 29.99 EUR on 2026-04-06, "PRLV NETCO BOX 0426"',
  ]);
});

test("amount_from without amount nor approx is refused, saying what to send, and nothing changes", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const client = await netcoOf(page, app, user, "planned-amount-from-alone", mcpClientId);

  const refused = await callTool(client, "planned", {
    action: "edit",
    name: NETCO,
    amount_from: "2026-04-05",
  });

  expect(refused.isError, refused.text).toBe(true);
  expect(refused.text).toContain("Send the new amount (or approx) with it");
  expect(refused.text).toContain(
    'planned {"action":"edit","name":"Internet - Netco","amount":"9.99","amount_from":"2026-04-05"}',
  );

  expect(await netcoStates(client)).toEqual([
    ...PAID_AT_OLD,
    "- 2026-04-05: late (its window passed with no line)",
  ]);
});

test("an edit without a day on a payment with earlier amounts corrects the latest one only: the history is kept", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const client = await netcoOf(page, app, user, "planned-amount-correction", mcpClientId);

  const changed = await callTool(client, "planned", {
    action: "edit",
    name: NETCO,
    amount: "29.99",
    amount_from: "2026-04-05",
  });

  expect(changed.isError, changed.text).toBe(false);

  const corrected = await callTool(client, "planned", {
    action: "edit",
    name: NETCO,
    amount: "31.00",
  });

  expect(corrected.isError, corrected.text).toBe(false);
  expect(corrected.text).toContain(
    "Amounts: 24.99 EUR exact from 2026-01-05, 31.00 EUR exact from 2026-04-05.",
  );

  // April's 29.99 no longer fits; the three paid at the earlier amount stay.
  expect(await netcoStates(client)).toEqual([
    ...PAID_AT_OLD,
    "- 2026-04-05: late (its window passed with no line)",
  ]);
});
