import { randomInt } from "node:crypto";

import type { Locator, Page } from "@playwright/test";
import {
  DEFAULT_PRICE_SOURCE,
  DatabaseAccountStore,
  PriceStore,
  changePriceSettings,
  createAccount,
  enterInvestmentOperation,
  fakePriceSource,
  fetchPrices,
  investmentAccounts,
  investmentsLayer,
  isinCheckDigit,
} from "@gousset/core";
import type { AccountStore, Investments } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { madeUpMonth } from "@gousset/fixture";
import { Effect, Layer } from "effect";

import { BALANCE_PEA, balancePea } from "../src/balance-pea";
import { GLANCE_DAY, GLANCE_PEA, glancePea } from "../src/glance-pea";
import { onPhone } from "../src/frame";
import {
  addUser,
  animationsDone,
  expect,
  expectAccessible,
  fixDay,
  fullMotion,
  personOfItsOwn,
  test,
  visit,
} from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #250, part 3: the investments page (docs/wireframes, screen 4), at cost, with operations
// entered, corrected and deleted by hand. Each test has a user of its own, seeded with the made-up
// September and October 2026 (`packages/fixture`), whose Northbank PEA receives a deposit a month,
// buys two ETFs and pays a custody fee; its ISINs are in the country code XX, which no country has.
// Issue #251: each position at its latest price, after the price job's fetch on a fake source, the
// price entered by hand, and the installation's price settings; the funds priced are invented, each
// test's own, so that no other test's prices meet them. Issue #252: an account's net contributions,
// gain and annualised return, and the returns over all accounts, against figures computed by hand.
// Issue #370: the same figures for an account kept by its balance, from its transfers and its last
// noted balance. Issue #399: an account at a glance, its value once, the chart of its value over
// time and its envelope's two bars.

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** The seeded months; the page reads them on a day after both. */
const SEEDED = ["2026-09", "2026-10"];
const TODAY = "2026-11-15";

const WORLD_INDEX = "XX0000000002";

/** A user of the test's own, seeded or not, signed in on `page` on `TODAY`; their owner id. */
async function personOn(
  page: Page,
  app: { readonly baseURL: string },
  user: Parameters<typeof addUser>[1],
  local: string,
  seeded = true,
) {
  const person = await addUser(app.baseURL, user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  if (seeded) {
    await data.seed(owner);
  }

  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);

  return owner;
}

const euros = new Intl.NumberFormat("en", { style: "currency", currency: "EUR" });

/** An amount as the page writes it in English, its minus a true one. */
const eur = (minor: number) => euros.format(minor / 100).replace("-", "−");

/** Ten-thousandths of a unit as the page writes a quantity in English. */
const units = (tenThousandths: number) =>
  new Intl.NumberFormat("en", { maximumFractionDigits: 4 }).format(tenThousandths / 10_000);

/** What the seed put on the PEA: its cash, and the World Index ETF's units and cost. */
function seededPea() {
  const lines = SEEDED.flatMap((month) => madeUpMonth(month).lines).filter(
    (line) => line.accountId === "pea",
  );

  const world = lines.filter(
    (line) => line.operation?.kind === "purchase" && line.operation.isin === WORLD_INDEX,
  );

  return {
    cashMinor: lines.reduce((sum, line) => sum + line.amountMinor, 0),
    worldTenThousandths: world.reduce(
      (sum, line) => sum + Math.round(Number(line.operation?.quantity ?? "0") * 10_000),
      0,
    ),
    worldCostMinor: world.reduce((sum, line) => sum - line.amountMinor, 0),
  };
}

/** The positions: a table on a wide screen, a list of cards on a phone. */
const positions = (page: Page) =>
  page.getByRole(onPhone(page) ? "list" : "table", { name: "Positions of Northbank PEA" });

/** A position's row, or its card on a phone, by its security's name. */
function positionOf(page: Page, name: string) {
  const role = onPhone(page) ? "listitem" : "row";

  return positions(page).getByRole(role).filter({ hasText: name });
}

const operations = (page: Page) => page.getByRole("list", { name: "Operations of Northbank PEA" });

/** The page's sentence saying what was done. */
const said = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

const worldRow = (page: Page) => positionOf(page, "World Index ETF");

/** Enters a purchase of the World Index ETF through the form. */
async function enterPurchase(
  page: Page,
  values: { quantity: string; unitPrice: string; amount: string; fees?: string; isin?: string },
) {
  await page.getByRole("button", { name: "Add an operation" }).click();

  const dialog = page.getByRole("dialog", { name: "Add an operation" });

  await dialog.getByRole("textbox", { name: "ISIN" }).fill(values.isin ?? WORLD_INDEX);
  await dialog.getByRole("textbox", { name: "Quantity" }).fill(values.quantity);
  await dialog.getByRole("textbox", { name: "Unit price" }).fill(values.unitPrice);
  await dialog.getByRole("textbox", { name: "Amount" }).fill(values.amount);

  if (values.fees !== undefined) {
    await dialog.getByRole("textbox", { name: "Fees" }).fill(values.fees);
  }

  await dialog.getByRole("button", { name: "Add the operation" }).click();

  return dialog;
}

test("the PEA's positions show at cost, with its cash", async ({ page, app, user }) => {
  await personOn(page, app, user, "noemie");
  await visit(page, "/investments");

  const pea = seededPea();
  const figures = page.getByRole("region", { name: "Northbank PEA" });

  await expect(figures).toContainText("PEA");
  await expect(figures).toContainText("Northbank");
  await expect(figures).toContainText(`Cash${eur(pea.cashMinor)}`);

  await expect(worldRow(page)).toContainText(WORLD_INDEX);
  await expect(worldRow(page)).toContainText(units(pea.worldTenThousandths));
  await expect(worldRow(page)).toContainText(eur(pea.worldCostMinor));
  await expect(positionOf(page, "Emerging Markets ETF")).toBeVisible();
  await expect(positionOf(page, "Cash").last()).toContainText(eur(pea.cashMinor));

  // The operations, newest first: the custody fee closes October; the deposit is told apart from
  // the purchases it paid for.
  const listed = operations(page).getByRole("listitem");

  await expect(listed.first()).toHaveAttribute("data-kind", "fee");
  await expect(listed.filter({ hasText: "Deposit" }).first()).toContainText(
    "between your accounts",
  );
  await expect(listed.filter({ hasText: "Purchase" }).first()).toContainText(
    /units of (World Index|Emerging Markets) ETF/,
  );
});

test("a purchase entered by hand updates its position", async ({ page, app, user }) => {
  await personOn(page, app, user, "anatole");
  await visit(page, "/investments");

  const pea = seededPea();

  const dialog = await enterPurchase(page, {
    quantity: "1,5",
    unitPrice: "100",
    amount: "150.99",
    fees: "0.99",
  });

  await expect(dialog).toBeHidden();
  await expect(said(page, "Operation added: Purchase")).toBeVisible();
  await expect(worldRow(page)).toContainText(units(pea.worldTenThousandths + 15_000));
  await expect(worldRow(page)).toContainText(eur(pea.worldCostMinor + 15_099));
  await expect(page.getByRole("region", { name: "Northbank PEA" })).toContainText(
    `Cash${eur(pea.cashMinor - 15_099)}`,
  );

  const entered = operations(page).getByRole("listitem").first();

  await expect(entered).toContainText("Purchase");
  await expect(entered).toContainText("1.5 units of World Index ETF");
  await expect(entered).toContainText(eur(-15_099));
});

test("a purchase's quantity, price and fees fill its amount; one typed otherwise is kept", async ({
  page,
  app,
  user,
}) => {
  await personOn(page, app, user, "gaspard");
  await visit(page, "/investments");

  const pea = seededPea();

  await page.getByRole("button", { name: "Add an operation" }).click();

  const dialog = page.getByRole("dialog", { name: "Add an operation" });
  const amount = dialog.getByRole("textbox", { name: "Amount" });
  const fees = dialog.getByRole("textbox", { name: "Fees" });

  await dialog.getByRole("textbox", { name: "ISIN" }).fill(WORLD_INDEX);
  await dialog.getByRole("textbox", { name: "Quantity" }).fill("2,2");
  await expect(amount).toHaveValue("");
  await dialog.getByRole("textbox", { name: "Unit price" }).fill("152.05");
  // 2.2 × 152.05, exact; then the fees on top.
  await expect(amount).toHaveValue("334.51");
  await fees.fill("0.99");
  await expect(amount).toHaveValue("335.50");
  await expect(dialog.getByText(/gives/)).toHaveCount(0);

  // The broker's own rounding: kept, and the difference said, not refused.
  await amount.fill("335.12");
  await expect(amount).toHaveAccessibleDescription(/Quantity × price \+ fees gives €335\.50\./);
  await fees.fill("0.98");
  await expect(amount).toHaveValue("335.12");
  await expect(dialog.getByText("Quantity × price + fees gives €335.49.")).toBeVisible();

  await dialog.getByRole("button", { name: "Add the operation" }).click();
  await expect(dialog).toBeHidden();
  await expect(said(page, "Operation added: Purchase")).toBeVisible();
  await expect(operations(page).getByRole("listitem").first()).toContainText(eur(-33_512));
  await expect(worldRow(page)).toContainText(eur(pea.worldCostMinor + 33_512));
});

test("correcting a purchase and deleting it", async ({ page, app, user }) => {
  await personOn(page, app, user, "berthe");
  await visit(page, "/investments");

  const pea = seededPea();

  await expect(
    await enterPurchase(page, { quantity: "1", unitPrice: "100", amount: "100" }),
  ).toBeHidden();

  const entered = operations(page).getByRole("listitem").first();

  await entered.getByRole("button", { name: "Correct this operation" }).click();

  const correct = page.getByRole("dialog", { name: "Correct the operation" });

  await expect(correct.getByRole("textbox", { name: "Quantity" })).toHaveValue("1");
  await correct.getByRole("textbox", { name: "Quantity" }).fill("2");
  await correct.getByRole("textbox", { name: "Amount" }).fill("200");
  await correct.getByRole("button", { name: "Save" }).click();
  await expect(correct).toBeHidden();

  await expect(said(page, "Operation corrected: Purchase")).toBeVisible();
  await expect(entered).toContainText("2 units of World Index ETF");
  await expect(worldRow(page)).toContainText(units(pea.worldTenThousandths + 20_000));
  await expect(worldRow(page)).toContainText(eur(pea.worldCostMinor + 20_000));

  await entered.getByRole("button", { name: "Delete this operation" }).click();

  const confirm = page.getByRole("alertdialog", { name: "Delete this operation?" });

  await expect(confirm).toContainText(eur(-20_000));
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(confirm).toBeHidden();

  await expect(said(page, "Operation deleted: Purchase")).toBeVisible();
  await expect(worldRow(page)).toContainText(units(pea.worldTenThousandths));
  await expect(worldRow(page)).toContainText(eur(pea.worldCostMinor));
  await expect(operations(page).getByRole("listitem").first()).toHaveAttribute("data-kind", "fee");
});

test("an invalid ISIN is refused in words, under its field", async ({ page, app, user }) => {
  await personOn(page, app, user, "casimir");
  await visit(page, "/investments");

  // The check digit of XX000000000 is 2: a 3 is a typo.
  const dialog = await enterPurchase(page, {
    quantity: "1",
    unitPrice: "100",
    amount: "100",
    isin: "XX0000000003",
  });

  const isin = dialog.getByRole("textbox", { name: "ISIN" });

  await expect(dialog.getByText(/This is not an ISIN/)).toBeVisible();
  await expect(isin).toHaveAttribute("aria-invalid", "true");
  await expectAccessible(page);

  // Typing again takes the refusal away; the right ISIN is accepted.
  await isin.fill(WORLD_INDEX);
  await expect(dialog.getByText(/This is not an ISIN/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Add the operation" }).click();
  await expect(dialog).toBeHidden();
});

test("the investments page on a phone: the positions and the operations fit its width", async ({
  page,
  app,
  user,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await personOn(page, app, user, "delphine");
  await visit(page, "/investments");

  await expect(worldRow(page)).toBeVisible();
  // On a phone each position is a card: its ISIN under its name, then a line each for its units,
  // its cost, its price and its value; no table.
  await expect(page.getByRole("table")).toBeHidden();
  await expect(worldRow(page).getByText(WORLD_INDEX)).toBeVisible();

  for (const line of ["Units", "Cost", "Price", "Value"]) {
    await expect(worldRow(page).getByRole("term").filter({ hasText: line })).toBeVisible();
  }

  await expect(operations(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add an operation" })).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

  expect(overflow).toBeLessThanOrEqual(0);

  // The form is a sheet along the bottom edge, its whole width.
  await page.getByRole("button", { name: "Add an operation" }).click();

  const dialog = page.getByRole("dialog", { name: "Add an operation" });
  const box = await dialog.boundingBox();

  expect(box?.width).toBe(390);
  await animationsDone(page);
});

test("a user with no investment account is pointed to the accounts page", async ({
  page,
  app,
  user,
}) => {
  await personOn(page, app, user, "eliott", false);
  await visit(page, "/investments");

  await expect(page.getByText("No investment account yet")).toBeVisible();
  await page.getByRole("link", { name: "Go to the accounts" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
});

test("the operation just entered slides in, and nothing moves under reduced motion", async ({
  page,
  app,
  user,
}) => {
  await personOn(page, app, user, "fanny");
  // It measures the entered operation's motion: the projects run under reduced motion.
  await fullMotion(page);
  await visit(page, "/investments");

  await expect(
    await enterPurchase(page, { quantity: "1", unitPrice: "10", amount: "10" }),
  ).toBeHidden();

  const entered = operations(page).getByRole("listitem").first();

  await expect(entered).toContainText("1 unit of World Index ETF");
  await expect(entered).toHaveCSS("animation-duration", "0.2s");
  await animationsDone(page);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(
    await enterPurchase(page, { quantity: "3", unitPrice: "10", amount: "30" }),
  ).toBeHidden();

  const cut = operations(page).getByRole("listitem").first();

  await expect(cut).toContainText("3 units of World Index ETF");
  await expect(cut).toHaveCSS("animation-duration", "0s");
  await expect(worldRow(page)).toHaveCSS("animation-duration", "0s");
});

/** The day the fake source's price is for: the day before the page's `TODAY`, so not stale. */
const PRICE_DAY = "2026-11-14";

const days = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", timeZone: "UTC" });

/** A day as the page writes it in English, as a price's day (`shortDay`). */
const shortDay = (day: string) => days.format(new Date(`${day}T00:00:00Z`));

/** An ISIN of this run's own, invented (country code XX), its check digit valid. */
function inventedIsin(): string {
  const rest = `XX${String(randomInt(1_000_000_000)).padStart(9, "0")}`;

  return `${rest}${isinCheckDigit(rest)}`;
}

/** Runs the investments' writes on the worker's database, as the app runs them. */
const run = <A, E>(effect: Effect.Effect<A, E, Investments | AccountStore | UserData>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(investmentsLayer, DatabaseAccountStore).pipe(Layer.provideMerge(data.layer)),
      ),
    ),
  );

/** Two units of an invented fund, bought on the PEA for 200.00 EUR on the 2nd of November. */
async function buyInvented(owner: string, isin: string, name: string) {
  const accounts = await run(investmentAccounts(owner));
  const pea = accounts.find((each) => each.name === "Northbank PEA");

  if (pea === undefined) {
    throw new Error("The made-up data has no Northbank PEA.");
  }

  await run(
    enterInvestmentOperation(owner, pea.id, {
      kind: "purchase",
      bookedOn: "2026-11-02",
      amountMinor: -20_000,
      isin,
      securityName: name,
      quantity: "2",
      unitPrice: "100",
      feesMinor: 0,
      valueOn: null,
      securityCurrency: null,
      label: null,
    }),
  );
}

/**
 * The price job's fetch, as the app's role, on a fake source: `priced` has a symbol and a price of
 * 116.40 EUR on `PRICE_DAY`, `unlisted` has no symbol, and every other ISIN of the worker's
 * database is down, so that the run keeps nothing of theirs.
 */
const runPriceJob = (priced: string, unlisted: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* PriceStore;
      const held = yield* store.isins;

      return yield* fetchPrices.pipe(
        Effect.provide(
          fakePriceSource({
            symbols: new Map([[priced, `${priced}.XX`]]),
            quotes: new Map([
              [`${priced}.XX`, { day: PRICE_DAY, price: "116.4", currency: "EUR" }],
            ]),
            down: new Set(held.filter((isin) => isin !== priced && isin !== unlisted)),
          }),
        ),
      );
    }).pipe(Effect.provide(data.prices)),
  );

/** The longest transition of an element, in seconds, as the browser computes it. */
async function transitionSeconds(element: Locator) {
  const durations = await element.evaluate((node) => getComputedStyle(node).transitionDuration);

  return Math.max(...durations.split(",").map((value) => Number.parseFloat(value)));
}

test("a position shows its value and the date of its price", async ({ page, app, user }) => {
  const owner = await personOn(page, app, user, "hortense");
  const priced = inventedIsin();
  const unlisted = inventedIsin();

  await buyInvented(owner, priced, "Invented Priced Fund");
  await buyInvented(owner, unlisted, "Invented Unlisted Fund");
  await runPriceJob(priced, unlisted);
  await visit(page, "/investments");

  // Two units at 116.40 EUR, fetched the day before: their value, the price's day, not at cost.
  const fund = positionOf(page, "Invented Priced Fund");

  await expect(fund).toContainText(eur(23_280));
  await expect(fund).toContainText(shortDay(PRICE_DAY));
  await expect(fund).not.toContainText("at cost");
  await expect(fund).not.toContainText("Stale");

  // The account's value waits for every position's: the made-up ETFs have none here.
  await expect(page.getByRole("region", { name: "Northbank PEA" })).toContainText(
    /positions? ha(s|ve) no price in EUR/,
  );
});

test("a position with no symbol shows its reason, and a price entered by hand values it", async ({
  page,
  app,
  user,
}) => {
  const owner = await personOn(page, app, user, "ignace");
  const unlisted = inventedIsin();

  await buyInvented(owner, unlisted, "Invented Unlisted Fund");
  await runPriceJob(inventedIsin(), unlisted);
  await visit(page, "/investments");

  const fund = positionOf(page, "Invented Unlisted Fund");

  await expect(fund).toContainText("No symbol found at the source");
  await expect(fund).toContainText("at cost");

  await fund.getByRole("button", { name: "Enter a price" }).click();

  const sheet = page.getByRole("dialog", { name: "Enter a price" });

  await expect(sheet).toContainText("Invented Unlisted Fund: one unit's price on a day, in EUR.");
  await sheet.getByRole("textbox", { name: "Price" }).fill("95,50");
  await sheet.getByRole("button", { name: "Save the price" }).click();
  await expect(sheet).toBeHidden();

  // Two units at 95.50 EUR, on the page's today.
  await expect(said(page, "Price entered for Invented Unlisted Fund")).toBeVisible();
  await expect(fund).toContainText(eur(19_100));
  await expect(fund).toContainText(shortDay(TODAY));
  await expect(fund).toContainText("Entered by hand");
  await expect(fund).not.toContainText("No symbol found at the source");

  // Deleted, it goes back to its cost and its reason.
  await fund.getByRole("button", { name: "Price of Invented Unlisted Fund" }).click();
  await page.getByRole("menuitem", { name: "Delete the price entered by hand" }).click();

  const confirm = page.getByRole("alertdialog", { name: "Delete this price?" });

  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(confirm).toBeHidden();
  await expect(said(page, "Price entered by hand deleted")).toBeVisible();
  await expect(fund).toContainText("No symbol found at the source");
  await expect(fund).toContainText("at cost");
});

test("a price of zero is refused under its field", async ({ page, app, user }) => {
  const owner = await personOn(page, app, user, "josephine");

  await buyInvented(owner, inventedIsin(), "Invented Unlisted Fund");
  await visit(page, "/investments");

  const fund = positionOf(page, "Invented Unlisted Fund");

  await fund.getByRole("button", { name: "Enter a price" }).click();

  const sheet = page.getByRole("dialog", { name: "Enter a price" });
  const price = sheet.getByRole("textbox", { name: "Price" });

  await price.fill("0");
  await sheet.getByRole("button", { name: "Save the price" }).click();
  await expect(price).toHaveAttribute("aria-invalid", "true");
  await expect(sheet.getByText(/Enter a number above zero/)).toBeVisible();
  await expectAccessible(page);

  // Typing again takes the refusal away.
  await price.fill("95.5");
  await expect(sheet.getByText(/Enter a number above zero/)).toHaveCount(0);
});

test("the price's sheet slides in, from the bottom on a phone, and nothing moves under reduced motion", async ({
  page,
  app,
  user,
}) => {
  const owner = await personOn(page, app, user, "kilian");

  await buyInvented(owner, inventedIsin(), "Invented Unlisted Fund");
  // It measures the sheet's motion: the projects run under reduced motion.
  await fullMotion(page);
  await visit(page, "/investments");

  const fund = positionOf(page, "Invented Unlisted Fund");
  const enter = fund.getByRole("button", { name: "Enter a price" });
  const sheet = page.getByRole("dialog", { name: "Enter a price" });

  await enter.click();
  await expect(sheet).toBeVisible();
  // In 300 ms, from its edge: the right on a wide screen, the bottom on a phone, its whole width.
  expect(await transitionSeconds(sheet)).toBe(0.3);
  await animationsDone(page);

  const box = await sheet.boundingBox();
  const right = Math.round((box?.x ?? 0) + (box?.width ?? 0));
  const bottom = Math.round((box?.y ?? 0) + (box?.height ?? 0));
  const viewport = page.viewportSize();

  // Along the right edge on a wide screen; along the bottom, its whole width, on a phone.
  expect(right).toBe(viewport?.width);
  expect(Math.round(box?.width ?? 0) === viewport?.width).toBe(onPhone(page));
  expect(bottom === viewport?.height || !onPhone(page)).toBe(true);

  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await enter.click();
  await expect(sheet).toBeVisible();
  expect(await transitionSeconds(sheet)).toBe(0);
  await expect(fund).toHaveCSS("animation-duration", "0s");
});

/** An investment account of `owner`'s kept by its lines, with no opening balance: its id. */
async function accountOf(
  owner: string,
  account: { readonly name: string; readonly choice: "pea" | "securities"; readonly on: string },
): Promise<string> {
  const created = await run(
    createAccount(owner, {
      institution: "Northbank",
      currency: "EUR",
      mode: "lines",
      name: account.name,
      choice: account.choice,
      openingBalanceMinor: 0,
      openedOn: account.on,
    }),
  );

  return created.id;
}

test("an account's gain and return match the hand-computed figures", async ({
  page,
  app,
  user,
}) => {
  // A PEA of Philémon's own: 1,000.00 EUR in on 15 November 2024, 730 days before the page's
  // `TODAY`, all of it in 10 units of an invented fund at 100.00 EUR, priced 121.00 EUR by hand on
  // the page. Worth 1,210.00 EUR: 210.00 EUR of gain, 21.0% of what came in, and
  // 1.21^(365 / 730) − 1 = 10.0% a year. A securities account beside it, with nothing in it, adds
  // nothing to the returns over both, and has no annualised return, nothing being paid in.
  const owner = await personOn(page, app, user, "philemon", false);
  const start = "2024-11-15";
  const pea = await accountOf(owner, { name: "Philémon PEA", choice: "pea", on: start });

  const empty = await accountOf(owner, {
    name: "Philémon securities",
    choice: "securities",
    on: start,
  });

  const fund = inventedIsin();

  const enter = (kind: "deposit" | "purchase", amountMinor: number) =>
    run(
      enterInvestmentOperation(owner, pea, {
        kind,
        bookedOn: start,
        amountMinor,
        isin: kind === "purchase" ? fund : null,
        securityName: kind === "purchase" ? "Invented Growth Fund" : null,
        quantity: kind === "purchase" ? "10" : null,
        unitPrice: kind === "purchase" ? "100" : null,
        feesMinor: 0,
        valueOn: null,
        securityCurrency: null,
        label: null,
      }),
    );

  await enter("deposit", 100_000);
  await enter("purchase", -100_000);
  await visit(page, `/investments?account=${pea}`);

  // Exactly: once positions are held, "Philémon PEA by security" is a region of its own.
  const figures = page.getByRole("region", { name: "Philémon PEA", exact: true });

  // No price yet: no value, so neither gain nor return is told, and the page says why.
  await expect(figures).toContainText("Net contributions€1,000.00");
  await expect(figures).toContainText("2024: €1,000.00");
  await expect(figures).toContainText("No value to measure it against");

  const row = page
    .getByRole(onPhone(page) ? "list" : "table", { name: "Positions of Philémon PEA" })
    .getByRole(onPhone(page) ? "listitem" : "row")
    .filter({ hasText: "Invented Growth Fund" });

  await expect(row).toContainText("No price");

  await row.getByRole("button", { name: "Enter a price" }).click();

  const sheet = page.getByRole("dialog", { name: "Enter a price" });

  await sheet.getByRole("textbox", { name: "Price" }).fill("121");
  await sheet.getByRole("button", { name: "Save the price" }).click();
  await expect(sheet).toBeHidden();

  await expect(figures).toContainText("Value€1,210.00");
  await expect(figures).toContainText("Gain+€210.00");
  await expect(figures).toContainText("+21.0%");
  await expect(figures).toContainText("Realised €0.00 · latent +€210.00");
  await expect(figures).toContainText("Annualised return+10.0%");
  await expect(figures).toContainText("A year, since November 15, 2024");
  await expect(row).toContainText("+€210.00");
  await expect(row).toContainText("+21.0%");

  // Over both accounts, in euros: the PEA's figures, the empty account adding nothing.
  const overall = page.locator('[data-slot="investments-overall"]');

  await expect(overall).toContainText("All investment accounts, in EUR");
  await expect(overall).toContainText("Net contributions€1,000.00");
  await expect(overall).toContainText("Gain+€210.00");
  await expect(overall).toContainText("Annualised return+10.0% a year");
  await expectAccessible(page);

  // The empty account: nothing paid in, so no annualised return, and why.
  await visit(page, `/investments?account=${empty}`);
  await expect(page.getByRole("region", { name: "Philémon securities" })).toContainText(
    "Nothing paid in",
  );
});

test("an account kept by its balance shows its gain and return from its transfers", async ({
  page,
  app,
  user,
}) => {
  // Issue #370's invented PEA (`../src/balance-pea`): 24 transfers of 100.00 EUR in, a month apart
  // from 1 January 2024, and 2,640.00 EUR noted on 1 January 2026. Net contributions 2,400.00 EUR,
  // a gain of 240.00 EUR, 10.0% of them, and 9.4% a year (an XIRR computed apart: 9.417%).
  const owner = await personOn(page, app, user, "barnabe", false);
  const pea = await balancePea(data, owner);

  await visit(page, `/investments?account=${pea}`);

  const figures = page.getByRole("region", { name: BALANCE_PEA });

  await expect(figures).toContainText("Value€2,640.00");
  await expect(figures).toContainText("Net contributions€2,400.00");
  await expect(figures).toContainText("2024: €1,200.00");
  await expect(figures).toContainText("2025: €1,200.00");
  await expect(figures).toContainText("Gain+€240.00");
  await expect(figures).toContainText("+10.0%");
  // Its balance mixes what is held at its value and the cash: no realised and latent parts.
  await expect(figures).not.toContainText("Realised");
  await expect(figures).toContainText("Annualised return+9.4%");
  await expect(figures).toContainText("A year, since January 1, 2024");
  await expectAccessible(page);
});

test("the investments page of the invented PEA shows the value once, the chart, and the envelope's two bars", async ({
  page,
  app,
  user,
}) => {
  // Issue #399's invented PEA (`../src/glance-pea`), kept by its balance: 500.00 EUR in on 1
  // September 2026 and 250.00 EUR on 15 October, 812.30 EUR noted on 20 November, the last of three
  // balances. Worth 812.30 EUR, 62.30 EUR of gain on 750.00 EUR put in.
  const owner = await personOn(page, app, user, "clementine", false);
  const pea = await glancePea(data, owner);

  await fixDay(page, GLANCE_DAY);
  await visit(page, `/investments?account=${pea}`);

  const block = page.getByRole("region", { name: GLANCE_PEA });
  const head = block.locator('[data-slot="investment-figures"]');

  // The value once, large; the gain, the net contributions and the return on one line under it.
  await expect(head).toContainText("Value€812.30");
  await expect(head).toContainText("Gain+€62.30");
  await expect(head).toContainText("Net contributions€750.00");
  // Once: an amount's text is read twice by `textContent` (the one for assistive technology and
  // the rolling digits), so the figures are counted, not the text.
  await expect(head.locator('[data-slot="amount"]').filter({ hasText: "€812.30" })).toHaveCount(1);
  // All cash, kept by its balance: no figure at cost to repeat its value, no split.
  await expect(block).not.toContainText("Total at cost");
  await expect(block).not.toContainText("Positions at cost");
  await expect(block.locator('[data-slot="position-split"]')).toHaveCount(0);

  // The chart, through its three noted balances, the payment of 15 October drawn between two.
  const chart = block.getByRole("figure", {
    name: `Value of ${GLANCE_PEA} over time, with its net contributions`,
  });

  await expect(chart).toBeVisible();
  await chart.getByRole("button", { name: "Show the figures" }).click();

  const rows = chart.getByRole("table").getByRole("row");

  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1)).toContainText("Sep 30");
  await expect(rows.nth(1)).toContainText("€512.00");
  await expect(rows.nth(1)).toContainText("€500.00");
  await expect(rows.last()).toContainText("Nov 20");
  await expect(rows.last()).toContainText("€812.30");
  await expect(rows.last()).toContainText("€750.00");

  // The envelope's two bars, apart: paid in against the cap, the time gone to the key date.
  const envelope = page.getByRole("region", { name: "Tax envelope" });

  await expect(envelope.getByRole("meter", { name: "Paid in" })).toHaveAttribute(
    "aria-valuetext",
    "€750 of €150,000",
  );
  await expect(envelope.getByRole("meter", { name: "Key date" })).toBeVisible();
  await expect(envelope.locator('[data-slot="envelope-key-date"]')).toHaveCSS(
    "border-top-style",
    "solid",
  );
  await expectAccessible(page);
});

/**
 * The width of the value chart's reveal clip at each frame from the page's first, as fractions of
 * its last: below 1 while Bklit uncovers the lines from the left, 1 once they are drawn.
 */
async function revealOn(page: Page, url: string): Promise<ReadonlyArray<number>> {
  await page.addInitScript(() => {
    const widths: Array<number> = [];

    const sample = () => {
      const rect = document.querySelector(
        '[data-slot="value-chart"] clipPath[id^="chart-grow-clip"] rect',
      );

      if (rect !== null) {
        widths.push(Number.parseFloat(getComputedStyle(rect).width));
        document.documentElement.dataset.reveal = widths.join(";");
      }

      if (performance.now() < 10_000) {
        requestAnimationFrame(sample);
      }
    };

    requestAnimationFrame(sample);
  });
  await visit(page, url);
  await expect(page.locator('[data-slot="value-chart"] clipPath rect').first()).toBeAttached();
  await expect
    .poll(async () => ((await page.locator("html").getAttribute("data-reveal")) ?? "").length)
    .toBeGreaterThan(0);
  await animationsDone(page);

  const widths = ((await page.locator("html").getAttribute("data-reveal")) ?? "")
    .split(";")
    .map(Number)
    .filter((width) => width > 0);

  const last = widths.at(-1) ?? 1;

  return widths.map((width) => width / last);
}

test("the value chart's lines are uncovered from the left, drawn at once under reduced motion", async ({
  page,
  app,
  user,
}) => {
  const owner = await personOn(page, app, user, "honorine", false);
  const pea = await glancePea(data, owner);

  await fixDay(page, GLANCE_DAY);
  await fullMotion(page);

  const moving = await revealOn(page, `/investments?account=${pea}`);

  expect(moving.some((fraction) => fraction < 0.95)).toBe(true);

  await page.emulateMedia({ reducedMotion: "reduce" });

  const still = await revealOn(page, `/investments?account=${pea}`);

  expect(still.filter((fraction) => fraction !== 1)).toEqual([]);
});

test("the administrator switches fetching off in settings, and a non-administrator cannot", async ({
  userPage,
  secondUserPage,
}) => {
  await visit(userPage, "/settings");

  const fetching = userPage.getByRole("switch", { name: "Fetch prices daily" });

  await expect(fetching).toBeChecked();
  await expect(userPage.getByText(/Only the ISIN of each security is sent/)).toBeVisible();

  try {
    await fetching.click();
    await expect(fetching).not.toBeChecked();
    await expect(fetching).not.toHaveAttribute("aria-busy");

    // Kept: read again, it is off, and says what that means.
    await userPage.reload();
    await expect(fetching).not.toBeChecked();
    await expect(userPage.getByText(/No price is fetched\./)).toBeVisible();

    // Anyone else reads it, and cannot change it.
    await visit(secondUserPage, "/settings");

    const theirs = secondUserPage.getByRole("switch", { name: "Fetch prices daily" });

    await expect(theirs).not.toBeChecked();
    await expect(theirs).toBeDisabled();
    await expect(secondUserPage.getByRole("combobox", { name: "Source" })).toBeDisabled();

    const readOnly = secondUserPage.getByText("Only the administrator changes these settings.");

    await expect(readOnly).toBeVisible();
  } finally {
    // The settings are the installation's: the worker's next tests fetch again.
    await Effect.runPromise(
      changePriceSettings({ enabled: true, source: DEFAULT_PRICE_SOURCE }).pipe(
        Effect.provide(data.prices),
      ),
    );
  }
});
