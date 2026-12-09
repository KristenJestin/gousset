import { createHash } from "node:crypto";

import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  createAccount,
  enterInvestmentOperation,
  investmentsLayer,
} from "@gousset/core";
import type { AccountStore, Investments, OperationInput } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { institutionLogo, statementLine } from "@gousset/db/schema/ledger";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { solidPng } from "../src/pictures";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #482, "How to verify": a deposit's or a withdrawal's cash line reads as one in the lists of
// lines, its detail and MCP's `lines` `search`. A PEA at Northbroker, its logo set, kept by its
// lines; a transfer of 300.00 out of "Everyday account" on 2026-03-02, then a deposit of 300.00
// entered by hand, which pairs with it at once, and a withdrawal of 50.00 with nothing to pair.
// Each test has a user of its own. Every name and amount is invented.
//
// The MCP door reads today from the server's clock: March 2026 is past by then. The browser's pages
// read a fixed day (`fixDay`), so that the days are written without their year.

const TODAY = "2026-04-15";
const BROKER = "Northbroker";
const PEA = "PEA";
const CURRENT = "Everyday account";
const BANK_LABEL = "VIR S/ PEA 0000000000";
const UNPAIRED = "No transfer paired yet";

/** A logo made here: a 64 px square of one green. */
const LOGO = solidPng(64, [20, 110, 70]);

const BY_HAND = {
  valueOn: null,
  isin: null,
  securityName: null,
  securityCurrency: null,
  quantity: null,
  unitPrice: null,
  feesMinor: 0,
  label: null,
} as const;

const DEPOSIT: OperationInput = {
  ...BY_HAND,
  kind: "deposit",
  bookedOn: "2026-03-02",
  amountMinor: 30_000,
};

const WITHDRAWAL: OperationInput = {
  ...BY_HAND,
  kind: "withdrawal",
  bookedOn: "2026-03-09",
  amountMinor: -5000,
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

/** A user of the test's own with both accounts and these operations on the PEA, signed in. */
async function withPea(
  page: Page,
  app: { baseURL: string },
  admin: TestUser,
  local: string,
  operations: ReadonlyArray<OperationInput>,
) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const current = await run(
    createAccount(owner, {
      name: CURRENT,
      choice: "current",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 100_000,
      openedOn: "2026-03-01",
    }),
  );

  const pea = await run(
    createAccount(owner, {
      name: PEA,
      choice: "pea",
      institution: BROKER,
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 0,
      openedOn: "2026-03-01",
    }),
  );

  const broker = await data.institutionId(owner, BROKER);

  await data.asUser(owner, async (transaction) => {
    await transaction.insert(institutionLogo).values({
      institutionId: broker,
      userId: owner,
      mediaType: "image/png",
      content: LOGO,
      sha256: createHash("sha256").update(LOGO).digest("hex"),
    });

    await transaction.insert(statementLine).values({
      userId: owner,
      accountId: current.id,
      source: "manual",
      bookedOn: "2026-03-02",
      amountMinor: -30_000,
      label: BANK_LABEL,
    });
  });

  for (const operation of operations) {
    await run(enterInvestmentOperation(owner, pea.id, operation));
  }

  await page.context().addCookies([...person.cookies]);

  return { accountId: pea.id, logo: new RegExp(`/api/institutions/${broker}/logo\\?v=`) };
}

const operationRows = (page: Page) =>
  page.getByRole("list", { name: "Operations" }).getByRole("listitem");

test('e2e: a deposit of 300.00 entered by hand and paired shows "Deposit", the broker\'s avatar, "from Everyday account" and the transfer in the category\'s place', async ({
  page,
  app,
  user,
}) => {
  const { accountId, logo } = await withPea(page, app, user, "deposit-line-paired", [DEPOSIT]);

  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const row = operationRows(page).filter({ hasText: "Deposit" });

  await expect(row.locator('[data-slot="operation-transfer"]')).toHaveText(`from ${CURRENT}`);
  await expect(row.locator('[data-slot="operation-avatar"] img')).toHaveAttribute("src", logo);

  // In the category's column, which a narrow list hides: the words under the name stay.
  await expect(row.locator('[data-slot="operation-transfer-mark"]')).toHaveText("Transfer");

  await row.getByRole("button").click();

  const sheet = page.getByRole("dialog");

  await expect(sheet.getByRole("heading", { name: "Deposit" })).toBeVisible();
  await expect(sheet.locator('[data-slot="line-cash-transfer"]')).toHaveText(`from ${CURRENT}`);
  await expect(sheet.locator('[data-slot="line-broker"]')).toContainText(BROKER);
  await expect(sheet.locator('[data-slot="line-transfer"]')).toContainText(
    `Transfer from ${CURRENT}`,
  );
  await expect(sheet.locator('[data-slot="line-category"]')).toHaveCount(0);
  await expect(sheet.locator('[data-slot="line-merchant"]')).toHaveCount(0);

  // An investment account's page lists no lines since #509 (decision 10): its operations are
  // on Investments, its lines in Operations, read above.
  await visit(page, `/accounts/${accountId}`);
  await expect(page.locator('[data-slot="account-months"]')).toHaveCount(0);
});

test('e2e: a withdrawal of 50.00 with no transfer to pair reads "Withdrawal" and says no transfer is paired yet', async ({
  page,
  app,
  user,
}) => {
  const { accountId, logo } = await withPea(page, app, user, "deposit-line-alone", [WITHDRAWAL]);

  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const row = operationRows(page).filter({ hasText: "Withdrawal" });

  await expect(row.locator('[data-slot="operation-transfer"]')).toHaveText(UNPAIRED);
  await expect(row.locator('[data-slot="operation-avatar"] img')).toHaveAttribute("src", logo);
  await expect(row.locator('[data-slot="operation-transfer-mark"]')).toHaveCount(0);

  await row.getByRole("button").click();

  const sheet = page.getByRole("dialog");

  await expect(sheet.getByRole("heading", { name: "Withdrawal" })).toBeVisible();
  await expect(sheet.locator('[data-slot="line-cash-transfer"]')).toHaveText(UNPAIRED);
  await expect(sheet.locator('[data-slot="line-broker"]')).toContainText(BROKER);
  // It counts in its month until paired: its category is there to change.
  await expect(sheet.locator('[data-slot="line-category"]')).toBeVisible();

  // An investment account's page lists no lines since #509 (decision 10): its operations are
  // on Investments, its lines in Operations, read above.
  await visit(page, `/accounts/${accountId}`);
  await expect(page.locator('[data-slot="account-months"]')).toHaveCount(0);
});

test("e2e (MCP): `lines search` on the PEA writes both rows the same way", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  await withPea(page, app, user, "deposit-line-mcp", [DEPOSIT, WITHDRAWAL]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: (consent) => consent.getByRole("button", { name: "Allow read only" }).click(),
    scope: "read",
    clientId: mcpClientId,
  });

  const result = await client.callTool({
    name: "lines",
    arguments: { action: "search", account: PEA },
  });

  const [first] = result.content ?? [];
  const found = first?.type === "text" ? first.text : "";

  expect(result.isError === true, found).toBe(false);
  expect(found).toContain(`deposit (operation), transfer from ${CURRENT}; line: `);
  expect(found).toContain("withdrawal (operation), no transfer paired yet, in ");
  expect(found).not.toContain("(no label)");
});
