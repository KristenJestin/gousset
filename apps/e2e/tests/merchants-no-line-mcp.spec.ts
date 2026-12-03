import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { merchant, merchantAlias, rule } from "@gousset/db/schema/ledger";
import { asc, eq } from "drizzle-orm";

import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #403 through the MCP door, with the official MCP client over the real OAuth flow, against
// the built app and a real Postgres: "Rose Martin Compte Cheque", which an earlier cleaning made of a
// relative's transfer (`VIR Rose Martin COMPTE CHEQUE`, whose free text names no one since #194),
// names no line. A rule of the user's sets it, so no import or boot forgets it: `merchants list`
// says it has no line and lists only those with `lineless`, and `merchants delete` deletes it once
// the rule is gone, as #333 says. Every name and label is invented.

const ROSE = "Rose Martin Compte Cheque";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

type Arguments = { readonly [key: string]: string | boolean };

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

/** The user's merchants, by name. */
async function merchantsOf(owner: string) {
  const rows = await data.asUser(owner, (transaction) =>
    transaction.select({ name: merchant.name }).from(merchant).orderBy(asc(merchant.name)),
  );

  return rows.map((row) => row.name);
}

test("mcp test: merchants delete on Rose Martin Compte Cheque deletes it; its rules lose it as #333 says", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const person = await addUser(app.baseURL, user, {
    ...personOfItsOwn("alex.noline.mcp"),
    name: "Alex Martin",
  });

  const owner = await data.ownerOf(person.email);

  // As an earlier cleaning left it, with a rule of the user's that sets it.
  const ruleId = await data.asUser(owner, async (transaction) => {
    const [made] = await transaction
      .insert(merchant)
      .values({ userId: owner, name: ROSE })
      .returning({ id: merchant.id });

    const merchantId = made?.id ?? "";

    await transaction
      .insert(merchantAlias)
      .values({ userId: owner, merchantId, alias: "ROSE MARTIN COMPTE CHEQUE" });

    const [written] = await transaction
      .insert(rule)
      .values({
        userId: owner,
        position: 1,
        conditions: {
          kind: "group",
          combinator: "and",
          children: [{ kind: "rule", field: "label", operator: "contains", value: "ROSE MARTIN" }],
        },
        setMerchantId: merchantId,
        createdFrom: "user",
      })
      .returning({ id: rule.id });

    return written?.id ?? "";
  });

  await page.context().addCookies([...person.cookies]);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  // The list says which merchant no line names, and lists only those with lineless.
  const listed = await callTool(client, "merchants", { action: "list" });

  expect(listed.isError, listed.text).toBe(false);
  expect(listed.text).toContain(`- ${ROSE}: 1 cleaned label, no line`);

  const lineless = await callTool(client, "merchants", { action: "list", lineless: true });

  expect(lineless.isError, lineless.text).toBe(false);
  expect(lineless.text).toContain("merchant(s) that no line names.");
  expect(lineless.text).toContain(`- ${ROSE}: 1 cleaned label, no line`);

  // Refused while the rule names it, with the rule to change or delete first.
  const refused = await callTool(client, "merchants", { action: "delete", merchant: ROSE });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain(`${ROSE} is named by 1 rule: rule 1 (Id: `);
  expect(refused.text).toContain(`rules {"action":"show","rule":"${ruleId}"}`);
  expect(await merchantsOf(owner)).toContain(ROSE);

  const ruleDeleted = await callTool(client, "rules", { action: "delete", rule: ruleId });

  expect(ruleDeleted.isError, ruleDeleted.text).toBe(false);

  const deleted = await callTool(client, "merchants", {
    action: "delete",
    merchant: "rose martin compte cheque",
  });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain(`Deleted the merchant ${ROSE} and its 1 cleaned label`);
  expect(await merchantsOf(owner)).not.toContain(ROSE);

  const [left] = await data.asUser(owner, (transaction) =>
    transaction.select({ id: rule.id }).from(rule).where(eq(rule.id, ruleId)),
  );

  expect(left).toBeUndefined();
});
