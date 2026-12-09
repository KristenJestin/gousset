import type { Client } from "@modelcontextprotocol/client";
import { exampleStatement, writeStatement } from "@gousset/fixture";
import type { Statement } from "@gousset/fixture";

import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #264, "How to verify": a statement reaches the period its file declares, not its last line.
// A savings account with no movement since spring is exported in November: its OFX declares the
// whole year, its last line is a deposit of April. The review of the month before the import counts
// the account imported, on the web and through the MCP door. Every name and amount is invented.

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** The quiet savings account's statement, from `from` to `to`, with one deposit on `depositOn`. */
function savings(from: string, to: string, depositOn: string): Statement {
  return {
    ...exampleStatement,
    from,
    to,
    openingBalanceMinor: 120_000,
    lines: [
      {
        bookedOn: depositOn,
        amountMinor: 50_000,
        label: "VIR SEPA EPARGNE EXEMPLE",
        reference: `SAVE${depositOn.replaceAll("-", "")}01`,
      },
    ],
  };
}

test("import the invented savings OFX; the review of the month before the import does not flag the account", async ({
  page,
  app,
  user,
}) => {
  const person = await addUser(app.baseURL, user, personOfItsOwn("solange"));
  const owner = await data.ownerOf(person.email);
  const imports = importsOn(data);
  const accountId = await imports.createAccount(owner, "Savings book");
  const statement = savings("2025-11-01", "2026-11-20", "2026-04-02");
  const summary = await imports.importFile(owner, accountId, statementFile("ofx", statement));

  // The period its file declares, past its last line.
  expect(summary).toMatchObject({
    status: "done",
    linesAdded: 1,
    periodFrom: "2025-11-01",
    periodTo: "2026-11-20",
  });

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, "2026-11-20");
  await visit(page, "/?month=2026-10");

  await expect(page.getByRole("heading", { level: 1, name: "Monthly review" })).toBeVisible();
  // The status line (#508): imported, so nothing behind, no fill.
  const status = page.locator('[data-slot="review-status"]');

  await expect(status).toContainText("1 of 1 account imported to Oct 31");
  await expect(status.locator('[data-slot="warn-mark"]')).toHaveCount(0);
  await expect(status).not.toContainText("Savings book");
});

/** The month `offset` months from the current one, `YYYY-MM`, as the server's clock reads it. */
function monthFromNow(offset: number): string {
  const now = new Date();

  return new Date(Date.UTC(now.getFullYear(), now.getMonth() + offset, 1))
    .toISOString()
    .slice(0, 7);
}

/** The text of a tool's answer, and whether it is an error. */
async function callText(client: Client, name: string, args: { [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

// The MCP door reads today from the server's clock (a client sends no cookie): the statement ends on
// the first day of the current month, its deposit seven months before.
test("through the MCP door, the savings OFX imported reaches its declared end, and last month counts it imported", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  test.setTimeout(90_000);

  const person = await addUser(app.baseURL, user, personOfItsOwn("sacha"));

  await importsOn(data).createAccount(await data.ownerOf(person.email), "Savings book");
  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: (consent) => consent.getByRole("button", { name: "Allow read and write" }).click(),
    scope: "read write",
    clientId: mcpClientId,
  });

  const from = `${monthFromNow(-12)}-01`;
  const to = `${monthFromNow(0)}-01`;
  const file = writeStatement("ofx", savings(from, to, `${monthFromNow(-7)}-02`));

  const uploaded = await callText(session.client, "imports", {
    action: "upload",
    file_name: "savings.ofx",
    content: file.contents,
    account: "Savings book",
  });

  expect(uploaded.isError, uploaded.text).toBe(false);
  expect(uploaded.text).toContain(`Imported savings.ofx into Savings book, ${from} to ${to}.`);

  const lastMonth = monthFromNow(-1);
  const lastDay = new Date(Date.parse(`${to}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  const summary = await callText(session.client, "month", {
    action: "summary",
    month: lastMonth,
  });

  expect(summary.isError, summary.text).toBe(false);
  expect(summary.text).toContain(
    `Imported: 1 of 1 account(s) have statements reaching ${lastDay}.`,
  );
  expect(summary.text).not.toContain("its statements reach");
});
