import { randomInt } from "node:crypto";

import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  createAccount,
  enterInvestmentOperation,
  investmentsLayer,
  isinCheckDigit,
} from "@gousset/core";
import type { AccountStore, Investments, OperationInput } from "@gousset/core";
import { security } from "@gousset/db/schema/investments";
import { securityManualPrice } from "@gousset/db/schema/prices";
import type { UserData } from "@gousset/db/user-data";
import { Effect, Layer } from "effect";

import type { TestUser } from "../src/auth";
import { addUser, connectMcp, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #491, "How to verify": the accounts page counts an investment account at its value, its
// open positions at their latest prices with its cash, as the investments page does, not at its
// cash alone; a position without a price makes its value unknown; MCP's `accounts` `list` and
// `show` agree.
// Each test has a user of its own with the issue's invented example: Northbank PEA, kept by its
// lines, a deposit of 9,000.00 then two purchases that leave 52.14 of cash, its World Index ETF
// priced by hand at 8,791.92 and its Emerging Markets ETF at 304.75 (9,148.81 in all), beside a
// Livret A of 18,250.00. Every name, ISIN (country code XX, which no country has) and amount is
// invented; each user's ISINs are its own, so that no price another spec fetches values them.
//
// The MCP door reads today from the server's clock: every day here is past by then. The browser's
// pages read a fixed day (`fixDay`).

const TODAY = "2026-11-30";
const PEA = "Northbank PEA";
const WORLD = "World Index ETF";
const EMERGING = "Emerging Markets ETF";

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

/** An ISIN of this run's own, invented (country code XX), its check digit valid. */
function inventedIsin(): string {
  const rest = `XX${String(randomInt(1_000_000_000)).padStart(9, "0")}`;

  return `${rest}${isinCheckDigit(rest)}`;
}

/** The deposit, then a purchase of each fund, on ISINs of the user's own. */
const operations = (): ReadonlyArray<OperationInput> => [
  { ...NO_TRADE, kind: "deposit", bookedOn: "2026-11-02", amountMinor: 900_000 },
  {
    ...NO_TRADE,
    kind: "purchase",
    bookedOn: "2026-11-03",
    amountMinor: -850_000,
    isin: inventedIsin(),
    securityName: WORLD,
    quantity: "100",
    unitPrice: "85",
  },
  {
    ...NO_TRADE,
    kind: "purchase",
    bookedOn: "2026-11-04",
    amountMinor: -44_786,
    isin: inventedIsin(),
    securityName: EMERGING,
    quantity: "10",
    unitPrice: "44.786",
  },
];

/** One unit's price entered by hand, by fund: 100 × 87.9192 = 8,791.92; 10 × 30.475 = 304.75. */
const PRICES = new Map([
  [WORLD, "87.9192"],
  [EMERGING, "30.475"],
]);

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

/** A PEA named as the issue's, kept by its lines, at `institution`. */
const peaAt = (owner: string, institution: string) =>
  run(
    createAccount(owner, {
      name: PEA,
      choice: "pea",
      institution,
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 0,
      openedOn: "2026-11-02",
    }),
  );

/**
 * A user of the test's own with the Livret A and the PEA, its operations entered and, for the funds
 * `priced` names, their prices entered by hand; signed in.
 */
async function withPea(
  page: Page,
  app: { readonly baseURL: string },
  admin: TestUser,
  local: string,
  priced: ReadonlyArray<string>,
) {
  const person = await addUser(app.baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  await run(
    createAccount(owner, {
      name: "Livret A",
      choice: "livret_a",
      institution: "Riverside Bank",
      currency: "EUR",
      mode: "lines",
      openingBalanceMinor: 1_825_000,
      openedOn: "2026-01-05",
    }),
  );

  const pea = await peaAt(owner, "Northbank");

  for (const operation of operations()) {
    await run(enterInvestmentOperation(owner, pea.id, operation));
  }

  const securities = await data.asUser(owner, (transaction) =>
    transaction.select({ id: security.id, name: security.name }).from(security),
  );

  await data.asUser(owner, (transaction) =>
    transaction.insert(securityManualPrice).values(
      securities.flatMap(({ id, name }) => {
        const price = priced.includes(name) ? PRICES.get(name) : undefined;

        return price === undefined
          ? []
          : [{ userId: owner, securityId: id, day: "2026-11-27", price }];
      }),
    ),
  );

  await page.context().addCookies([...person.cookies]);

  return { owner };
}

const savingsGroup = (page: Page) => page.getByRole("region", { name: "Savings and investments" });

const peaRow = (page: Page) => savingsGroup(page).getByRole("link", { name: new RegExp(PEA) });

/** The row's figure, as written for screen readers: "€9,148.81". */
const rowAmount = (page: Page) => peaRow(page).locator('[data-slot="amount"] .sr-only');

test("Accounts page with an investment account holding positions priced in its currency: its row and the group total count the positions' value plus the cash, as the investments page does", async ({
  page,
  app,
  user,
}) => {
  await withPea(page, app, user, "honore-491", [WORLD, EMERGING]);
  await fixDay(page, TODAY);
  await visit(page, "/investments");

  const value = page.getByRole("region", { name: PEA }).locator('[data-slot="investment-value"]');

  await expect(value).toContainText("€9,148.81");

  await visit(page, "/accounts");

  await expect(rowAmount(page)).toHaveText("€9,148.81");
  // 18,250.00 + 9,148.81, in whole euros, in the group's heading and in its tile.
  await expect(savingsGroup(page).locator("header")).toContainText("€27,399");

  await expect(
    page
      .locator('[data-slot="accounts-totals"] > div > div')
      .filter({ hasText: "Savings and investments" }),
  ).toContainText("€27,399");
});

test("A position without a price: the row says the value is unknown rather than showing the cash as if it were the whole", async ({
  page,
  app,
  user,
}) => {
  await withPea(page, app, user, "hortense-491", [WORLD]);
  await fixDay(page, TODAY);
  await visit(page, "/accounts");

  await expect(peaRow(page)).toContainText("Value unknown");
  await expect(peaRow(page)).not.toContainText("€52.14");
  // Its cash alone counts in the totals, and the page says so.
  await expect(savingsGroup(page).locator("header")).toContainText("€18,302");
  await expect(page.locator('[data-slot="accounts-totals"]')).toContainText(
    "Northbank PEA counts at its cash alone in the totals: 1 position has no price in EUR.",
  );
});

test("Two investment accounts of one name, their values unknown: each note names its bank", async ({
  page,
  app,
  user,
}) => {
  const { owner } = await withPea(page, app, user, "hubertine-491", [WORLD]);
  const other = await peaAt(owner, "Riverside Bank");

  // The same operations on ISINs of their own, which nothing prices.
  for (const operation of operations()) {
    await run(enterInvestmentOperation(owner, other.id, operation));
  }

  await fixDay(page, TODAY);
  await visit(page, "/accounts");

  const totals = page.locator('[data-slot="accounts-totals"]');

  await expect(totals).toContainText("Northbank PEA (Northbank) counts at its cash alone");
  await expect(totals).toContainText("Northbank PEA (Riverside Bank) counts at its cash alone");
});

test("accounts list on the MCP door agrees with the page", async ({
  page,
  app,
  user,
  mcpClientId,
}) => {
  await withPea(page, app, user, "honorine-491", [WORLD, EMERGING]);

  const { client } = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: (consent) => consent.getByRole("button", { name: "Allow read only" }).click(),
    scope: "read write",
    clientId: mcpClientId,
  });

  const result = await client.callTool({ name: "accounts", arguments: { action: "list" } });
  const [answer] = result.content ?? [];
  const text = answer?.type === "text" ? answer.text : "";

  expect(result.isError, text).not.toBe(true);
  expect(text).toContain(
    "- Northbank PEA (Northbank), PEA: 9,148.81 EUR, its positions at their latest prices with its cash of 52.14 EUR;",
  );
  expect(text).toContain("Total: 27,398.81 EUR");

  const shown = await client.callTool({
    name: "accounts",
    arguments: { action: "show", name: PEA },
  });

  const [first] = shown.content ?? [];
  const detail = first?.type === "text" ? first.text : "";

  expect(shown.isError, detail).not.toBe(true);
  // The door's today is the server's: the day is left unchecked.
  expect(detail).toMatch(
    /Value at the end of \d{4}-\d{2}-\d{2}: 9,148\.81 EUR, its positions at their latest prices with its cash of 52\.14 EUR;/,
  );

  await fixDay(page, TODAY);
  await visit(page, "/accounts");

  await expect(rowAmount(page)).toHaveText("€9,148.81");
});
