import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { merchant } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { StatementLine } from "@gousset/fixture";
import { eq } from "drizzle-orm";

import type { TestUser } from "../src/auth";
import { lineDetail } from "../src/frame";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #413, "How to verify": a line with a merchant reads by the merchant's name, in the list and
// as its detail's title, with the bank's label under it, smaller; a search on the bank's words
// still finds it; a line with no merchant (a fee) reads by its label, as before. Motion: none.
// Every shop, label and amount is invented.

const TODAY = "2026-11-15";

/** What the bank wrote for a bakery, and the name the user gave the merchant it made. */
const BANK_LABEL = "SARL ABC BOULANGE";
const MERCHANT_NAME = "Riverside Bakery";

/** A fee, which makes no merchant: it reads by its label. */
const FEE_LABEL = "FRAIS TENUE DE COMPTE";

const LINES: ReadonlyArray<StatementLine> = [
  { bookedOn: "2026-11-03", amountMinor: -460, label: BANK_LABEL, reference: "AB0311" },
  { bookedOn: "2026-11-05", amountMinor: -200, label: FEE_LABEL, reference: "FE0511" },
];

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** A user of the test's own, signed in on the fixed day, whose bakery merchant is renamed. */
async function tidiedUser(page: Page, app: { baseURL: string }, admin: TestUser, local: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday");

  const imported = await imports.importFile(
    owner,
    accountId,
    statementFile(
      "ofx",
      { ...exampleStatement, from: "2026-11-01", to: "2026-11-14", lines: [...LINES] },
      "everyday-2026-11.ofx",
    ),
  );

  expect(imported.status).toBe("done");

  // The merchant the import recognised, the only one (a fee makes none), tidied up by the user.
  const renamed = await data.asUser(owner, (transaction) =>
    transaction
      .update(merchant)
      .set({ name: MERCHANT_NAME })
      .where(eq(merchant.userId, owner))
      .returning({ id: merchant.id }),
  );

  expect(renamed).toHaveLength(1);
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
}

const operations = (page: Page) => page.getByRole("list", { name: "Operations" });

/**
 * The row (the list item) whose button is named like `name`: the button is the day alone, named by
 * every cell of the row (#415), so the texts to read are in the row, not in the button.
 */
const rowNamed = (page: Page, name: RegExp) =>
  operations(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name }) });

test("a line reads by its merchant's name in the list and the detail, the bank's label under it", async ({
  page,
  app,
  user,
}) => {
  await tidiedUser(page, app, user, "bakery.name");
  await visit(page, "/operations");

  const row = rowNamed(page, new RegExp(MERCHANT_NAME));

  await expect(row).toHaveCount(1);
  await expect(row.getByText(MERCHANT_NAME, { exact: true })).toBeVisible();
  await expect(row.locator('[data-slot="operation-bank-label"]')).toHaveText(BANK_LABEL);

  await row.getByRole("button").click();

  // The sheet is titled by the merchant, the bank's label under the title.
  const detail = page.getByRole("dialog", { name: MERCHANT_NAME });

  await expect(detail).toBeVisible();
  await expect(detail.locator('[data-slot="line-bank-label"]')).toHaveText(BANK_LABEL);
  await expect(lineDetail(page, BANK_LABEL)).toBeVisible();
});

test("a search on the bank's label still finds the line", async ({ page, app, user }) => {
  await tidiedUser(page, app, user, "bakery.search");
  await visit(page, "/operations");
  await page.getByRole("searchbox", { name: "Search" }).fill("ABC BOULANGE");

  await expect(operations(page).getByRole("button")).toHaveCount(1);
  await expect(
    operations(page).getByRole("button", { name: new RegExp(MERCHANT_NAME) }),
  ).toBeVisible();
});

test("a fee with no merchant still reads by its label", async ({ page, app, user }) => {
  await tidiedUser(page, app, user, "bakery.fee");
  await visit(page, "/operations");

  const row = rowNamed(page, new RegExp(FEE_LABEL));

  await expect(row).toHaveCount(1);
  await expect(row.getByText(FEE_LABEL, { exact: true })).toBeVisible();
  // Nothing under it: the label is the bank's own.
  await expect(row.locator('[data-slot="operation-bank-label"]')).toHaveCount(0);

  await row.getByRole("button").click();
  await expect(page.getByRole("dialog", { name: FEE_LABEL })).toBeVisible();
  await expect(page.locator('[data-slot="line-bank-label"]')).toHaveCount(0);
});

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

async function callTool(client: Client, name: string, args: { readonly [key: string]: string }) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return first?.type === "text" ? first.text : "";
}

test("an MCP client reads the line by its merchant's name, the bank's label beside it", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  await tidiedUser(page, app, user, "bakery.mcp");

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const found = await callTool(client, "lines", { action: "search", text: "abc boulange" });

  expect(found).toContain(`"${MERCHANT_NAME}" (bank label "${BANK_LABEL}")`);

  // A fee has no merchant: its label alone, as before.
  const fee = await callTool(client, "lines", { action: "search", text: "frais tenue" });

  expect(fee).toContain(`"${FEE_LABEL}"`);
  expect(fee).not.toContain("bank label");
});
