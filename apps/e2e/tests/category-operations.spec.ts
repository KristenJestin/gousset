import { LANGUAGE_COOKIE } from "@gousset/core";
import type { Client } from "@modelcontextprotocol/client";
import type { Page } from "@playwright/test";
import { category, entry, entryPart, statementLine } from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { Statement } from "@gousset/fixture";
import { eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #197, "How to verify": marking a category sends the next imported loan line there, still
// to review; unmarking sends it back to the fallback. In the browser and through the MCP door. Each
// test has a user of its own, with a category of their own for their loan. Every label and amount
// is invented.

const TODAY = "2026-11-15";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/** Imports one loan instalment, `ECH PRET` booked on `bookedOn`, into the account. */
async function importInstalment(owner: string, accountId: string, bookedOn: string) {
  const statement: Statement = {
    ...exampleStatement,
    lines: [
      {
        bookedOn,
        amountMinor: -61_250,
        label: `ECH PRET 0000042 ${bookedOn}`,
        reference: `LOAN-${bookedOn}`,
      },
    ],
  };

  const done = await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", statement, `riverton-${bookedOn}.ofx`),
  );

  expect(done.status).toBe("done");
}

/** Where the instalment of `bookedOn` went: its category's path, its classification, its review. */
async function instalmentOf(owner: string, bookedOn: string) {
  const parent = alias(category, "parent");

  const [row] = await data.asUser(owner, (transaction) =>
    transaction
      .select({
        category: category.name,
        parent: parent.name,
        classifiedBy: entry.classifiedBy,
        review: statementLine.reviewState,
      })
      .from(statementLine)
      .innerJoin(entryPart, eq(entryPart.lineId, statementLine.id))
      .innerJoin(entry, eq(entry.id, entryPart.entryId))
      .innerJoin(category, eq(category.id, entry.categoryId))
      .leftJoin(parent, eq(parent.id, category.parentId))
      .where(eq(statementLine.label, `ECH PRET 0000042 ${bookedOn}`)),
  );

  return row === undefined
    ? "no line"
    : `${row.parent === null ? "" : `${row.parent} > `}${row.category}, ${row.classifiedBy}, ${row.review}`;
}

/** A user of the test's own, signed in on `page`, with an empty account. */
async function withAccount(page: Page, baseURL: string, admin: TestUser, local: string) {
  const person = await addUser(baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday");

  await page.context().addCookies([...person.cookies]);

  return { owner, accountId };
}

test("marking a category sends the next imported loan line there, still to review; unmarking sends it back to the fallback", async ({
  page,
  app,
  user,
}) => {
  const { owner, accountId } = await withAccount(page, app.baseURL, user, "ines.loans");

  await fixDay(page, TODAY);
  await visit(page, "/settings/categories");

  // A category of their own for the loan, under Housing.
  await page.getByRole("button", { name: "Add a category", exact: true }).click();

  const sheet = page.getByRole("dialog", { name: "Add a category" });

  await sheet.getByRole("textbox", { name: "Name" }).fill("Mortgage");
  await sheet.getByRole("combobox", { name: "Under" }).click();
  await page.getByRole("option", { name: "Housing", exact: true }).click();
  await sheet.getByRole("button", { name: "Add the category" }).click();
  await expect(sheet).toBeHidden();

  // Marked as where loan instalments go.
  const loans = page
    .getByRole("region", { name: "Where the bank's operations go" })
    .getByRole("combobox", { name: "Loan instalments" });

  // A new user's set has Fees and taxes › Loans for them.
  await expect(loans).toHaveValue("Fees and taxes › Loans");
  await loans.fill("Mortgage");
  await page
    .getByRole("listbox", { name: "Loan instalments" })
    .getByRole("option", { name: "Housing › Mortgage", exact: true })
    .click();
  await expect(
    page.getByText("Loan instalments now go to Housing › Mortgage.").first(),
  ).toBeVisible();
  await expect(loans).toHaveValue("Housing › Mortgage");

  const mark = (name: string) =>
    page
      .locator('[data-slot="category-row"]')
      .filter({ hasText: new RegExp(`^${name}`) })
      .locator('[data-slot="category-mark"]');

  await expect(mark("Mortgage")).toHaveText("Loans");
  await expect(mark("Loans")).toHaveCount(0);

  await importInstalment(owner, accountId, "2026-10-05");
  expect(await instalmentOf(owner, "2026-10-05")).toBe("Housing > Mortgage, default, to_review");

  // Unmarked: the next one goes to the fallback.
  await loans.fill("None");
  await page
    .getByRole("listbox", { name: "Loan instalments" })
    .getByRole("option", { name: "None", exact: true })
    .click();
  await expect(
    page.getByText("Loan instalments no longer go to any category.").first(),
  ).toBeVisible();
  await expect(loans).toHaveValue("None");
  await expect(mark("Mortgage")).toHaveCount(0);

  await importInstalment(owner, accountId, "2026-11-05");
  expect(await instalmentOf(owner, "2026-11-05")).toBe("Other, default, to_review");
});

test("in French, an operation no category takes reads Aucune", async ({ page, app, user }) => {
  await withAccount(page, app.baseURL, user, "lea.loans");
  await page.context().addCookies([{ name: LANGUAGE_COOKIE, value: "fr", url: app.baseURL }]);
  await fixDay(page, TODAY);
  await visit(page, "/settings/categories");

  const block = page.getByRole("region", { name: "Où vont les opérations de la banque" });

  await expect(block.getByRole("combobox", { name: "Intérêts" })).toHaveValue("Aucune");
  await expect(block.getByRole("combobox", { name: "Échéances de prêt" })).toHaveValue(
    "Frais et impôts › Prêts",
  );
});

type Arguments = { readonly [key: string]: string | number | boolean };

async function callTool(client: Client, name: string, args: Arguments) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content ?? [];

  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

test("an MCP client marks a category for loans, and unmarks it: the next loan line goes there, then back to the fallback", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  const { owner, accountId } = await withAccount(page, app.baseURL, user, "jude.loans");

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const created = await callTool(client, "categories", {
    action: "create",
    name: "Mortgage",
    parent: "Housing",
  });

  expect(created.isError, created.text).toBe(false);

  const marked = await callTool(client, "categories", {
    action: "edit",
    category: "Housing > Mortgage",
    operation: "loan",
  });

  expect(marked.isError, marked.text).toBe(false);

  const listed = await callTool(client, "categories", { action: "list" });

  expect(listed.text).toMatch(/\n {2}- Mortgage \(takes loan instalments\): \d+ entr/);
  expect(listed.text).toMatch(/\n {2}- Bank fees \(takes bank fees\): \d+ entr/);
  expect(listed.text).toMatch(/\n {2}- Interest \(takes interest\): \d+ entr/);

  await importInstalment(owner, accountId, "2026-10-05");
  expect(await instalmentOf(owner, "2026-10-05")).toBe("Housing > Mortgage, default, to_review");

  const unmarked = await callTool(client, "categories", {
    action: "edit",
    category: "Housing > Mortgage",
    operation: "none",
  });

  expect(unmarked.isError, unmarked.text).toBe(false);

  const after = await callTool(client, "categories", { action: "list" });

  expect(after.text).toMatch(/\n {2}- Mortgage: \d+ entr/);

  await importInstalment(owner, accountId, "2026-11-05");
  expect(await instalmentOf(owner, "2026-11-05")).toBe("Other, default, to_review");
});

test("an MCP client is told what an operation it cannot read means", async ({
  page,
  app,
  user,
  baseURL,
  mcpClientId,
}) => {
  await withAccount(page, app.baseURL, user, "kemal.loans");

  const { client } = await connectMcp({
    baseURL: baseURL ?? "",
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const refused = await callTool(client, "categories", {
    action: "edit",
    category: "Fees and taxes > Taxes",
    operation: "mortgage",
  });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain('"operation":"loan"');
});
