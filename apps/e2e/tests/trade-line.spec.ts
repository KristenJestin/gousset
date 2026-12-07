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
import { institutionLogo } from "@gousset/db/schema/ledger";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { solidPng } from "../src/pictures";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #455, "How to verify": a trade's cash line reads as the trade in the lists of lines, its
// detail and MCP's `lines` `search`. A PEA at Northbroker, its logo set, kept by its lines: a
// deposit, then the issue's purchase of 20 units on 2026-03-12 for 122.00, a sale and a dividend.
// Each test has a user of its own. Every name, ISIN (country code XX, which no country has) and
// amount is invented.
//
// The MCP door reads today from the server's clock: March 2026 is past by then. The browser's pages
// read a fixed day (`fixDay`), so that the days are written without their year.

const TODAY = "2026-04-15";
const BROKER = "Northbroker";
const PEA = "PEA";
const FUND = "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC";
const MARK = "Investment: counts in no month's figure";

/** A logo made here: a 64 px square of one green. */
const LOGO = solidPng(64, [20, 110, 70]);

const NO_TRADE = {
  valueOn: null,
  isin: null,
  securityName: null,
  securityCurrency: null,
  quantity: null,
  unitPrice: null,
  feesMinor: 0,
  label: null,
} as const;

const ON_FUND = { ...NO_TRADE, isin: "XX0000000002", securityName: FUND } as const;

const OPERATIONS: ReadonlyArray<OperationInput> = [
  {
    ...NO_TRADE,
    kind: "deposit",
    bookedOn: "2026-03-02",
    amountMinor: 50_000,
    label: "VERSEMENT",
  },
  {
    ...ON_FUND,
    kind: "purchase",
    bookedOn: "2026-03-12",
    amountMinor: -12_200,
    quantity: "20",
    unitPrice: "6.10",
  },
  {
    ...ON_FUND,
    kind: "sale",
    bookedOn: "2026-03-20",
    amountMinor: 3200,
    quantity: "5",
    unitPrice: "6.40",
  },
  { ...ON_FUND, kind: "dividend", bookedOn: "2026-03-27", amountMinor: 840 },
];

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

/** A user of the test's own with the PEA at Northbroker and its four operations, signed in. */
async function withPea(page: Page, app: { baseURL: string }, admin: TestUser, local: string) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  const pea = await run(
    createAccount(owner, {
      name: PEA,
      choice: "pea",
      institution: BROKER,
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 0,
      openedOn: "2026-03-02",
    }),
  );

  const broker = await data.institutionId(owner, BROKER);

  await data.asUser(owner, (transaction) =>
    transaction.insert(institutionLogo).values({
      institutionId: broker,
      userId: owner,
      mediaType: "image/png",
      content: LOGO,
      sha256: createHash("sha256").update(LOGO).digest("hex"),
    }),
  );

  for (const operation of OPERATIONS) {
    await run(enterInvestmentOperation(owner, pea.id, operation));
  }

  await page.context().addCookies([...person.cookies]);

  return { accountId: pea.id, logo: new RegExp(`/api/institutions/${broker}/logo\\?v=`) };
}

test('e2e: the invented purchase reads "Purchase · 20 units" with the broker\'s look and "Investment"; a sale and a dividend the same with their words', async ({
  page,
  app,
  user,
}) => {
  const { accountId, logo } = await withPea(page, app, user, "trade-line-web");

  await fixDay(page, TODAY);
  await visit(page, "/operations");

  const rows = page.getByRole("list", { name: "Operations" }).getByRole("listitem");

  for (const words of ["Purchase · 20 units", "Sale · 5 units", "Dividend"]) {
    const row = rows.filter({ hasText: words });

    await expect(row).toContainText(FUND);
    await expect(row.locator('[data-slot="operation-avatar"] img')).toHaveAttribute("src", logo);
    await expect(row.getByRole("img", { name: MARK, exact: true })).toHaveText("Investment");
    // No category of the user's: nothing to filter by.
    await expect(row.getByRole("link", { name: "Investment" })).toHaveCount(0);
  }

  // A deposit moves nothing inside the account: it reads as one (#482), never as an investment.
  const deposit = rows.filter({ hasText: "Deposit" });

  await expect(deposit).toBeVisible();
  await expect(deposit.getByRole("img", { name: MARK, exact: true })).toHaveCount(0);

  // The detail says the same, and leads to the position.
  await rows.filter({ hasText: "Purchase · 20 units" }).getByRole("button").click();

  const sheet = page.getByRole("dialog");

  await expect(sheet.getByRole("heading", { name: "Purchase · 20 units" })).toBeVisible();
  await expect(sheet.locator('[data-slot="line-security"]')).toHaveText(FUND);
  await expect(sheet.locator('[data-slot="line-trade"]')).toContainText("Investment");
  await expect(sheet.locator('[data-slot="line-trade"]')).toContainText(
    "it counts in no month's figure",
  );
  await expect(sheet.locator('[data-slot="line-broker"]')).toContainText(BROKER);
  await expect(sheet.locator('[data-slot="line-broker"] img')).toHaveAttribute("src", logo);
  await expect(sheet.locator('[data-slot="line-category"]')).toHaveCount(0);
  await expect(sheet.locator('[data-slot="line-merchant"]')).toHaveCount(0);

  await sheet.getByRole("link", { name: "See the position" }).click();
  await expect(page).toHaveURL(new RegExp(`/investments\\?account=${accountId}`));
  await expect(page.getByRole("heading", { name: "Investments", level: 1 })).toBeVisible();

  // The account's own list of lines reads them the same way.
  await visit(page, `/accounts/${accountId}`);

  const lines = page.locator('[data-slot="account-lines"] li');
  const purchase = lines.filter({ hasText: "Purchase · 20 units" });

  await expect(purchase).toContainText(FUND);
  await expect(lines.filter({ hasText: "Sale · 5 units" })).toContainText(FUND);
  await expect(lines.filter({ hasText: "Dividend" })).toContainText(FUND);

  // A phone gives up the broker's avatar and the word, for the label's room.
  if ((page.viewportSize()?.width ?? 0) >= 640) {
    await expect(purchase.locator('[data-slot="account-line-avatar"] img')).toHaveAttribute(
      "src",
      logo,
    );
    await expect(purchase.getByRole("img", { name: MARK, exact: true })).toBeVisible();
  }
});

test("e2e (MCP): `lines search` on the PEA names the operation", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  await withPea(page, app, user, "trade-line-mcp");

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

  const counted = "(operation, counts in no month); line: ";

  expect(found).toContain(`purchase of 20 ${FUND} ${counted}`);
  expect(found).toContain(`sale of 5 ${FUND} ${counted}`);
  expect(found).toContain(`dividend of ${FUND} ${counted}`);
  // The deposit moves nothing inside the account: it counts as any line does (#482).
  expect(found).toContain("deposit (operation), no transfer paired yet");
});
