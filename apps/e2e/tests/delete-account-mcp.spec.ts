import { account, rule } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Page } from "@playwright/test";
import type { Client } from "@modelcontextprotocol/client";
import { eq } from "drizzle-orm";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #287's MCP scenarios: `accounts delete` through the official MCP client and the real OAuth
// flow. An account that holds nothing is deleted; one that holds anything is refused with what it
// holds and a valid call; a token that reads only is refused. Oren is this file's own user; each
// test makes its own accounts, named uniquely. Every name is invented.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;
let oren: TestUser;
let owner = "";

test.beforeAll(async ({ app, user }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
  oren = await addUser(app.baseURL, user, personOfItsOwn("oren"));
  owner = await data.ownerOf(oren.email);
});

test.afterAll(async () => {
  await data.close();
});

/** A name no other test gives. */
const unique = (name: string) => `${name} ${crypto.randomUUID().slice(0, 6)}`;

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** An MCP client of Oren's, allowed what `consent` chooses. */
async function orenClient(
  page: Page,
  baseURL: string | undefined,
  clientId: string,
  consent: (page: Page) => Promise<void>,
) {
  await page.context().addCookies([...oren.cookies]);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent,
    scope: "read write",
    clientId,
  });

  return client;
}

/** The text of a tool's answer, and whether it is an error. */
async function callAccounts(client: Client, args: { readonly [key: string]: string }) {
  const result = await client.callTool({ name: "accounts", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

/** A savings account of Oren's, kept by its balance, opened at 0.00 EUR with nothing on it. */
async function emptySavings(name: string): Promise<string> {
  const [created] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({ userId: owner, name, kind: "savings", mode: "balance", currency: "EUR" })
      .returning({ id: account.id }),
  );

  if (created === undefined) {
    throw new Error("The insert returned no row.");
  }

  return created.id;
}

/** Whether the account is still Oren's. */
async function stillThere(accountId: string): Promise<boolean> {
  const rows = await data.asUser(owner, (transaction) =>
    transaction.select({ id: account.id }).from(account).where(eq(account.id, accountId)),
  );

  return rows.length > 0;
}

test("an MCP client deletes the invented empty account, gone from the list", async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const name = unique("Youth savings");
  const accountId = await emptySavings(name);

  // Another account stays, whatever the order of the file's tests: a name then is unknown among it.
  await emptySavings(unique("Everyday savings"));

  const client = await orenClient(page, baseURL, mcpClientId, allowReadAndWrite);

  // A write that deletes: the tool says so to the client before any call.
  const { tools } = await client.listTools();
  const accounts = tools.find((tool) => tool.name === "accounts");

  expect(accounts?.annotations?.destructiveHint).toBe(true);
  expect(JSON.stringify(accounts?.inputSchema)).toContain("delete");

  const deleted = await callAccounts(client, { action: "delete", name });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain(`Deleted ${name}`);
  expect(await stillThere(accountId)).toBe(false);

  const listed = await callAccounts(client, { action: "list" });

  expect(listed.isError, listed.text).toBe(false);
  expect(listed.text).not.toContain(name);

  // Gone: named again, it is unknown.
  const again = await callAccounts(client, { action: "delete", name });

  expect(again.isError).toBe(true);
  expect(again.text).toContain(`No account of the user's is named "${name}"`);
});

test("an MCP client is refused the deletion of an account with one imported line, with its count and a valid call", async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const name = unique("Imported current");
  const accountId = await imports.createAccount(owner, name);

  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: [
        {
          bookedOn: "2026-10-12",
          amountMinor: -2450,
          label: "CB E2E KEPT LINE",
          reference: "E2EKEPTMCP287",
        },
      ],
    }),
  );

  const client = await orenClient(page, baseURL, mcpClientId, allowReadAndWrite);
  const refused = await callAccounts(client, { action: "delete", name });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain(`${name} cannot be deleted`);
  expect(refused.text).toMatch(/\b1 line\b/);
  expect(refused.text).toMatch(/\b1 import\b/);
  // The way out: closing, which keeps its history, as a call that works.
  expect(refused.text).toContain(`A valid call: accounts {"action":"close","name":"${name}"`);
  expect(refused.text.length).toBeLessThan(2000);
  expect(await stillThere(accountId)).toBe(true);
});

test("deleting an account turns off the rules that name it, and the answer says which", async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const name = unique("Mistaken savings");
  const accountId = await emptySavings(name);

  const [named] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(rule)
      .values({
        userId: owner,
        createdFrom: "user",
        conditions: {
          kind: "group",
          combinator: "and",
          children: [
            { kind: "rule", field: "account", operator: "eq", value: accountId },
            { kind: "rule", field: "label", operator: "contains", value: "YOUTH" },
          ],
        },
      })
      .returning({ id: rule.id }),
  );

  if (named === undefined) {
    throw new Error("The insert returned no row.");
  }

  const client = await orenClient(page, baseURL, mcpClientId, allowReadAndWrite);

  // Asked first, show names the rule its deletion would turn off, and the call that deletes it.
  const shown = await callAccounts(client, { action: "show", name });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("Deleting it: it holds nothing");
  expect(shown.text).toContain("Its deletion would change 1 rule that names it:");
  expect(shown.text).toContain(
    `turned off, as it keeps to ${name}'s lines and would match none. Id: ${named.id}`,
  );
  expect(shown.text).toContain(`{"action":"delete","name":"${name}"}`);

  const deleted = await callAccounts(client, { action: "delete", name });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain("Changed 1 rule that named it");
  expect(deleted.text).toContain(
    `turned off, as it keeps to ${name}'s lines and would match none. Id: ${named.id}`,
  );

  const [after] = await data.asUser(owner, (transaction) =>
    transaction.select({ enabled: rule.enabled }).from(rule).where(eq(rule.id, named.id)),
  );

  expect(after?.enabled).toBe(false);
});

test("a rule that leaves the deleted account out loses that condition, and still classifies the salaries", async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const oldName = unique("Old savings");
  const oldId = await emptySavings(oldName);

  const [named] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(rule)
      .values({
        userId: owner,
        createdFrom: "user",
        conditions: {
          kind: "group",
          combinator: "and",
          children: [
            { kind: "rule", field: "label", operator: "contains", value: "SALAIRE" },
            { kind: "rule", field: "account", operator: "neq", value: oldId },
          ],
        },
      })
      .returning({ id: rule.id }),
  );

  if (named === undefined) {
    throw new Error("The insert returned no row.");
  }

  const client = await orenClient(page, baseURL, mcpClientId, allowReadAndWrite);
  const dropped = `its condition "account is not ${oldName}" dropped`;
  const shown = await callAccounts(client, { action: "show", name: oldName });

  expect(shown.text).toContain(dropped);

  const deleted = await callAccounts(client, { action: "delete", name: oldName });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain(`${dropped}, which every line meets once the account is gone`);
  expect(deleted.text).toContain(`it stays on, matching the same lines. Id: ${named.id}`);

  // On, with "label contains SALAIRE" alone: the next salaries are still classified.
  const [after] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ enabled: rule.enabled, conditions: rule.conditions })
      .from(rule)
      .where(eq(rule.id, named.id)),
  );

  expect(after?.enabled).toBe(true);
  expect(after?.conditions).toEqual({
    kind: "group",
    combinator: "and",
    children: [{ kind: "rule", field: "label", operator: "contains", value: "SALAIRE" }],
  });
});

test("a token that reads only is refused a deletion, and told how to allow writes", async ({
  page,
  baseURL,
  mcpClientId,
}) => {
  const name = unique("Read-only savings");
  const accountId = await emptySavings(name);
  const client = await orenClient(page, baseURL, mcpClientId, allowReadOnly);
  const refused = await callAccounts(client, { action: "delete", name });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("this connection was allowed to read only");
  expect(refused.text).toContain("choose Read and write on Gousset's consent page");
  expect(await stillThere(accountId)).toBe(true);
});
