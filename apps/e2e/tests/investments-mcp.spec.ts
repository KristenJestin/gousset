import { randomInt } from "node:crypto";

import type { Page } from "@playwright/test";
import {
  DatabaseAccountStore,
  PriceStore,
  fakePriceSource,
  fetchPrices,
  investmentAccounts,
  investmentOperations,
  investmentsLayer,
  isinCheckDigit,
} from "@gousset/core";
import type { AccountStore, Investments, PositionRead } from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { Effect, Layer } from "effect";

import type { WorkerEnvironment } from "../src/app-server";
import type { TestUser } from "../src/auth";
import { BALANCE_PEA, BALANCE_PEA_NOTED_ON, balancePea } from "../src/balance-pea";
import { GLANCE_PEA, glancePea } from "../src/glance-pea";
import { addUser, connectMcp, expect, personOfItsOwn, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #250 through the MCP door: the `investments` tool, called by the official MCP client over
// the real OAuth flow, against the built app and a real Postgres, on the made-up data's PEA
// (`@gousset/fixture`, "Northbank PEA": two ETFs bought each month, a custody fee, a dividend).
// Each test has a user of its own, so that no other test's operations meet its own. Every amount
// and ISIN is invented; the ISINs are in the country code XX, which no country has. Issue #251: the
// positions' values, after the price job's fetch on a fake source, and the prices entered by hand.
// Issue #252: an account's net contributions, gain and annualised return, against figures computed
// by hand. Issue #370: the same for an account kept by its balance, from its transfers and its last
// noted balance. Issue #399: an account's value over time, with its net contributions beneath it.

const PEA = "Northbank PEA (Northbank)";

/** The made-up World Index ETF's invented ISIN. */
const WORLD = "XX0000000002";

let data: ReturnType<typeof openUserData>;

test.beforeAll(({ app }) => {
  data = openUserData(app.database);
});

test.afterAll(async () => {
  await data.close();
});

/** Runs the investments' reads on the worker's database, as the app reads them. */
const run = <A, E>(effect: Effect.Effect<A, E, Investments | AccountStore | UserData>) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(investmentsLayer, DatabaseAccountStore).pipe(Layer.provideMerge(data.layer)),
      ),
    ),
  );

const allowReadOnly = (page: Page) => page.getByRole("button", { name: "Allow read only" }).click();

const allowReadAndWrite = (page: Page) =>
  page.getByRole("button", { name: "Allow read and write" }).click();

type Arguments = { readonly [key: string]: string | number };

/**
 * A user of the test's own, the made-up data seeded, and their MCP client connected as `access`
 * allows; the calls a test makes, and what the core reads of their PEA.
 */
async function investor(
  setup: {
    readonly app: WorkerEnvironment;
    readonly user: TestUser;
    readonly page: Page;
    readonly mcpClientId: string;
  },
  local: string,
  access: "read" | "write",
) {
  const person = await addUser(setup.app.baseURL, setup.user, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);

  await data.seed(owner);
  await setup.page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: setup.app.baseURL,
    page: setup.page,
    consent: access === "write" ? allowReadAndWrite : allowReadOnly,
    scope: "read write",
    clientId: setup.mcpClientId,
  });

  const call = async (args: Arguments) => {
    const result = await session.client.callTool({ name: "investments", arguments: args });
    const [answer] = result.content ?? [];

    return { text: answer?.type === "text" ? answer.text : "", isError: result.isError === true };
  };

  /** The PEA as the core reads it: its id, its cash, its open positions. */
  const pea = async () => {
    const accounts = await run(investmentAccounts(owner));
    const found = accounts.find((each) => each.name === "Northbank PEA");

    if (found === undefined) {
      throw new Error("The made-up data has no Northbank PEA.");
    }

    return found;
  };

  const operations = async () =>
    (await run(investmentOperations(owner, (await pea()).id, { limit: 500 }))).operations;

  return { call, pea, operations };
}

/** `1,234.56 EUR`, as results write euros. */
const euros = (minor: number) =>
  `${(minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} EUR`;

/** A position's row in `list`, from what the core reads of it. */
function positionRow(position: PositionRead): string {
  const average =
    position.averageCost === null
      ? ""
      : `, average cost ${position.averageCost.value} ${position.averageCost.currency}`;

  return `- ${position.security.name} (${position.security.isin ?? ""}): ${position.quantity} units${average}, cost ${euros(position.cost.minor)}`;
}

/** The handle the operation row of a write's answer gives. */
const handleOf = (text: string) => /; operation: (\S+)$/m.exec(text)?.[1] ?? "";

/** An ISIN of this run's own, invented (country code XX), its check digit valid. */
function inventedIsin(): string {
  const rest = `XX${String(randomInt(1_000_000_000)).padStart(9, "0")}`;

  return `${rest}${isinCheckDigit(rest)}`;
}

/**
 * Yesterday on this machine, which the app shares: a day the app's today is past, and a price of it
 * is not stale.
 */
function yesterday(): string {
  const date = new Date(Date.now() - 86_400_000);
  const month = String(date.getMonth() + 1).padStart(2, "0");

  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The day `count` days before today on this machine, which the app shares. */
function daysAgo(count: number): string {
  const date = new Date(Date.now() - count * 86_400_000);
  const month = String(date.getMonth() + 1).padStart(2, "0");

  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * The price job's fetch, as the app's role, on a fake source: `priced` has a symbol and a price on
 * `day`, `unlisted` has no symbol, and every other ISIN of the worker's database is down, so that
 * the run keeps nothing of theirs.
 */
const runPriceJob = (priced: string, unlisted: string, day: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const store = yield* PriceStore;
      const held = yield* store.isins;

      return yield* fetchPrices.pipe(
        Effect.provide(
          fakePriceSource({
            symbols: new Map([[priced, `${priced}.XX`]]),
            quotes: new Map([[`${priced}.XX`, { day, price: "116.4", currency: "EUR" }]]),
            down: new Set(held.filter((isin) => isin !== priced && isin !== unlisted)),
          }),
        ),
      );
    }).pipe(Effect.provide(data.prices)),
  );

test("list shows the made-up PEA's positions at cost", async ({ app, user, page, mcpClientId }) => {
  const { call, pea } = await investor(
    { app, user, page, mcpClientId },
    "investments-list",
    "read",
  );

  const held = await pea();

  expect(held.positions.map((each) => each.security.isin)).toContain(WORLD);

  const { text, isError } = await call({ action: "list" });

  expect(isError, text).toBe(false);
  expect(text).toContain("at cost: what was paid, fees included");
  expect(text).toContain("Each account's net contributions (what came from the user's pocket");
  expect(text).toContain(`${PEA}, PEA in EUR: cash ${euros(held.cash.minor)}.`);

  for (const position of held.positions) {
    expect(text).toContain(positionRow(position));
  }

  expect(text).toContain(
    'Its operations: investments {"action":"show","account":"Northbank PEA","institution":"Northbank"}',
  );
  // The made-up data's other accounts hold no investment.
  expect(text).not.toContain("Current account");
});

test("show an account's operations and a position by ISIN", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { call, operations } = await investor(
    { app, user, page, mcpClientId },
    "investments-show",
    "read",
  );

  const all = await operations();

  const listed = await call({ action: "show", account: "northbank pea", limit: 5 });

  expect(listed.isError, listed.text).toBe(false);
  expect(listed.text).toContain(`Operations of ${PEA}, newest first: 5 of ${all.length}.`);
  expect([...listed.text.matchAll(/; operation: (\S+)$/gm)].map(([, id]) => id)).toEqual(
    all.slice(0, 5).map((each) => each.id),
  );
  expect(listed.text).toContain(
    'More operations remain. Read them with: investments {"action":"show","account":"Northbank PEA","institution":"Northbank","limit":5,"after":"',
  );

  const position = await call({ action: "show", isin: WORLD.toLowerCase() });

  expect(position.isError, position.text).toBe(false);
  expect(position.text).toContain(
    `World Index ETF (${WORLD}) on ${PEA}, quoted in EUR.\nAt cost: `,
  );
  expect(position.text).toContain("Its operations there, newest first:");
  expect(position.text).toMatch(/\n- \d{4}-\d\d-\d\d, purchase of [\d.]+ World Index ETF/);
});

test("a purchase added, corrected and deleted", async ({ app, user, page, mcpClientId }) => {
  const { call, pea, operations } = await investor(
    { app, user, page, mcpClientId },
    "investments-write",
    "write",
  );

  const before = await pea();

  const added = await call({
    action: "add_operation",
    account: "Northbank PEA",
    kind: "purchase",
    day: "2026-11-02",
    isin: WORLD,
    quantity: "1.5",
    unit_price: "113.20",
    fees: "0.99",
    amount: "-170.79",
  });

  expect(added.isError, added.text).toBe(false);
  expect(added.text).toContain(`Added to ${PEA}:`);
  expect(added.text).toContain(
    `- 2026-11-02, purchase of 1.5 World Index ETF (${WORLD}) at 113.2 EUR, fees 0.99 EUR: -170.79 EUR, entered by hand; operation: `,
  );
  expect(added.text).toMatch(/\nWorld Index ETF now, at cost: [\d.]+ units, average cost /);

  const handle = handleOf(added.text);

  expect((await operations()).find((each) => each.id === handle)).toMatchObject({
    kind: "purchase",
    amount: { minor: -17_079, currency: "EUR" },
    quantity: "1.5",
    source: "manual",
  });

  const corrected = await call({
    action: "edit_operation",
    operation: handle,
    account: "Northbank PEA",
    kind: "purchase",
    day: "2026-11-03",
    isin: WORLD,
    quantity: "1.5",
    unit_price: "113.80",
    fees: "0.99",
    amount: "-171.69",
  });

  expect(corrected.isError, corrected.text).toBe(false);
  expect(corrected.text).toContain(`Corrected on ${PEA}:`);
  expect(corrected.text).toContain(
    `- 2026-11-03, purchase of 1.5 World Index ETF (${WORLD}) at 113.8 EUR, fees 0.99 EUR: -171.69 EUR, entered by hand; operation: ${handle}`,
  );
  expect((await operations()).find((each) => each.id === handle)).toMatchObject({
    bookedOn: "2026-11-03",
    amount: { minor: -17_169 },
  });

  const deleted = await call({ action: "delete_operation", operation: handle });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain(`Deleted, with its cash line, from ${PEA}:`);
  expect((await operations()).map((each) => each.id)).not.toContain(handle);

  // As it was before the purchase: its cash and its positions.
  expect(await pea()).toEqual(before);
});

test("a write refused to a read-only token", async ({ app, user, page, mcpClientId }) => {
  const { call, operations } = await investor(
    { app, user, page, mcpClientId },
    "investments-read",
    "read",
  );

  const before = await operations();

  const refused = await call({
    action: "add_operation",
    account: "Northbank PEA",
    kind: "deposit",
    day: "2026-11-02",
    amount: "250.00",
  });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("this connection was allowed to read only");
  expect(refused.text).toContain("choose Read and write on Gousset's consent page");

  const handle = before[0]?.id ?? "";
  const deleted = await call({ action: "delete_operation", operation: handle });

  const edited = await call({
    action: "edit_operation",
    operation: handle,
    account: "Northbank PEA",
    kind: "fee",
    day: "2026-11-02",
    amount: "-1.00",
  });

  const priced = await call({
    action: "enter_price",
    isin: WORLD,
    day: "2026-11-02",
    unit_price: "116.40",
  });

  const unpriced = await call({ action: "delete_price", isin: WORLD, day: "2026-11-02" });

  for (const again of [deleted, edited, priced, unpriced]) {
    expect(again.isError).toBe(true);
    expect(again.text).toContain("choose Read and write on Gousset's consent page");
  }

  expect(await operations()).toEqual(before);
});

test("an invalid ISIN refused with what to do", async ({ app, user, page, mcpClientId }) => {
  const { call, operations } = await investor(
    { app, user, page, mcpClientId },
    "investments-isin",
    "write",
  );

  const before = await operations();

  // The World Index ETF's ISIN with a typo in its last digit: its check digit fails.
  const refused = await call({
    action: "add_operation",
    account: "Northbank PEA",
    kind: "purchase",
    day: "2026-11-02",
    isin: "XX0000000003",
    quantity: "1.5",
    unit_price: "113.20",
    amount: "-169.80",
  });

  expect(refused.isError).toBe(true);
  expect(refused.text).toContain('"XX0000000003" is not an ISIN');
  expect(refused.text).toContain("check digit");
  expect(refused.text).toMatch(
    /\nA valid call: investments \{"action":"add_operation".*"isin":"XX0000000002".*\}$/,
  );
  expect(refused.text.length).toBeLessThan(2000);
  expect(await operations()).toEqual(before);
});

/** The row of `list` that names the security `name`. */
const rowOf = (text: string, name: string) =>
  text.split("\n").find((line) => line.startsWith(`- ${name} (`)) ?? "";

const NO_SYMBOL =
  "No value: the price source has no symbol for its ISIN; a price entered by hand (enter_price) values it.";

test("a position shows its value and the date of its price", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  const { call } = await investor({ app, user, page, mcpClientId }, "investments-prices", "write");
  const priced = inventedIsin();
  const unlisted = inventedIsin();
  const day = yesterday();

  // Two invented funds bought by hand: the source prices one, and has no symbol for the other.
  for (const [isin, name] of [
    [priced, "Invented Priced Fund"],
    [unlisted, "Invented Unlisted Fund"],
  ] as const) {
    const bought = await call({
      action: "add_operation",
      account: "Northbank PEA",
      kind: "purchase",
      day: "2026-11-02",
      isin,
      security_name: name,
      quantity: "2",
      unit_price: "100",
      amount: "-200.00",
    });

    expect(bought.isError, bought.text).toBe(false);
  }

  await runPriceJob(priced, unlisted, day);

  const fetched = `Value 232.80 EUR at 116.4 EUR on ${day}, fetched.`;
  const listed = await call({ action: "list" });
  const pricedRow = rowOf(listed.text, "Invented Priced Fund");
  const unlistedRow = rowOf(listed.text, "Invented Unlisted Fund");

  expect(listed.isError, listed.text).toBe(false);
  expect(pricedRow).toContain(`(${priced}): 2 units`);
  expect(pricedRow).toContain(`cost 200.00 EUR. ${fetched}`);
  expect(unlistedRow).toContain(`(${unlisted}): 2 units`);
  expect(unlistedRow).toContain(NO_SYMBOL);

  const shown = await call({ action: "show", isin: priced });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(`\n${fetched}\n`);

  // No symbol: a price entered by hand values it.
  const entered = await call({ action: "enter_price", isin: unlisted, day, unit_price: "95.50" });
  const byHand = `Value 191.00 EUR at 95.5 EUR on ${day}, entered by hand.`;
  const relisted = await call({ action: "list" });

  expect(entered.isError, entered.text).toBe(false);
  expect(entered.text).toContain(
    `Entered by hand: Invented Unlisted Fund (${unlisted}) at 95.5 EUR on ${day}.`,
  );
  expect(entered.text).toContain(byHand);
  expect(rowOf(relisted.text, "Invented Unlisted Fund")).toContain(byHand);

  const deleted = await call({ action: "delete_price", isin: unlisted, day });

  expect(deleted.isError, deleted.text).toBe(false);
  expect(deleted.text).toContain(
    `Deleted the price entered by hand of Invented Unlisted Fund (${unlisted}) on ${day}: 95.5 EUR.`,
  );
  expect(deleted.text).toContain(NO_SYMBOL);
});

test("an account's gain and return match the hand-computed figures", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  // A PEA of Octave's own, set up through the MCP door alone: 1,000.00 EUR in 730 days ago, all of
  // it in 10 units of an invented fund at 100.00 EUR, priced 121.00 EUR by hand since. Worth
  // 1,210.00 EUR: 210.00 EUR of gain, 21.00% of what came in, and 1.21^(365 / 730) − 1 = 10.00% a
  // year, for the account and its position alike.
  const person = await addUser(app.baseURL, user, personOfItsOwn("octave"));

  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadAndWrite,
    scope: "read write",
    clientId: mcpClientId,
  });

  const call = async (name: string, args: Arguments) => {
    const result = await session.client.callTool({ name, arguments: args });
    const [answer] = result.content ?? [];
    const text = answer?.type === "text" ? answer.text : "";

    expect(result.isError === true, text).toBe(false);

    return text;
  };

  const fund = inventedIsin();
  const start = daysAgo(730);

  await call("accounts", { action: "create", name: "Octave PEA", kind: "pea", currency: "EUR" });

  await call("investments", {
    action: "add_operation",
    account: "Octave PEA",
    kind: "deposit",
    day: start,
    amount: "1000.00",
  });

  await call("investments", {
    action: "add_operation",
    account: "Octave PEA",
    kind: "purchase",
    day: start,
    isin: fund,
    security_name: "Invented Growth Fund",
    quantity: "10",
    unit_price: "100",
    amount: "-1000.00",
  });

  await call("investments", {
    action: "enter_price",
    isin: fund,
    day: yesterday(),
    unit_price: "121",
  });

  const figures =
    "gain 210.00 EUR (21.00%): realised 0.00 EUR, latent 210.00 EUR; annualised return 10.00% a year";

  const listed = await call("investments", { action: "list" });

  // As the investments page says it (#511): the period the account's return is measured over.
  expect(listed).toContain(
    `Net contributions 1,000.00 EUR (${start.slice(0, 4)}: 1,000.00 EUR); ${figures}, over 2 years since ${start}.`,
  );
  expect(rowOf(listed, "Invented Growth Fund")).toContain(`Net invested 1,000.00 EUR; ${figures}.`);
  // All of the account's value: its cash went into the fund.
  expect(rowOf(listed, "Invented Growth Fund")).toContain(", 100.00% of the account's value.");

  const shown = await call("investments", { action: "show", account: "Octave PEA" });

  expect(shown).toMatch(
    /(^|\n)Net contributions 1,000\.00 EUR .*; annualised return 10\.00% a year, over 2 years since \d{4}-\d\d-\d\d\.\nBy month, newest first: \d{4}-\d\d: 2 operations\.\nOperations of /,
  );

  // One of those months alone, as the page unfolds it.
  const month = start.slice(0, 7);

  await expect(
    call("investments", { action: "show", account: "Octave PEA", month }),
  ).resolves.toContain(` in ${month}, newest first: 2 of 2.`);
});

test("an account kept by its balance shows its gain and return from its transfers", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  // Issue #370's invented PEA (`../src/balance-pea`): 24 transfers of 100.00 EUR in, a month apart
  // from 1 January 2024, and 2,640.00 EUR noted on 1 January 2026. Net contributions 2,400.00 EUR,
  // a gain of 240.00 EUR, 10.00% of them, and 9.42% a year (an XIRR computed apart: 9.417%).
  const person = await addUser(app.baseURL, user, personOfItsOwn("barnabe"));
  const owner = await data.ownerOf(person.email);

  await balancePea(data, owner);
  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadOnly,
    scope: "read write",
    clientId: mcpClientId,
  });

  const call = async (args: Arguments) => {
    const result = await session.client.callTool({ name: "investments", arguments: args });
    const [answer] = result.content ?? [];
    const text = answer?.type === "text" ? answer.text : "";

    expect(result.isError === true, text).toBe(false);

    return text;
  };

  const contributions =
    "Net contributions 2,400.00 EUR (2024: 1,200.00 EUR; 2025: 1,200.00 EUR); gain 240.00 EUR (10.00%)";

  const rate = "annualised return 9.42% a year";
  const shown = await call({ action: "show", account: BALANCE_PEA });

  expect(shown).toContain(contributions);
  expect(shown).toContain(rate);
  expect(shown).toContain(BALANCE_PEA_NOTED_ON);

  const listed = await call({ action: "list" });

  expect(listed).toContain(`${BALANCE_PEA} (NorthBroker), PEA in EUR, kept by a noted balance`);
  expect(listed).toContain(contributions);
  expect(listed).toContain(rate);
});

test("history gives the invented PEA's value over time and its net contributions", async ({
  app,
  user,
  page,
  mcpClientId,
}) => {
  // Issue #399's invented PEA (`../src/glance-pea`): 812.30 EUR noted on 20 November 2026, the last
  // of three balances, against 750.00 EUR put in, 250.00 EUR of it on 15 October.
  const person = await addUser(app.baseURL, user, personOfItsOwn("clementine"));
  const owner = await data.ownerOf(person.email);

  await glancePea(data, owner);
  await page.context().addCookies([...person.cookies]);

  const session = await connectMcp({
    baseURL: app.baseURL,
    page,
    consent: allowReadOnly,
    scope: "read write",
    clientId: mcpClientId,
  });

  const call = async (args: Arguments) => {
    const result = await session.client.callTool({ name: "investments", arguments: args });
    const [answer] = result.content ?? [];

    return { text: answer?.type === "text" ? answer.text : "", isError: result.isError === true };
  };

  const shown = await call({ action: "history", account: GLANCE_PEA });

  expect(shown.isError, shown.text).toBe(false);
  expect(shown.text).toContain(
    [
      "- 2026-11-20: value 812.30 EUR, net contributions 750.00 EUR",
      "- 2026-10-31: value 774.00 EUR, net contributions 750.00 EUR",
      "- 2026-10-15: value 638.77 EUR, net contributions 750.00 EUR (value drawn between the days around it)",
      "- 2026-09-30: value 512.00 EUR, net contributions 500.00 EUR",
    ].join("\n"),
  );

  const overall = await call({ action: "history" });

  expect(overall.isError, overall.text).toBe(false);
  expect(overall.text).toContain("In EUR:\n- 2026-11-20: value 812.30 EUR");
});
