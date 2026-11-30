import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { encodeWindows1252 } from "@gousset/fixture";

import { importsOn } from "../src/imports";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #212, "How to verify": a current account opened that day, whose statement gives no time
// and lists a debit before the credit that funded it. A day's credits come before its debits, so
// no line shows a balance below zero, on the account's page and through the MCP door alike. The
// statement is invented, in the French style shipped with Gousset. Each test has a user of its own.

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
  const balances = lines.locator(":scope > span:last-child");

  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("PLAN TRANSFER");
  await expect(lines.nth(1)).toContainText("INSTANT TRANSFER FROM MY BANK");
  await expect(balances).toHaveText(["€30.00", "€180.00"]);
  await expect(balances.filter({ hasText: "−" })).toHaveCount(0);
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** The text of a tool's answer, and whether it is an error. */
async function callText(client: Client, name: string, args: { [key: string]: string }) {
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
