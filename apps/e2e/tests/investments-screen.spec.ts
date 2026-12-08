import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  Today,
  createAccount,
  enterHandPrice,
  enterInvestmentOperation,
  handPricesLayer,
  investmentAccounts,
  investmentsLayer,
  isinCheckDigit,
} from "@gousset/core";
import type { AccountStore, HandPrices, Investments } from "@gousset/core";
import { securityManualPrice } from "@gousset/db/schema/prices";
import type { UserData } from "@gousset/db/user-data";
import { Effect, Layer } from "effect";

import { BALANCE_PEA, balancePea } from "../src/balance-pea";
import { GLANCE_DAY, GLANCE_PEA, glancePea } from "../src/glance-pea";
import { onPhone } from "../src/frame";
import { addUser, expect, fixDay, personOfItsOwn, test, visit } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #511: the investments screen as the 1.0 wireframes draw it
// (docs/prototypes/1.0/04-investments.html), one scenario per numbered decision of its panel that a
// test can see, at 1440 and on a phone (the phone's project runs in the full matrix). Each test
// has a user of its own; every name, ISIN and amount is invented (ISINs in the country code XX).

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** The day the page reads as today: after the seeded September and October 2026. */
const TODAY = "2026-11-15";

/** A user of the test's own, seeded with the made-up months or not, signed in on `day`. */
async function personOn(
  page: Page,
  app: { readonly baseURL: string },
  user: Parameters<typeof addUser>[1],
  local: string,
  options: { readonly seeded: boolean; readonly day: string },
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  if (options.seeded) {
    await data.seed(owner);
  }

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, options.day);

  return owner;
}

/** Runs the investments' writes on the worker's database, `TODAY` as today. */
const run = <A, E>(
  effect: Effect.Effect<A, E, Investments | AccountStore | HandPrices | UserData>,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(investmentsLayer, DatabaseAccountStore, handPricesLayer).pipe(
          Layer.provideMerge(data.layer),
        ),
      ),
      Effect.provideService(Today, { day: Effect.succeed(TODAY) }),
    ),
  );

/** The invented fund of the two-year PEA, its ISIN valid. */
const FUND = `XX${"511000001"}${isinCheckDigit("XX511000001")}`;

/**
 * A PEA of the user's own kept by its lines over two years: 1,000.00 EUR in on 15 November 2024,
 * all of it in 10 units of an invented fund at 100.00 EUR, priced 100.00 EUR that day and 121.00
 * EUR on `TODAY`. Worth 1,210.00 EUR, 210.00 EUR more than what was put in, 10.0% a year over two
 * years; its value is told from its first day, so its chart runs over 2025 and 2026.
 */
async function twoYearPea(owner: string): Promise<string> {
  const start = "2024-11-15";

  const created = await run(
    createAccount(owner, {
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      name: "Two-year PEA",
      choice: "pea",
      openingBalanceMinor: 0,
      openedOn: start,
    }),
  );

  const operation = (kind: "deposit" | "purchase", amountMinor: number) =>
    run(
      enterInvestmentOperation(owner, created.id, {
        kind,
        bookedOn: start,
        amountMinor,
        isin: kind === "purchase" ? FUND : null,
        securityName: kind === "purchase" ? "Invented Long Horizon Global Equity Fund" : null,
        quantity: kind === "purchase" ? "10" : null,
        unitPrice: kind === "purchase" ? "100" : null,
        feesMinor: 0,
        valueOn: null,
        securityCurrency: null,
        label: null,
      }),
    );

  await operation("deposit", 100_000);
  await operation("purchase", -100_000);

  const accounts = await run(investmentAccounts(owner));

  const security = accounts
    .find((each) => each.id === created.id)
    ?.positions.find((each) => each.security.isin === FUND)?.security;

  if (security === undefined) {
    throw new Error("The two-year PEA holds no fund.");
  }

  await run(enterHandPrice(owner, security.id, { day: start, price: "100" }));
  await run(enterHandPrice(owner, security.id, { day: TODAY, price: "121" }));

  return created.id;
}

/** The first block of an account: its headline and its chart. */
const headlineOf = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true }).locator('[data-slot="investment-headline"]');

test("1. One headline, the value, and what explains it in one line: the same value as Accounts", async ({
  page,
  app,
  user,
}) => {
  const owner = await personOn(page, app, user, "screen-headline", {
    seeded: false,
    day: GLANCE_DAY,
  });

  await glancePea(data, owner);
  await visit(page, "/investments");

  const headline = headlineOf(page, GLANCE_PEA);

  await expect(headline).toContainText(`Value · ${GLANCE_PEA}€812.30`);
  await expect(headline).toContainText("€62.30 more than the €750.00 you put in");
  // One figure large: the value, once; no figure at cost, no tile of cash.
  await expect(headline.locator('[data-slot="amount"]')).toHaveCount(1);
  await expect(page.getByText("Total at cost")).toHaveCount(0);

  // The same value on the accounts page, where the user arrives from (#491).
  await visit(page, "/accounts");
  await expect(
    page
      .getByRole("link", { name: new RegExp(GLANCE_PEA) })
      .locator('[data-slot="amount"] .sr-only')
      .first(),
  ).toHaveText("€812.30");
});

test("2. The return says its period", async ({ page, app, user }) => {
  // Issue #370's PEA: 24 transfers a month apart from 1 January 2024, 2,640.00 EUR noted on 1
  // January 2026: 9.4% a year over two years, never "a year, since".
  const owner = await personOn(page, app, user, "screen-period", { seeded: false, day: TODAY });

  await balancePea(data, owner);
  await visit(page, "/investments");

  const headline = headlineOf(page, BALANCE_PEA);

  await expect(headline).toContainText("Return +9.4% a year, over 2 years");
  await expect(headline).not.toContainText("A year, since");
});

test("3. The chart has figures and years", async ({ page, app, user }) => {
  const owner = await personOn(page, app, user, "screen-chart", { seeded: false, day: TODAY });

  await twoYearPea(owner);
  await visit(page, "/investments");

  const chart = page.getByRole("figure", {
    name: "Value of Two-year PEA over time, with its net contributions",
  });

  await expect(chart).toContainText("Since Nov 15, 2024");
  // Each line named with its last figure; the value in the ink, what was put in dashed.
  await expect(chart.getByRole("list")).toContainText("value, €1,210.00");
  await expect(chart.getByRole("list")).toContainText("put in, net, €1,000.00");
  await expect(chart.locator('path[stroke="var(--chart-1)"]').first()).toBeVisible();
  // Counted, not "visible": all put in on one day draws a flat line, a box of no height that
  // Playwright reads as hidden.
  await expect(chart.locator('path[stroke="var(--chart-4)"][stroke-dasharray="4 3"]')).toHaveCount(
    1,
  );
  await expect(chart.locator('path[stroke="var(--chart-4)"]:not([stroke-dasharray])')).toHaveCount(
    0,
  );
  // Euros on its axis, from €0; the year written where each begins.
  await expect(chart.locator('[data-slot="money-axis"] text').first()).toHaveText("€0");
  await expect(chart.locator('[data-slot="axis-year"]')).toHaveText(["2024", "2025", "2026"]);

  // The headline says the return over its period, its gain's parts and its prices' day.
  const headline = headlineOf(page, "Two-year PEA");

  await expect(headline).toContainText("Return +10.0% a year, over 2 years");
  await expect(headline).toContainText("Prices of Nov 15, entered by hand");
});

test('4. "By security" joins the positions', async ({ page, app, user }) => {
  const owner = await personOn(page, app, user, "screen-positions", { seeded: false, day: TODAY });

  await twoYearPea(owner);
  await visit(page, "/investments");

  const table = page.getByRole("table", { name: "Positions of Two-year PEA" });
  const fund = table.getByRole("row").filter({ hasText: "Invented Long Horizon" });
  const name = fund.locator('[data-slot="position-name"]');

  // Its name whole; no list of securities apart.
  await expect(name).toHaveText("Invented Long Horizon Global Equity Fund");
  expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  await expect(page.locator('[data-slot="position-split"]')).toHaveCount(0);
  await expect(page.getByText("By security")).toHaveCount(0);
  await expect(fund).toContainText("€1,210.00");
  await expect(fund).toContainText("+€210.00");

  if (onPhone(page)) {
    // On a phone: the position, its value and its gain; the bar from a large screen up.
    await expect(fund.locator('[data-slot="position-share"]')).toBeHidden();
    await expect(table.getByRole("columnheader", { name: "Average cost" })).toBeHidden();
  } else {
    // Its share of the value as a bar in its row (all of it: its cash went into the fund), its
    // average cost to the cent, its price with that price's day.
    await expect(fund.locator('[data-slot="position-share"]')).toBeVisible();
    await expect(fund).toContainText("100.0% of the value");
    await expect(fund).toContainText("€100.00");
    await expect(fund).toContainText("€121.00");
    await expect(fund).toContainText("Nov 15, by hand");
  }
});

test("5. Operations paged by month", async ({ page, app, user }) => {
  // The made-up September and October 2026, read on 15 November: November has none yet, October
  // is open, September one row that opens in place.
  await personOn(page, app, user, "screen-operations", { seeded: true, day: TODAY });
  await visit(page, "/investments");

  const operations = page.getByRole("region", { name: "Operations of Northbank PEA" });

  await expect(operations).toContainText("November 2026none yet");

  const october = operations.getByRole("region", { name: "October 2026" });

  await expect(october.getByRole("listitem").first()).toBeVisible();
  await expect(
    october.getByRole("listitem").filter({ hasText: "Purchase · " }).first(),
  ).toContainText(/Purchase · [\d.]+ units?(World Index|Emerging Markets) ETF/);

  const september = operations.getByRole("button", { name: /September 2026/ });

  await expect(september).toContainText(/\d+ operations?/);
  await expect(september).toHaveAttribute("aria-expanded", "false");
  await expect(
    operations.getByRole("region", { name: "September 2026" }).getByRole("listitem"),
  ).toHaveCount(0);

  // Opened, its operations are read and shown under it, newest first.
  await september.click();
  await expect(september).toHaveAttribute("aria-expanded", "true");
  await expect(
    operations.getByRole("region", { name: "September 2026" }).getByRole("listitem").first(),
  ).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(0);
});

test("5. A month opened is read again after a write", async ({ page, app, user }) => {
  await personOn(page, app, user, "screen-reread", { seeded: true, day: TODAY });
  await visit(page, "/investments");

  const operations = page.getByRole("region", { name: "Operations of Northbank PEA" });
  const september = operations.getByRole("region", { name: "September 2026" });

  await operations.getByRole("button", { name: /September 2026/ }).click();
  await expect(september.getByRole("listitem").first()).toBeVisible();

  const before = await september.getByRole("listitem").count();

  // A purchase dated in the month already open.
  await page.getByRole("button", { name: "Add an operation" }).click();

  const dialog = page.getByRole("dialog", { name: "Add an operation" });

  const booked = dialog.getByRole("textbox", { name: "Day", exact: true });

  await booked.fill("09/29/2026");
  await booked.press("Tab");
  await dialog.getByRole("textbox", { name: "ISIN" }).fill(FUND);
  await dialog.getByRole("textbox", { name: "Security's name" }).fill("Invented Fund");
  await dialog.getByRole("textbox", { name: "Quantity" }).fill("1");
  await dialog.getByRole("textbox", { name: "Unit price" }).fill("10");
  await dialog.getByRole("textbox", { name: "Amount" }).fill("10");
  await dialog.getByRole("button", { name: "Add the operation" }).click();

  // The month stays open, with its rows and the new one.
  await expect(september.getByRole("listitem")).toHaveCount(before + 1);
  await expect(september.getByRole("listitem").filter({ hasText: "Invented Fund" })).toBeVisible();
});

test("6. Without a price, no value is drawn", async ({ page, app, user }) => {
  const owner = await personOn(page, app, user, "screen-no-price", { seeded: true, day: TODAY });

  // The made-up PEA with neither of its two ETFs priced: the harness's seed enters one by hand.
  await data.asUser(owner, (each) => each.delete(securityManualPrice));
  await visit(page, "/investments");

  const headline = headlineOf(page, "Northbank PEA");

  await expect(headline).toContainText("Put in, net · Northbank PEA");
  await expect(headline).toContainText(/Value not known yet: 2 positions have no price in EUR\./);
  await expect(headline).not.toContainText("Value · ");

  const chart = page.getByRole("figure", {
    name: "Value of Northbank PEA over time, with its net contributions",
  });

  // What was put in alone, and when the value starts; no value line.
  await expect(chart.getByRole("list").getByRole("listitem")).toHaveCount(1);
  await expect(chart.getByRole("list")).toContainText("put in, net, ");
  await expect(chart.locator('path[stroke="var(--chart-4)"]').first()).toBeVisible();
  await expect(chart.locator('path[stroke="var(--chart-1)"]')).toHaveCount(0);
  await expect(chart).toContainText("The value line starts once each position has a price.");

  // No value, no share, never the cost in its place.
  const table = page.getByRole("table", { name: "Positions of Northbank PEA" });

  await expect(table.getByRole("row").filter({ hasText: "World Index ETF" })).toContainText(
    "No price",
  );
  await expect(table).not.toContainText("at cost");

  // "Enter prices", the main action, opens the price of the first position without one.
  await headline.getByRole("button", { name: "Enter prices" }).click();

  const sheet = page.getByRole("dialog", { name: "Enter a price" });

  await expect(sheet).toContainText("Emerging Markets ETF");
});
