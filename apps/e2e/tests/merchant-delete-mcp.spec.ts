import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { rule } from "@gousset/db/schema/ledger";
import { paypalSubscription } from "@gousset/fixture";

import type { TestUser } from "../src/auth";
import { exampleDeposits } from "../src/example-deposit";
import { importsOn } from "../src/imports";
import { connectMcp, expect, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #333 through the MCP door: `merchants` `delete`, called by the official MCP client over the
// real OAuth flow, against the built app and a real Postgres, on "Example Deposit", a merchant an
// import made before #290 of PayPal's deposit type (`../src/example-deposit`). Refused to a token
// that reads only, and while a rule names the merchant. The browser's scenarios are
// merchant-delete.spec.ts. Each test has a user of its own, of a first name no other test has.

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;
let deposits: ReturnType<typeof exampleDeposits>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
  deposits = exampleDeposits(data, imports);
});

test.afterAll(async () => {
  await data.close();
});

type Arguments = { readonly [key: string]: string };

/** The text of a tool's answer, and whether it is an error. */
async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

/** The MCP client of `person`, allowed what `consent` chooses on the consent page. */
async function clientOf(
  page: Page,
  person: TestUser,
  consent: (page: Page) => Promise<void>,
  connection: { readonly baseURL: string; readonly clientId: string },
): Promise<Client> {
  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: connection.baseURL,
    page,
    consent,
    scope: "read write",
    clientId: connection.clientId,
  });

  return session.client;
}

/** The merchant and its cleaned label, as long as it is not deleted. */
const ITS_OWN = "Example Deposit: DEPOT SUR CARTE STANDARD";

test("the same through a real MCP client: Example Deposit, made from a PayPal type with 3 lines, is deleted; its lines have no merchant and keep their category, and a new import of the type makes none", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const isidore = await deposits.depositor(app.baseURL, user, "isidore");
  const { owner, categoryId } = isidore;

  const client = await clientOf(page, isidore.person, allowReadAndWrite, {
    baseURL: baseURL ?? "",
    clientId: mcpClientId,
  });

  // Its page says how many lines it holds.
  const shown = await callTool(client, "merchants", {
    action: "show",
    merchant: "example deposit",
  });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain("3 line(s) in all are its own");

  const deleted = await callTool(client, "merchants", {
    action: "delete",
    merchant: "example deposit",
  });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain("Deleted the merchant Example Deposit and its 1 cleaned label");
  expect(deleted.text).toContain("Its 3 line(s) have no merchant now, and keep their category");
  expect(deleted.text).toContain(
    "Its labels name no merchant from now on, new lines included: no import makes one of them again.",
  );

  const found = await callTool(client, "merchants", { action: "search", text: "deposit" });

  expect(found.text).toContain('0 merchant(s) whose name or a cleaned label contains "deposit".');
  expect(await deposits.merchantsOf(owner)).toEqual([]);
  expect(await deposits.depositsOf(owner)).toEqual([
    { merchant: undefined, categoryId },
    { merchant: undefined, categoryId },
    { merchant: undefined, categoryId },
  ]);

  // The merchants' job, at the next boot, does not make it again.
  await deposits.reboot(owner);
  expect(await deposits.merchantsOf(owner)).toEqual([]);

  // A new import of the same row type makes no merchant of it, nor of the lines before.
  const imported = await imports.importFile(owner, isidore.paypal, paypalSubscription);

  expect(imported.status).toBe("done");
  expect(await deposits.merchantsOf(owner)).toEqual(["Streamio: STREAMIO"]);

  const after = await deposits.depositsOf(owner);

  expect(after).toHaveLength(4);
  expect(after.filter((each) => each.merchant !== undefined)).toEqual([]);

  // Asked again, the merchant is gone: refused with close names, or none.
  const again = await callTool(client, "merchants", {
    action: "delete",
    merchant: "example deposit",
  });

  expect(again.isError).toBe(true);
  expect(again.text).toContain('No merchant of the user\'s is named "example deposit"');
});

test("the same through a real MCP client, refused without the write scope", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const wilhelmina = await deposits.depositor(app.baseURL, user, "wilhelmina");

  const client = await clientOf(page, wilhelmina.person, allowReadOnly, {
    baseURL: baseURL ?? "",
    clientId: mcpClientId,
  });

  const refused = await callTool(client, "merchants", {
    action: "delete",
    merchant: "Example Deposit",
  });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("this connection was allowed to read only");
  expect(refused.text).toContain("choose Read and write on Gousset's consent page");
  expect(await deposits.merchantsOf(wilhelmina.owner)).toEqual([ITS_OWN]);
});

test("a merchant named in a rule: the deletion through MCP is refused with the rules that name it, and done once the rule is deleted", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const ferdinand = await deposits.depositor(app.baseURL, user, "ferdinand");
  const { owner, merchantId } = ferdinand;

  // A rule that sets the merchant: "label contains DEPOT", then Example Deposit.
  const [made] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(rule)
      .values({
        userId: owner,
        position: 1,
        conditions: {
          kind: "group",
          combinator: "and",
          children: [{ kind: "rule", field: "label", operator: "contains", value: "DEPOT" }],
        },
        setMerchantId: merchantId,
        createdFrom: "user",
      })
      .returning({ id: rule.id }),
  );

  const ruleId = made?.id ?? "";

  const client = await clientOf(page, ferdinand.person, allowReadAndWrite, {
    baseURL: baseURL ?? "",
    clientId: mcpClientId,
  });

  const refused = await callTool(client, "merchants", {
    action: "delete",
    merchant: "Example Deposit",
  });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("Example Deposit is named by 1 rule: rule 1 (Id: ");
  expect(refused.text).toContain(ruleId);
  expect(refused.text).toContain(`rules {"action":"show","rule":"${ruleId}"}`);
  expect(await deposits.merchantsOf(owner)).toEqual([ITS_OWN]);

  // The rule deleted as the refusal says, the merchant is.
  const ruleDeleted = await callTool(client, "rules", { action: "delete", rule: ruleId });

  expect(ruleDeleted.isError, ruleDeleted.text).toBe(false);

  const deleted = await callTool(client, "merchants", {
    action: "delete",
    merchant: "Example Deposit",
  });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(await deposits.merchantsOf(owner)).toEqual([]);
});
