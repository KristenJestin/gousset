import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";

import {
  FEE_LABEL,
  OTHER_LABEL,
  SHOP,
  SHOP_LABELS,
  bakeryShopper,
  signedInAs,
} from "../src/bakery-lines";
import { importsOn } from "../src/imports";
import { connectMcp, expect, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #415's MCP scenario: `lines` `search` takes the merchant and the category by name, as the
// operations page does by click: a merchant's lines whatever label the bank wrote, a category's with
// its children's, both together, and a refusal with close names for an unknown one. Through the
// official MCP client and the real OAuth flow, on the same invented shop as the browser's test.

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

type Arguments = { readonly [key: string]: string | number | boolean };

/** The text of the tool's answer, and whether it is an error. */
async function callLines(client: Client, args: Arguments) {
  const result = await client.callTool({ name: "lines", arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

test("an MCP client searches the lines of a merchant and of a category by name, with the others kept", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.mcp");

  await signedInAs(page, person);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadOnly,
    scope: "read",
    clientId: mcpClientId,
  });

  // The merchant: both of its labels, in one call, and nothing else.
  const merchant = await callLines(client, { action: "search", merchant: SHOP });

  expect(merchant.isError).toBe(false);
  expect(merchant.text).toContain(
    `2 line(s) match: lines counted (add to_review: true for the lines to review), that paid ${SHOP}.`,
  );
  expect(merchant.text).toContain(SHOP_LABELS[0]);
  expect(merchant.text).toContain(SHOP_LABELS[1]);
  expect(merchant.text).not.toContain(OTHER_LABEL);
  expect(merchant.text).not.toContain(FEE_LABEL);

  // Any case, as every name of the tool.
  expect(
    (await callLines(client, { action: "search", merchant: SHOP.toLowerCase() })).text,
  ).toContain("2 line(s) match");

  // A child category narrows the merchant's lines to that category.
  const child = await callLines(client, {
    action: "search",
    merchant: SHOP,
    category: "Groceries > Bakery",
  });

  expect(child.text).toContain("1 line(s) match");
  expect(child.text).toContain(SHOP_LABELS[0]);
  expect(child.text).not.toContain(SHOP_LABELS[1]);

  // A parent category takes its children's lines: Bakery, Market and Supermarket, not the fee.
  const parent = await callLines(client, { action: "search", category: "Groceries" });

  expect(parent.text).toContain("3 line(s) match");
  expect(parent.text).toContain("in Groceries or a category within it");
  expect(parent.text).not.toContain(FEE_LABEL);

  // The next call a result writes repeats the filters.
  const paged = await callLines(client, { action: "search", merchant: SHOP, limit: 1 });

  expect(paged.text).toContain("More lines remain. Read them with: lines ");
  expect(paged.text).toContain(`"merchant":"${SHOP}"`);
});

test("an unknown merchant or category is refused with names to choose from and a valid call", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const { person } = await bakeryShopper(data, imports, app.baseURL, user, "bakery.mcp.refused");

  await signedInAs(page, person);

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadOnly,
    scope: "read",
    clientId: mcpClientId,
  });

  const merchant = await callLines(client, { action: "search", merchant: "Riverside Bakry" });

  expect(merchant.isError).toBe(true);
  expect(merchant.text).toContain("No merchant of the user's is named");
  expect(merchant.text).toContain("merchants");

  const category = await callLines(client, { action: "search", category: "Bakeries" });

  expect(category.isError).toBe(true);
  expect(category.text).toContain(`No category of the user's is named "Bakeries"`);
  expect(category.text.length).toBeLessThan(2000);
});
