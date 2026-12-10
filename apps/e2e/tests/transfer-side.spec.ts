import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  createAccount,
  enterInvestmentOperation,
  investmentsLayer,
} from "@gousset/core";
import type { AccountStore, Investments, OperationInput } from "@gousset/core";
import { statementLine } from "@gousset/db/schema/ledger";
import { transfer } from "@gousset/db/schema/transfers";
import type { UserData } from "@gousset/db/user-data";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { onPhone } from "../src/frame";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #557, "How to verify": a transfer's side, whatever its account's kind, reads as a transfer
// in the lines list and over MCP. Two current accounts, "Account A" and "Account B", a transfer of
// 200.00 EUR between them, paired; a PEA that a deposit pairs with a transfer out of "Account A";
// and a line proposed as a transfer, not paired yet. Each test has a user of its own. Every name and
// amount is invented.
//
// The MCP door reads today from the server's clock, and the browser's pages from a fixed day
// (`fixDay`): both are given the run's today, and every day is counted back from it.

const day = (ago: number) => {
  const date = new Date();

  date.setUTCDate(date.getUTCDate() - ago);

  return date.toISOString().slice(0, 10);
};

const TODAY = day(0);
const OPENED = day(20);
const BOOKED = day(3);
const A = "Account A";
const B = "Account B";
const PEA = "Stock savings plan";
const OUT_LABEL = "TRANSFER TO ACCOUNT B 0000000000";
const IN_LABEL = "TRANSFER FROM ACCOUNT A 0000000000";
const PEA_LABEL = "VIR S/ PEA 0000000000";
const MAYBE_LABEL = "ONE OFF TRANSFER 1111111111";

const DEPOSIT: OperationInput = {
  valueOn: null,
  isin: null,
  securityName: null,
  securityCurrency: null,
  quantity: null,
  unitPrice: null,
  feesMinor: 0,
  label: null,
  kind: "deposit",
  bookedOn: BOOKED,
  amountMinor: 20_000,
};

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

const run = <A, E>(effect: Effect.Effect<A, E, Investments | AccountStore | UserData>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(investmentsLayer, DatabaseAccountStore).pipe(Layer.provideMerge(data.layer)),
      ),
    ),
  );

const current = (owner: string, name: string) =>
  run(
    createAccount(owner, {
      name,
      choice: "current",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 100_000,
      openedOn: OPENED,
    }),
  );

/** The user, signed in on `page`, with "Account A" and "Account B"; their ids and the owner. */
async function withAccounts(page: Page, app: { baseURL: string }, admin: TestUser, local: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const a = await current(owner, A);
  const b = await current(owner, B);

  await page.context().addCookies([...person.cookies]);

  return { owner, a, b };
}

/** A line of an account of the owner's, by hand: its id. */
async function lineOn(
  owner: string,
  accountId: string,
  bookedOn: string,
  amountMinor: number,
  label: string,
) {
  const [created] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(statementLine)
      .values({ userId: owner, accountId, source: "manual", bookedOn, amountMinor, label })
      .returning({ id: statementLine.id }),
  );

  if (created === undefined) {
    throw new Error("The line was not created.");
  }

  return created.id;
}

/** Account A's transfer of 200.00 to Account B, both sides paired as one transfer. */
async function pairedTransfer(owner: string, a: { id: string }, b: { id: string }) {
  const outLineId = await lineOn(owner, a.id, BOOKED, -20_000, OUT_LABEL);
  const inLineId = await lineOn(owner, b.id, BOOKED, 20_000, IN_LABEL);

  await data.asUser(owner, (transaction) =>
    transaction.insert(transfer).values({ userId: owner, outLineId, inLineId, pairedBy: "user" }),
  );
}

const operationRows = (page: Page) =>
  page.getByRole("list", { name: "Operations" }).getByRole("listitem");

test("e2e: a paired transfer of 200.00 between two current accounts reads as a transfer on each side", async ({
  page,
  app,
  user,
}) => {
  const { owner, a, b } = await withAccounts(page, app, user, "transfer-side-current");

  await pairedTransfer(owner, a, b);
  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const out = operationRows(page).filter({ hasText: OUT_LABEL });
  const into = operationRows(page).filter({ hasText: IN_LABEL });

  await expect(out.locator('[data-slot="operation-transfer"]')).toHaveText(`to ${B}`);
  await expect(out.locator('[data-slot="operation-transfer-mark"]')).toHaveText("Transfer");
  // The category column, with the mark and its icon, shows from a width up; on a phone only
  // "to Account B" under the label does (#557).
  await expect(out.locator('[data-slot="operation-transfer"]')).toBeVisible();
  await expect(out.locator('[data-slot="operation-transfer-icon"]')).toBeVisible({
    visible: !onPhone(page),
  });
  // It is no filter link, and no category.
  await expect(
    out.locator('[data-slot="operation-transfer-mark"]').locator("xpath=ancestor::a"),
  ).toHaveCount(0);
  await expect(out.locator('[data-slot="operation-category-icon"]')).toHaveCount(0);
  await expect(out).toContainText("200.00");

  await expect(into.locator('[data-slot="operation-transfer"]')).toHaveText(`from ${A}`);
  await expect(into.locator('[data-slot="operation-transfer-mark"]')).toHaveText("Transfer");
  // The category column, with the mark and its icon, shows from a width up; on a phone only
  // "to Account B" under the label does (#557).
  await expect(into.locator('[data-slot="operation-transfer"]')).toBeVisible();
  await expect(into.locator('[data-slot="operation-transfer-icon"]')).toBeVisible({
    visible: !onPhone(page),
  });
  await expect(into).toContainText("200.00");
});

test("e2e: a transfer to an investment account reads as #482 says there, and as a transfer on the current account's side", async ({
  page,
  app,
  user,
}) => {
  const { owner, a } = await withAccounts(page, app, user, "transfer-side-pea");

  const pea = await run(
    createAccount(owner, {
      name: PEA,
      choice: "pea",
      institution: "Northbroker",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 0,
      openedOn: OPENED,
    }),
  );

  await lineOn(owner, a.id, BOOKED, -20_000, PEA_LABEL);
  await run(enterInvestmentOperation(owner, pea.id, DEPOSIT));
  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const deposit = operationRows(page).filter({ hasText: "Deposit" });
  const side = operationRows(page).filter({ hasText: PEA_LABEL });

  await expect(deposit.locator('[data-slot="operation-transfer"]')).toHaveText(`from ${A}`);
  await expect(deposit.locator('[data-slot="operation-transfer-mark"]')).toHaveText("Transfer");

  await expect(side.locator('[data-slot="operation-transfer"]')).toHaveText(`to ${PEA}`);
  await expect(side.locator('[data-slot="operation-transfer-mark"]')).toHaveText("Transfer");
  // The category column, with the mark and its icon, shows from a width up; on a phone only
  // "to Account B" under the label does (#557).
  await expect(side.locator('[data-slot="operation-transfer"]')).toBeVisible();
  await expect(side.locator('[data-slot="operation-transfer-icon"]')).toBeVisible({
    visible: !onPhone(page),
  });
});

test("e2e: a line proposed as a transfer and not paired yet reads as before", async ({
  page,
  app,
  user,
}) => {
  const { owner, a, b } = await withAccounts(page, app, user, "transfer-side-maybe");

  // One line out, two lines in that may be its other side: Gousset pairs none of them.
  await lineOn(owner, a.id, BOOKED, -20_000, MAYBE_LABEL);
  await lineOn(owner, b.id, BOOKED, 20_000, "TRANSFER IN 2222222222");
  await lineOn(owner, b.id, BOOKED, 20_000, "TRANSFER IN 3333333333");
  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const row = operationRows(page).filter({ hasText: MAYBE_LABEL });

  await expect(row).toHaveCount(1);
  await expect(row.locator('[data-slot="operation-transfer"]')).toHaveCount(0);
  await expect(row.locator('[data-slot="operation-transfer-mark"]')).toHaveCount(0);
});

test('e2e: on a narrow screen, where the category column is hidden, "to Account B" still shows under the label', async ({
  page,
  app,
  user,
}) => {
  const { owner, a, b } = await withAccounts(page, app, user, "transfer-side-narrow");

  await pairedTransfer(owner, a, b);
  await page.setViewportSize({ width: 390, height: 800 });
  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const out = operationRows(page).filter({ hasText: OUT_LABEL });

  await expect(out.locator('[data-slot="operation-transfer"]')).toBeVisible();
  await expect(out.locator('[data-slot="operation-transfer"]')).toHaveText(`to ${B}`);
});

test("e2e (MCP): `lines search` writes `transfer to Account B` and `transfer from Account A`", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  const { owner, a, b } = await withAccounts(page, app, user, "transfer-side-mcp");

  await pairedTransfer(owner, a, b);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: (consent) => consent.getByRole("button", { name: "Allow read only" }).click(),
    scope: "read",
    clientId: mcpClientId,
  });

  const textOf = async (arguments_: Record<string, string>) => {
    const result = await client.callTool({ name: "lines", arguments: arguments_ });
    const [first] = result.content ?? [];
    const found = first?.type === "text" ? first.text : "";

    expect(result.isError === true, found).toBe(false);

    return found;
  };

  const searched = await textOf({ action: "search" });

  const written = (label: string) =>
    searched.split("\n").find((each) => each.includes(label)) ?? "";

  expect(written(OUT_LABEL)).toContain(`, transfer to ${B}`);
  expect(written(IN_LABEL)).toContain(`, transfer from ${A}`);

  const [, handle] = /line: (\S+)$/.exec(written(OUT_LABEL)) ?? [];

  expect(await textOf({ action: "show", line: handle ?? "" })).toContain(
    `Category: transfer to ${B}`,
  );
});
