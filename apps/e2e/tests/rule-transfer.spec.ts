import type { Page } from "@playwright/test";
import { createRule } from "@gousset/core";
import { account, entryPart, statementLine } from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import { exampleStatement } from "@gousset/fixture";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import type { TestUser } from "../src/auth";
import { importsOn, statementFile } from "../src/imports";
import { monthFigure } from "../src/review";
import { addUser, expect, fixDay, fullMotion, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #214 in the browser: a rule makes a line a transfer with an account kept by its balance (a
// PEA), in place of a category, and the next import's line is that transfer, set aside, never
// spending. The MCP scenario is rule-transfer-mcp.spec.ts. Each test has a user of its own. Every
// name, label and amount is invented.

const TODAY = "2026-11-15";
const LABEL = "INSTANT TRANSFER TO NORTHBROKER";

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;

test.beforeAll(async ({ app }) => {
  data = openUserData(app.database);
  imports = importsOn(data);
});

test.afterAll(async () => {
  await data.close();
});

/**
 * A user of the test's own with a current account, which statements are imported into, and a PEA at
 * NorthBroker kept by its balance; the page signed in as them on the fixed day.
 */
async function peaHolder(page: Page, app: { baseURL: string }, admin: TestUser, local: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const current = await imports.createAccount(owner, "Everyday account");
  const northBroker = await data.institutionId(owner, "NorthBroker");

  const [pea] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(account)
      .values({
        userId: owner,
        name: "PEA",
        institutionId: northBroker,
        kind: "investment",
        mode: "balance",
        currency: "EUR",
      })
      .returning({ id: account.id }),
  );

  if (pea === undefined) {
    throw new Error("The PEA was not made.");
  }

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return { owner, current, pea: pea.id };
}

/** The monthly transfer to the PEA, imported into the current account as the app imports it. */
async function importTransfer(owner: string, accountId: string) {
  await imports.importFile(
    owner,
    accountId,
    statementFile("ofx", {
      ...exampleStatement,
      lines: [
        { bookedOn: "2026-11-05", amountMinor: -10_000, label: LABEL, reference: "E2E-NB-1105" },
      ],
    }),
  );

  const [line] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: statementLine.id })
      .from(statementLine)
      .where(eq(statementLine.label, LABEL)),
  );

  if (line === undefined) {
    throw new Error("The transfer's line was not imported.");
  }

  return line.id;
}

/** The rule's sheet, filled in as the user writes it: its label, then a transfer with the PEA. */
async function writeTransferRule(page: Page) {
  await visit(page, "/settings/rules");
  await page.getByRole("button", { name: "Add a rule" }).click();

  const sheet = page.getByRole("dialog", { name: "New rule" });

  await sheet.getByRole("textbox", { name: "Value of condition 1" }).fill(LABEL);
  await sheet.getByRole("radio", { name: "Transfer" }).click();

  return sheet;
}

test("a rule on the invented label; the next import's line is a transfer to the PEA, set aside, not spending", async ({
  page,
  app,
  user,
}) => {
  test.setTimeout(60_000);

  const { owner, current, pea } = await peaHolder(page, app, user, "rule-transfer");

  const sheet = await writeTransferRule(page);

  // A transfer has no expense: no category, merchant nor subject to choose; the account instead.
  await expect(sheet.getByRole("combobox", { name: "Category", exact: true })).toHaveCount(0);
  await expect(sheet.getByRole("combobox", { name: "Merchant", exact: true })).toHaveCount(0);
  await expect(sheet.getByRole("combobox", { name: "Subject", exact: true })).toHaveCount(0);
  await sheet.getByRole("combobox", { name: "Account", exact: true }).click();
  await page.getByRole("option", { name: /^PEA/ }).click();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  const row = page.locator('[data-slot="rule-row"]').filter({ hasText: LABEL });

  await expect(row).toContainText("Transfer to PEA");

  // The next import: the line is a transfer to the PEA, its side made by Gousset, paired by the rule.
  const line = await importTransfer(owner, current);

  const paired = await data.asUser(owner, (transaction) =>
    transaction
      .select({ inLineId: transfer.inLineId, pairedBy: transfer.pairedBy })
      .from(transfer)
      .where(eq(transfer.outLineId, line)),
  );

  expect(paired).toHaveLength(1);
  expect(paired[0]?.pairedBy).toBe("rule");

  const [side] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ accountId: statementLine.accountId, amountMinor: statementLine.amountMinor })
      .from(statementLine)
      .where(eq(statementLine.id, paired[0]?.inLineId ?? line)),
  );

  expect(side).toEqual({ accountId: pea, amountMinor: 10_000 });

  // No expense is left of it.
  const parts = await data.asUser(owner, (transaction) =>
    transaction.select({ id: entryPart.id }).from(entryPart).where(eq(entryPart.lineId, line)),
  );

  expect(parts).toHaveLength(0);

  // The operations page says so.
  await visit(page, `/operations?line=${line}`);
  await expect(page.getByText("Transfer to PEA").first()).toBeVisible();

  // The month: €100 set aside, nothing spent.
  await visit(page, "/?month=2026-11");
  await expect(monthFigure(page, "saved")).toContainText("€100");
  await expect(monthFigure(page, "saved")).toContainText("Set aside");
  await expect(monthFigure(page, "spent")).toContainText("€0");
});

test("a rule whose account was deleted stays a transfer's, and asks for another before it is saved", async ({
  page,
  app,
  user,
}) => {
  const { owner, pea } = await peaHolder(page, app, user, "rule-transfer-gone");

  await Effect.runPromise(
    createRule(owner, {
      conditions: {
        kind: "group",
        combinator: "and",
        children: [{ kind: "rule", field: "label", operator: "contains", value: LABEL }],
      },
      merchantId: null,
      categoryId: null,
      transferAccountId: pea,
      createdFrom: "user",
    }).pipe(Effect.provide(data.layer)),
  );

  // The account goes: its key clears the rule's account, and the rule stays a transfer's.
  await data.asUser(owner, (transaction) => transaction.delete(account).where(eq(account.id, pea)));
  await visit(page, "/settings/rules");

  const row = page.locator('[data-slot="rule-row"]').filter({ hasText: LABEL });

  await expect(row).toContainText("Transfer, account deleted");
  await row.getByRole("button", { name: /INSTANT TRANSFER TO NORTHBROKER/ }).click();

  const sheet = page.getByRole("dialog", { name: "Rule 1" });

  await expect(sheet.getByRole("radio", { name: "Transfer" })).toBeChecked();
  await expect(sheet).toContainText("Its account was deleted");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toContainText(
    "This rule makes transfers, and its account was deleted: choose an account kept by its balance, or another kind.",
  );
});

test("the rule's account comes in 150 ms when a transfer is chosen, and at once under reduced motion", async ({
  page,
  app,
  user,
}) => {
  await fullMotion(page);
  await peaHolder(page, app, user, "rule-transfer-motion");

  // No label is typed (#422): 300 ms after the typing stops, the effect reads again, and its box
  // goes from two lines to "Loading". On a phone, with the sheet scrolled to its bottom to reach
  // the kinds, the box getting shorter moves the kinds down 20 px. The sheet still sliding in, the
  // tap on Transfer came just then and landed beside it. With no condition complete, no effect is
  // read, and nothing moves under the tap but the sheet, which the click waits for.
  await visit(page, "/settings/rules");
  await page.getByRole("button", { name: "Add a rule" }).click();

  const sheet = page.getByRole("dialog", { name: "New rule" });

  await sheet.getByRole("radio", { name: "Transfer" }).click();
  await expect(sheet.getByRole("radio", { name: "Transfer" })).toBeChecked();

  const field = sheet.locator('[data-slot="rule-transfer-account"]');

  await expect(field).toHaveCSS("animation-duration", "0.15s");

  // Back to an expense, and under reduced motion to a transfer again: it is there at once.
  await sheet.getByRole("radio", { name: "Expense" }).click();
  await expect(field).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await sheet.getByRole("radio", { name: "Transfer" }).click();
  await expect(field).toHaveCSS("animation-duration", "0s");
});
