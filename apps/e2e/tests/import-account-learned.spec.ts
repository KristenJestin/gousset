import { writeFile } from "node:fs/promises";

import type { Client } from "@modelcontextprotocol/client";
import type { Page, TestInfo } from "@playwright/test";
import { account, statementImport } from "@gousset/db/schema/ledger";
import { exampleStatement, writeStatement } from "@gousset/fixture";
import { eq } from "drizzle-orm";

import { addUser } from "../src/auth";
import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { animationsDone, connectMcp, expect, openDetails, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";
import { importedFile } from "../src/import-screen";

// Issue #458: an account learns the IBAN or the number of a file the user gave it, so that the next
// file naming it goes to it with no question; its page and MCP's `accounts` show them and clear
// them. Each test has a user of its own, so that no other test's accounts meet these files.

const EVERYDAY = "Everyday account";
const SAVINGS = "Savings";
const DOLLARS = "Dollar account";
const NUMBER = "12345678901";
const { iban } = exampleStatement.account;

/** The example statement's month, moved to `month` of 2026, its account numbered `NUMBER`. */
function statementOf(
  format: "ofx" | "camt053",
  month: "08" | "09" | "10",
  currency: "EUR" | "USD" = "EUR",
) {
  return writeStatement(format, {
    ...exampleStatement,
    account: { ...exampleStatement.account, number: NUMBER, currency },
    from: `2026-${month}-01`,
    to: `2026-${month}-28`,
    lines: exampleStatement.lines.map((line) => ({
      ...line,
      bookedOn: line.bookedOn.replace("2026-10-", `2026-${month}-`),
      reference: `${line.reference}-${month}`,
    })),
  });
}

type App = { baseURL: string; database: string; slot: number };

/** A user with an everyday account and a savings one, neither recognised by anything yet. */
async function holder(
  app: App,
  admin: TestUser,
  testInfo: TestInfo,
  name: string,
  savingsIban: string | null = null,
) {
  const person = await addUser(app.baseURL, admin, {
    name: "Robin Example",
    email: `robin.${name}.worker${app.slot}.${testInfo.repeatEachIndex}@example.com`,
    password: `e2e-robin-password-${app.slot}`,
  });

  const data = openUserData(app.database);

  try {
    const owner = await data.ownerOf(person.email);

    const [everyday] = await data.asUser(owner, (transaction) =>
      transaction
        .insert(account)
        .values([
          { userId: owner, name: EVERYDAY, kind: "current", currency: "EUR" },
          { userId: owner, name: SAVINGS, kind: "savings", currency: "EUR", iban: savingsIban },
        ])
        .returning({ id: account.id }),
    );

    return { person, everydayId: everyday?.id ?? "" };
  } finally {
    await data.close();
  }
}

/** Drops the statement on the import screen, as a file of the test's own; its name. */
async function drop(page: Page, testInfo: TestInfo, statement: ReturnType<typeof statementOf>) {
  const path = testInfo.outputPath(statement.fileName);

  await writeFile(path, statement.contents);
  await page.locator('[data-slot="file-drop-input"]').setInputFiles(path);

  return statement.fileName;
}

const question = (page: Page, file: string) =>
  page.getByRole("combobox", { name: `Account of ${file}` });

/** Answers the account of a waiting file, and waits for its line among those imported. */
async function pick(page: Page, file: string, into = EVERYDAY) {
  await question(page, file).click();
  await page.getByRole("option", { name: into }).click();
  await page.getByRole("button", { name: "Import into this account" }).click();
  await expect(importedFile(page, file)).toBeVisible({ timeout: 30_000 });
}

test("an invented OFX file with ACCTID 12345678901 waits, the user picks Everyday account, and a second file with that ACCTID imports into it with no question", async ({
  app,
  user,
  page,
}, testInfo) => {
  test.setTimeout(120_000);

  const { person, everydayId } = await holder(app, user, testInfo, "learns-number");

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/import");

  const first = await drop(page, testInfo, statementOf("ofx", "08"));

  await expect(question(page, first)).toBeVisible({ timeout: 30_000 });
  await pick(page, first);

  const second = await drop(page, testInfo, statementOf("ofx", "09"));

  await expect(importedFile(page, second)).toBeVisible({ timeout: 30_000 });
  await expect(question(page, second)).toHaveCount(0);
  await expect(page.locator('[data-slot="import-done"]').filter({ hasText: EVERYDAY })).toHaveCount(
    2,
  );

  // The account's page shows what it is recognised by, and forgets it: the next file asks again.
  await visit(page, `/accounts/${everydayId}`);
  // In its details, folded at the bottom of its page (#509).
  await openDetails(page);
  await expect(page.getByText(NUMBER, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Forget the account number" }).click();
  await expect(page.getByText(NUMBER, { exact: true })).toHaveCount(0);

  await visit(page, "/import");

  const third = await drop(page, testInfo, statementOf("ofx", "10"));

  await expect(question(page, third)).toBeVisible({ timeout: 30_000 });
  await animationsDone(page);
});

test("a CAMT.053 file waits, the user picks Everyday account, and a second file with that IBAN imports into it with no question", async ({
  app,
  user,
  page,
}, testInfo) => {
  test.setTimeout(90_000);

  const { person, everydayId } = await holder(app, user, testInfo, "learns-iban");

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/import");

  const first = await drop(page, testInfo, statementOf("camt053", "08"));

  await expect(question(page, first)).toBeVisible({ timeout: 30_000 });
  await pick(page, first);

  const second = await drop(page, testInfo, statementOf("camt053", "09"));

  await expect(importedFile(page, second)).toBeVisible({ timeout: 30_000 });
  await expect(question(page, second)).toHaveCount(0);
  await expect(page.locator('[data-slot="import-done"]').filter({ hasText: EVERYDAY })).toHaveCount(
    2,
  );

  // The account's page shows it, and forgets it: the next file asks again.
  const shown = page.getByText(iban.replaceAll(/(.{4})(?=.)/g, "$1 "), { exact: true });

  await visit(page, `/accounts/${everydayId}`);
  await openDetails(page);
  await expect(shown).toBeVisible();
  await page.getByRole("button", { name: "Forget the IBAN" }).click();
  await expect(shown).toHaveCount(0);

  await visit(page, "/import");

  const third = await drop(page, testInfo, statementOf("camt053", "10"));

  await expect(question(page, third)).toBeVisible({ timeout: 30_000 });
  await animationsDone(page);
});

test("an account named for a file whose IBAN another account has keeps none, and the summary says so", async ({
  app,
  user,
  page,
}, testInfo) => {
  test.setTimeout(90_000);

  const { person } = await holder(app, user, testInfo, "iban-held-screen");

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/import");

  const file = await drop(page, testInfo, statementOf("camt053", "08"));

  await expect(question(page, file)).toBeVisible({ timeout: 30_000 });

  // While the file waits, the savings account gets its IBAN.
  const data = openUserData(app.database);

  try {
    const owner = await data.ownerOf(person.email);

    await data.asUser(owner, (transaction) =>
      transaction.update(account).set({ iban }).where(eq(account.name, SAVINGS)),
    );
  } finally {
    await data.close();
  }

  await pick(page, file);
  await expect(importedFile(page, file)).toContainText(
    `${EVERYDAY} did not keep this file's IBAN: ${SAVINGS} has it`,
  );
  await animationsDone(page);
});

// Issue #461: some banks keep several currencies under one IBAN.
test("of the two invented statements under one IBAN, the USD one waits for its account instead of failing", async ({
  app,
  user,
  page,
}, testInfo) => {
  test.setTimeout(90_000);

  const { person } = await holder(app, user, testInfo, "other-currency");
  const data = openUserData(app.database);

  try {
    const owner = await data.ownerOf(person.email);

    await data.asUser(owner, (transaction) =>
      transaction
        .insert(account)
        .values({ userId: owner, name: DOLLARS, kind: "current", currency: "USD" }),
    );
  } finally {
    await data.close();
  }

  await page.context().addCookies([...person.cookies]);
  await visit(page, "/import");

  const euros = await drop(page, testInfo, statementOf("camt053", "08"));

  await expect(question(page, euros)).toBeVisible({ timeout: 30_000 });
  await pick(page, euros);

  // Everyday account has the IBAN now, in euros: the file in dollars is not taken for it.
  const dollars = await drop(page, testInfo, statementOf("camt053", "09", "USD"));

  await expect(question(page, dollars)).toBeVisible({ timeout: 30_000 });
  await pick(page, dollars, DOLLARS);
  await expect(importedFile(page, dollars)).toContainText(
    `${DOLLARS} did not keep this file's IBAN: ${EVERYDAY} has it`,
  );
  await animationsDone(page);
});

test("an account a file is recognised as learns nothing, on a second attempt either", async ({
  app,
  user,
}, testInfo) => {
  const { person, everydayId } = await holder(app, user, testInfo, "recognised");
  const data = openUserData(app.database);

  try {
    const imports = importsOn(data);
    const owner = await data.ownerOf(person.email);

    const everyday = () =>
      data.asUser(owner, (transaction) =>
        transaction
          .select({ iban: account.iban, number: account.number })
          .from(account)
          .where(eq(account.id, everydayId)),
      );

    // An OFX `ACCTID` shaped as an IBAN, which the account has as its number alone: recognised by
    // it, an account that learned would take the IBAN too.
    await data.asUser(owner, (transaction) =>
      transaction.update(account).set({ number: iban }).where(eq(account.id, everydayId)),
    );

    const imported = await imports.importFile(
      owner,
      null,
      statementFile("ofx", {
        ...exampleStatement,
        account: { ...exampleStatement.account, number: iban },
      }),
    );

    expect(imported).toMatchObject({ status: "done", account: { id: everydayId } });
    expect(await everyday()).toEqual([{ iban: null, number: iban }]);

    // An attempt that stopped before its end leaves the account it recognised on the import: the
    // next one finds it there, and still learns nothing.
    await data.asUser(owner, (transaction) =>
      transaction
        .update(statementImport)
        .set({ status: "saving" })
        .where(eq(statementImport.id, imported.id)),
    );
    await imports.run(owner, imported.id);

    expect(await imports.show(owner, imported.id)).toMatchObject({ status: "done" });
    expect(await everyday()).toEqual([{ iban: null, number: iban }]);
  } finally {
    await data.close();
  }
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** The text of a tool's answer, and whether it is an error. */
async function callText(client: Client, name: string, args: { [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const upload = (client: Client, statement: ReturnType<typeof statementOf>, into?: string) =>
  callText(client, "imports", {
    action: "upload",
    file_name: statement.fileName,
    content: statement.contents,
    ...(into === undefined ? undefined : { account: into }),
  });

test("MCP upload with account learns the number, accounts show gives it, edit with an empty number clears it, and the next file waits again", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}, testInfo) => {
  test.setTimeout(120_000);

  const { person } = await holder(app, user, testInfo, "learns-mcp");

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const show = () => callText(client, "accounts", { action: "show", name: EVERYDAY });
  const first = await upload(client, statementOf("ofx", "08"), EVERYDAY);

  expect(first.text).toContain(`into ${EVERYDAY}`);
  expect((await show()).text).toContain(
    `Recognised in imported files by: account number ${NUMBER}.`,
  );

  // The next file naming it needs no account.
  const second = await upload(client, statementOf("ofx", "09"));

  expect(second.text).toContain(`into ${EVERYDAY}`);

  const cleared = await callText(client, "accounts", {
    action: "edit",
    name: EVERYDAY,
    number: "",
  });

  expect(cleared.isError, cleared.text).toBe(false);
  expect((await show()).text).not.toContain("Recognised in imported files by");

  const third = await upload(client, statementOf("ofx", "10"));

  expect(third.text).toContain("waits for its account");
});

test("a file whose IBAN another account has is imported where it was sent, which keeps none and says so", async ({
  app,
  user,
  page,
  baseURL,
  mcpClientId,
}, testInfo) => {
  test.setTimeout(90_000);

  const { person } = await holder(app, user, testInfo, "iban-held", iban);

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const answer = await upload(client, statementOf("camt053", "08"), EVERYDAY);

  expect(answer.isError, answer.text).toBe(false);
  expect(answer.text).toContain(`into ${EVERYDAY}`);
  expect(answer.text).toContain(`${EVERYDAY} did not keep the file's IBAN: ${SAVINGS} has it`);

  const shown = await callText(client, "accounts", { action: "show", name: EVERYDAY });

  expect(shown.text).not.toContain("Recognised in imported files by");
});
