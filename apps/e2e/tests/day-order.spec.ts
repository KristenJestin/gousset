import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { statementLine } from "@gousset/db/schema/ledger";
import { encodeWindows1252 } from "@gousset/fixture";
import { Schema } from "effect";

import { importsOn } from "../src/imports";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #212, "How to verify": a current account opened that day, whose statement gives no time
// and lists a debit before the credit that funded it. A day's credits come before its debits, so
// no line shows a balance below zero, on the account's page and through the MCP door alike. The
// statement is invented, in the French style Gousset shipped until 0.6, which its library keeps:
// the user takes it first (#258). And a day split between two
// pages, on the account's page and through MCP's `accounts` `show` and `lines` `search`: no line
// skipped nor repeated, each balance right. Each test has a user of its own.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

const FILE_NAME = "current-2026-03.csv";

/** The debit first, then the credit that funded it, both on 12 March, with no time. */
const statement = encodeWindows1252(
  [
    "Relevé de compte",
    "Compte courant",
    "Période du 01/03/2026 au 31/03/2026",
    "Date;Date de valeur;Libellé;Débit;Crédit",
    '12/03/2026;12/03/2026;"PLAN TRANSFER";150,00;',
    '12/03/2026;12/03/2026;"INSTANT TRANSFER FROM MY BANK";;180,00',
    "",
  ].join("\r\n"),
);

test("import the invented CSV; no line shows a negative balance after it", async ({
  page,
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("octavie.day-order"));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Current account");

  await imports.withProfiles((profiles) => profiles.take(owner, "fr-debit-credit"));

  const done = await imports.importFile(owner, accountId, {
    fileName: FILE_NAME,
    bytes: statement,
  });

  expect(done.status).toBe("done");

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, "2026-03-31");
  await visit(page, `/accounts/${accountId}`);

  // Newest first: the debit last counted, after the credit that funded it.
  const lines = page.locator('[data-slot="account-lines"] li');
  const balances = lines.locator(":scope > div > span:last-child");

  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("PLAN TRANSFER");
  await expect(lines.nth(1)).toContainText("INSTANT TRANSFER FROM MY BANK");
  await expect(balances).toHaveText(["€30.00", "€180.00"]);
  await expect(balances.filter({ hasText: "−" })).toHaveCount(0);
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string | number | boolean };

/** The text of a tool's answer, and whether it is an error. */
async function callText(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

test("import the invented CSV through the MCP door; no line shows a negative balance after it", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  // An upload waits for the app's import job.
  test.setTimeout(60_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("gaspard.day-order-mcp"));
  const owner = await data.ownerOf(person.email);

  await imports.createAccount(owner, "Current account");
  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const taken = await callText(session.client, "imports", {
    action: "take_profile",
    profile: "fr-debit-credit",
  });

  expect(taken.isError, taken.text).toBe(false);

  const upload = await callText(session.client, "imports", {
    action: "upload",
    file_name: FILE_NAME,
    content_base64: Buffer.from(statement).toString("base64"),
    account: "Current account",
  });

  expect(upload.isError, upload.text).toBe(false);
  expect(upload.text).toContain("2 lines read: 2 added");

  const shown = await callText(session.client, "accounts", {
    action: "show",
    name: "Current account",
  });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(
    [
      "- 2026-03-12: -150.00 EUR, balance 30.00 EUR, PLAN TRANSFER",
      "- 2026-03-12: 180.00 EUR, balance 180.00 EUR, INSTANT TRANSFER FROM MY BANK",
    ].join("\n"),
  );
  expect(shown.text).not.toContain("balance -");

  // The operations give the day's lines in the same order: the debit first, newest first.
  const found = await callText(session.client, "lines", { action: "search" });

  expect(found.isError, found.text).toBe(false);
  expect(found.text.indexOf("PLAN TRANSFER")).toBeGreaterThan(0);
  expect(found.text.indexOf("PLAN TRANSFER")).toBeLessThan(
    found.text.indexOf("INSTANT TRANSFER FROM MY BANK"),
  );
});

/**
 * Saved in this order: on 12 March, three debits each before a credit, then one credit a day for
 * the 46 days after it. Newest first, the account's first page of 50 ends inside 12 March, among
 * its credits.
 */
const SPLIT_LINES = [
  ...[1, 2, 3].flatMap((index) => [
    { bookedOn: "2026-03-12", amountMinor: -500, label: `E2E DEBIT ${index}` },
    { bookedOn: "2026-03-12", amountMinor: 1000, label: `E2E CREDIT ${index}` },
  ]),
  ...Array.from({ length: 46 }, (_, index) => ({
    bookedOn: new Date(Date.UTC(2026, 2, 13 + index)).toISOString().slice(0, 10),
    amountMinor: 100,
    label: `E2E LATER ${index + 1}`,
  })),
];

/** Newest first, each with the balance after it: 12 March's credits counted before its debits. */
const SPLIT_SHOWN = (() => {
  const oldestFirst = [
    ...SPLIT_LINES.filter((line) => line.amountMinor >= 0 && line.bookedOn === "2026-03-12"),
    ...SPLIT_LINES.filter((line) => line.amountMinor < 0),
    ...SPLIT_LINES.filter((line) => line.bookedOn !== "2026-03-12"),
  ];

  let balance = 0;

  const shown = oldestFirst.map((line) => {
    balance += line.amountMinor;

    return { label: line.label, afterMinor: balance };
  });

  return shown.toReversed();
})();

const decimal = (minor: number) => (minor / 100).toFixed(2);

/** A current account of the owner's, holding `SPLIT_LINES`. */
async function splitDayAccount(owner: string, name: string): Promise<string> {
  const accountId = await imports.createAccount(owner, name);

  const rows = SPLIT_LINES.map((line) => ({
    ...line,
    userId: owner,
    accountId,
    source: "manual" as const,
  }));

  await data.asUser(owner, (transaction) => transaction.insert(statementLine).values(rows));

  return accountId;
}

test("a day split between two pages of the account's lines: each line once, its balance right", async ({
  page,
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("philippine.day-split"));
  const owner = await data.ownerOf(person.email);
  const accountId = await splitDayAccount(owner, "Split day account");

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, "2026-04-30");
  await visit(page, `/accounts/${accountId}`);

  const lines = page.locator('[data-slot="account-lines"] li');

  await expect(lines).toHaveCount(50);
  await page.getByRole("button", { name: "Show older lines" }).click();
  await expect(lines).toHaveCount(SPLIT_LINES.length);
  await expect(lines.locator(":scope > div > span:nth-child(2)")).toHaveText(
    SPLIT_SHOWN.map((line) => line.label),
  );
  await expect(lines.locator(":scope > div > span:last-child")).toHaveText(
    SPLIT_SHOWN.map((line) => `€${decimal(line.afterMinor)}`),
  );
});

const Written = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Number, Schema.Boolean]),
);

/** The next call a result writes after `before` (`accounts {…}`), read back; undefined on the last. */
function nextCall(text: string, before: string): Arguments | undefined {
  const at = text.indexOf(before);

  if (at === -1) {
    return undefined;
  }

  const json = text.slice(at + before.length).split("\n")[0] ?? "";

  return Schema.decodeUnknownSync(Written)(JSON.parse(json));
}

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

test("a day split between two pages through the MCP door: each line once, its balance right", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("anatole.day-split-mcp"));
  const owner = await data.ownerOf(person.email);

  await splitDayAccount(owner, "Split day account");
  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadOnly,
    scope: "read write",
    clientId: mcpClientId,
  });

  // Four lines a page: 12 March's six are split between two pages.
  const shown: Array<string> = [];
  let next: Arguments | undefined = { action: "show", name: "Split day account", lines: 4 };

  while (next !== undefined) {
    const { text, isError } = await callText(session.client, "accounts", next);

    expect(isError, text).toBe(false);

    const rows = [...text.matchAll(/^- \S+: \S+ EUR, balance (\S+) EUR, (.+)$/gm)];

    shown.push(...rows.map(([, after, label]) => `${label ?? ""} ${after ?? ""}`));
    next = nextCall(text, "Older lines remain. Read them with: accounts ");

    expect(shown.length).toBeLessThanOrEqual(SPLIT_LINES.length);
  }

  expect(shown).toEqual(SPLIT_SHOWN.map((line) => `${line.label} ${decimal(line.afterMinor)}`));

  const found: Array<string> = [];

  let search: Arguments | undefined = {
    action: "search",
    account: "Split day account",
    limit: 4,
  };

  while (search !== undefined) {
    const { text, isError } = await callText(session.client, "lines", search);

    expect(isError, text).toBe(false);

    const rows = [...text.matchAll(/: \S+ EUR, "([^"]+)"/g)];

    found.push(...rows.map(([, label]) => label ?? ""));
    search = nextCall(text, "More lines remain. Read them with: lines ");

    expect(found.length).toBeLessThanOrEqual(SPLIT_LINES.length);
  }

  expect(found).toEqual(SPLIT_SHOWN.map((line) => line.label));
});
